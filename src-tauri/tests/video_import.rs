//! Integration test 4 (09 §2): the import pipeline with yt-dlp, ffmpeg, whisper-cli and curl
//! stubbed by the scripts in `tests/bin/video`, which copy fixtures. Asserts the outputs (all inside
//! the inkboard folder), the frame count rule (at least 10), the transcript sources, the error
//! messages of 06 §5, cancel, retry, the notes step with the fake agent, and that no temporary file
//! and no child process remains afterwards (06 §7).
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use inkboard_lib::agents::discovery::AgentEnv;
use inkboard_lib::core::{Core, VideoRequest};
use inkboard_lib::error::AppResult;
use inkboard_lib::events::EventSink;
use inkboard_lib::features::FeatureSet;
use inkboard_lib::trash::Trasher;
use inkboard_lib::video::sidecars::Sidecars;
use serde_json::{json, Value};

#[derive(Default)]
struct Events(Mutex<Vec<(String, Value)>>);

impl EventSink for Events {
    fn emit(&self, event: &str, payload: Value) {
        self.0.lock().unwrap().push((event.to_string(), payload));
    }
}

impl Events {
    fn progress(&self, job: &str) -> Vec<Value> {
        let events = self.0.lock().unwrap();
        events.iter().filter(|(e, p)| e == "video-progress" && p["jobId"] == job).map(|(_, p)| p.clone()).collect()
    }

    fn last(&self, job: &str) -> Value {
        self.progress(job).last().cloned().unwrap_or(Value::Null)
    }
}

struct NoTrash;

impl Trasher for NoTrash {
    fn trash(&self, _paths: &[PathBuf]) -> AppResult<()> {
        Ok(())
    }
}

const MODEL_SHA256: &str = "98ad61a25e3683b6adf2474b01bbe1c27de6aad2ce3a80ff4140fe473c14e691";

struct Fixture {
    _dirs: (tempfile::TempDir, tempfile::TempDir, tempfile::TempDir),
    core: Arc<Core>,
    events: Arc<Events>,
    workspace: String,
    folder: PathBuf,
    bin: PathBuf,
    support: PathBuf,
}

/// A JPEG the fake ffmpeg hands out as every frame: a checkerboard (sharp) or flat grey (blurred).
fn write_frame(path: &Path, sharp: bool) {
    let image = image::GrayImage::from_fn(64, 48, |x, y| {
        image::Luma([if !sharp {
            128
        } else if (x / 4 + y / 4) % 2 == 0 {
            20
        } else {
            235
        }])
    });
    image.save(path).unwrap();
}

fn fixture(features: FeatureSet, sharp_frames: bool) -> Fixture {
    let root_dir = tempfile::tempdir().unwrap();
    let support_dir = tempfile::tempdir().unwrap();
    let bin_dir = tempfile::tempdir().unwrap();
    let root = root_dir.path().canonicalize().unwrap();
    let support = support_dir.path().to_path_buf();
    let bin = bin_dir.path().to_path_buf();
    // No daily yt-dlp update at launch: only the forced one after a stale extractor runs `-U`.
    let settings =
        json!({ "rootFolder": root, "ytDlpAutoUpdate": false, "features": serde_json::to_value(features).unwrap() });
    std::fs::write(support.join("settings.json"), settings.to_string()).unwrap();
    let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests");
    for tool in ["yt-dlp", "ffmpeg", "whisper-cli", "curl"] {
        std::fs::copy(source.join("bin/video").join(tool), bin.join(tool)).unwrap();
    }
    std::fs::create_dir_all(bin.join("fixtures")).unwrap();
    for file in ["meta.json", "captions.vtt"] {
        std::fs::copy(source.join("fixtures/video").join(file), bin.join("fixtures").join(file)).unwrap();
    }
    write_frame(&bin.join("frame.jpg"), sharp_frames);
    let events = Arc::new(Events::default());
    let core = Arc::new(Core::new(&support, Box::new(NoTrash), events.clone()));
    core.attach();
    core.set_video_sidecars(Sidecars {
        yt_dlp: bin.join("yt-dlp"),
        ffmpeg: bin.join("ffmpeg"),
        deno: bin.join("deno"),
        whisper: bin.join("whisper-cli"),
        curl: bin.join("curl"),
        model: support.join("models/ggml-base.en.bin"),
        model_url: "https://example.invalid/ggml-base.en.bin".into(),
        model_sha256: MODEL_SHA256.into(),
        model_bytes: 6,
    });
    core.set_agent_env(AgentEnv::with_dirs(vec![source.join("bin")]));
    let workspace = core.workspace_create("Physics").unwrap().id;
    core.workspace_open(&workspace).unwrap();
    let folder = root.join("Physics");
    Fixture { _dirs: (root_dir, support_dir, bin_dir), core, events, workspace, folder, bin, support }
}

fn request(id: &str, write_notes: bool) -> VideoRequest {
    VideoRequest { url: format!("https://youtu.be/{id}"), write_notes, keep_context: true, agent: None }
}

impl Fixture {
    fn import(&self, id: &str, write_notes: bool) -> String {
        self.core.video_import(&self.workspace, &request(id, write_notes)).unwrap().job_id
    }

    /// Waits until the job's last event is final, and the queue is idle.
    fn wait(&self, job: &str) -> Value {
        let deadline = Instant::now() + Duration::from_secs(60);
        loop {
            let last = self.events.last(job);
            let ended = matches!(last["status"].as_str(), Some("done" | "failed" | "cancelled"))
                && last["step"].is_null()
                || matches!(last["status"].as_str(), Some("failed" | "cancelled"));
            if ended && self.core.video_idle() {
                return last;
            }
            assert!(Instant::now() < deadline, "job {job} did not end: {last}");
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    fn video_dir(&self, id: &str) -> PathBuf {
        self.folder.join("videos").join(id)
    }
}

/// Every file under `dir`, relative to it.
fn files(dir: &Path) -> Vec<String> {
    let mut out = Vec::new();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(next) = stack.pop() {
        for entry in std::fs::read_dir(&next).into_iter().flatten().flatten() {
            if entry.file_type().unwrap().is_dir() {
                stack.push(entry.path());
            } else {
                out.push(entry.path().strip_prefix(dir).unwrap().to_string_lossy().into_owned());
            }
        }
    }
    out.sort();
    out
}

/// Child processes of this test process (the sidecars run as its children).
fn children() -> Vec<String> {
    let me = std::process::id().to_string();
    let out = std::process::Command::new("ps").args(["-A", "-o", "pid=,ppid=,stat=,comm="]).output().unwrap();
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter(|l| {
            let cols: Vec<&str> = l.split_whitespace().collect();
            cols.len() >= 4 && cols[1] == me && !cols[2].starts_with('Z') && cols[3] != "ps"
        })
        .map(str::to_string)
        .collect()
}

fn alive(pid: &str) -> bool {
    let out = std::process::Command::new("ps").args(["-o", "stat=", "-p", pid.trim()]).output().unwrap();
    let state = String::from_utf8_lossy(&out.stdout);
    !state.trim().is_empty() && !state.trim().starts_with('Z')
}

const TEMPORARY: [&str; 5] = ["video.mp4", "video.mp4.part", "scores.txt", "audio.wav", "transcript.json"];

#[test]
fn a_video_with_captions_becomes_context_inside_the_inkboard() {
    let f = fixture(FeatureSet::all_on(), true);
    let job = f.import("capCapCap01", false);
    let last = f.wait(&job);
    assert_eq!(last["status"], "done", "{last}");
    assert_eq!(last["detail"], "Context saved for chat");
    let dir = f.video_dir("capCapCap01");
    let produced = files(&dir);
    let frames: Vec<&String> = produced.iter().filter(|f| f.starts_with("frames/")).collect();
    assert!(frames.len() >= 10, "{produced:?}");
    for kept in ["meta.json", "transcript.vtt", "transcript.md", "frames.json", "context.md"] {
        assert!(produced.contains(&kept.to_string()), "{kept} in {produced:?}");
    }
    assert!(TEMPORARY.iter().all(|t| !dir.join(t).exists()), "{produced:?}");
    assert!(!dir.join("transcript.en-de.vtt").exists() && !dir.join("transcript.en.vtt").exists());

    let meta: Value = serde_json::from_slice(&std::fs::read(dir.join("meta.json")).unwrap()).unwrap();
    assert_eq!(meta["transcriptSource"], "captions");
    assert_eq!(meta["frames"], frames.len());
    assert_eq!(meta["url"], "https://www.youtube.com/watch?v=capCapCap01");
    let context = std::fs::read_to_string(dir.join("context.md")).unwrap();
    assert!(
        context.starts_with("# Entropy the arrow of time\nSource: https://www.youtube.com/watch?v=capCapCap01 · 01:00")
    );
    assert!(context.contains("- 00:30 Heat"));
    assert!(context.contains("[00:00:30] Heat flows from hot to cold, never the other way."));
    assert!(context.contains("frames/00-00-0"));

    // Steps in order, with the frame label of 01 §11.
    let steps: Vec<(String, String)> = f
        .events
        .progress(&job)
        .iter()
        .map(|p| (p["step"].as_str().unwrap_or("-").to_string(), p["status"].as_str().unwrap().to_string()))
        .collect();
    let expected = [
        ("-", "queued"),
        ("meta", "active"),
        ("meta", "done"),
        ("transcript", "active"),
        ("transcript", "done"),
        ("frames", "active"),
        ("frames", "done"),
        ("-", "done"),
    ];
    assert_eq!(steps, expected.map(|(a, b)| (a.to_string(), b.to_string())));
    assert!(f.events.progress(&job).iter().any(|p| p["detail"] == "1 min → 10 frames"));

    // Nothing outside the inkboard: the root holds only the inkboard folder.
    let root = f.folder.parent().unwrap();
    assert_eq!(std::fs::read_dir(root).unwrap().count(), 1);
    assert!(children().is_empty(), "{:?}", children());

    // A re-import skips every finished step and regenerates a deleted frame.
    std::fs::remove_file(dir.join(frames[0])).unwrap();
    std::fs::write(dir.join("context.md"), "# kept with the agent's descriptions\n").unwrap();
    let again = f.import("capCapCap01", false);
    assert_eq!(f.wait(&again)["status"], "done");
    assert!(dir.join(frames[0]).exists());
    assert_eq!(std::fs::read_to_string(dir.join("context.md")).unwrap(), "# kept with the agent's descriptions\n");

    // get_video_context, as the MCP tool calls it.
    let found = Core::video_context(&f.folder, "Entropy the arrow of time").unwrap();
    assert_eq!(found["path"], "videos/capCapCap01/context.md");
}

#[test]
fn without_captions_whisper_transcribes_after_downloading_the_model_once() {
    let f = fixture(FeatureSet::all_on(), false);
    let job = f.import("noCaption01", false);
    assert_eq!(f.wait(&job)["status"], "done");
    let dir = f.video_dir("noCaption01");
    let meta: Value = serde_json::from_slice(&std::fs::read(dir.join("meta.json")).unwrap()).unwrap();
    assert_eq!(meta["transcriptSource"], "whisper");
    assert_eq!(std::fs::read(f.support.join("models/ggml-base.en.bin")).unwrap(), b"model\n");
    assert!(f
        .events
        .progress(&job)
        .iter()
        .any(|p| p["detail"].as_str().unwrap().starts_with("Downloading the speech model")));
    assert_eq!(
        std::fs::read_to_string(dir.join("transcript.md")).unwrap(),
        "[00:00:00] Speech without captions.\n[00:00:30] Heat flows from hot to cold.\n"
    );
    assert!(TEMPORARY.iter().all(|t| !dir.join(t).exists()));
    // Flat frames are blurred: the guard tried the neighbors and left no probe files behind.
    assert!(files(&dir.join("frames")).iter().all(|f| !f.starts_with(".probe")));
    assert!(read_frames_len(&dir) >= 10);
}

fn read_frames_len(dir: &Path) -> usize {
    let frames: Value = serde_json::from_slice(&std::fs::read(dir.join("frames.json")).unwrap()).unwrap();
    frames.as_array().unwrap().len()
}

#[test]
fn without_captions_and_with_speech_to_text_off_the_transcript_step_fails() {
    let off = FeatureSet { whisper_fallback: false, ..FeatureSet::all_on() };
    let f = fixture(off, true);
    let job = f.import("noCaption01", false);
    let last = f.wait(&job);
    assert_eq!((last["step"].as_str(), last["status"].as_str()), (Some("transcript"), Some("failed")));
    assert_eq!(last["detail"], "No captions, and speech-to-text is turned off");
    assert!(!f.support.join("models").exists(), "the model is never downloaded");
    // Retry resumes after the finished metadata step.
    std::fs::copy(f.bin.join("fixtures/captions.vtt"), f.video_dir("noCaption01").join("transcript.vtt")).unwrap();
    std::fs::write(f.video_dir("noCaption01").join("transcript.md"), "[00:00:00] Added by hand.\n").unwrap();
    let retried = f.core.video_retry(&job).unwrap();
    assert_eq!(retried.job_id, job);
    assert_eq!(f.wait(&job)["status"], "done");
    assert!(f.core.video_retry("v_unknown").is_err());
}

#[test]
fn restricted_videos_and_bad_links_get_the_documented_messages() {
    let f = fixture(FeatureSet::all_on(), true);
    let job = f.import("privateVid1", false);
    let last = f.wait(&job);
    assert_eq!(
        (last["step"].as_str(), last["detail"].as_str()),
        (Some("meta"), Some("This video can't be downloaded (private or restricted)"))
    );
    let bad =
        f.core.video_import(&f.workspace, &VideoRequest { url: "https://vimeo.com/1".into(), ..request("x", false) });
    assert_eq!(bad.unwrap_err().message, "Paste a YouTube link");
}

#[test]
fn a_stale_extractor_updates_yt_dlp_and_retries_once() {
    let f = fixture(FeatureSet::all_on(), true);
    let job = f.import("brokenOnce1", false);
    assert_eq!(f.wait(&job)["status"], "done");
    assert!(f.bin.join("updated").exists());
    assert!(f
        .events
        .progress(&job)
        .iter()
        .any(|p| p["detail"] == "YouTube changed something. Updating the downloader…"));
}

#[test]
fn cancel_stops_the_running_download_and_leaves_no_process_or_temporary_file() {
    let f = fixture(FeatureSet::all_on(), true);
    let slow = f.import("slowVideo01", false);
    let queued = f.import("capCapCap01", false);
    let pid_file = f.folder.join("videos/.fake-ytdlp-pid");
    let deadline = Instant::now() + Duration::from_secs(20);
    while !f.folder.join(".fake-sleep-pid").exists() && !pid_file.exists() {
        assert!(Instant::now() < deadline, "the slow download never started");
        std::thread::sleep(Duration::from_millis(50));
    }
    std::thread::sleep(Duration::from_millis(200));
    // The second job is still queued: cancelling it removes it without running it.
    f.core.video_cancel(&queued).unwrap();
    assert_eq!(f.events.last(&queued)["status"], "cancelled");
    f.core.video_cancel(&slow).unwrap();
    assert_eq!(f.wait(&slow)["status"], "cancelled");
    let sleeper = std::fs::read_to_string(f.folder.join(".fake-sleep-pid")).unwrap();
    std::thread::sleep(Duration::from_millis(100));
    assert!(!alive(&sleeper), "the download's own child was killed too");
    assert!(children().is_empty(), "{:?}", children());
    let dir = f.video_dir("slowVideo01");
    assert!(TEMPORARY.iter().all(|t| !dir.join(t).exists()), "{:?}", files(&dir));
    assert!(dir.join("transcript.md").exists(), "finished steps are kept");
    assert!(!f.video_dir("capCapCap01").exists(), "the cancelled queued job never ran");
    assert!(f.core.video_cancel(&slow).is_err());
}

#[test]
fn renaming_an_inkboard_is_refused_while_an_import_is_queued_or_running() {
    let f = fixture(FeatureSet::all_on(), true);
    let slow = f.import("slowVideo01", false);
    let rename = inkboard_lib::workspace::WorkspacePatch { name: Some("Optics".into()), ..Default::default() };
    let err = f.core.workspace_update(&f.workspace, &rename).unwrap_err();
    assert_eq!(err.code, "conflict");
    assert!(f.folder.exists());
    f.core.video_cancel(&slow).unwrap();
    assert_eq!(f.wait(&slow)["status"], "cancelled");
    let deadline = Instant::now() + Duration::from_secs(10);
    while f.core.workspace_update(&f.workspace, &rename).is_err() {
        assert!(Instant::now() < deadline, "the rename stayed refused after the import ended");
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(!f.folder.exists());
}

#[test]
fn write_notes_runs_the_agent_into_a_new_video_tab() {
    let f = fixture(FeatureSet::all_on(), true);
    let mut request = request("capCapCap01", true);
    request.keep_context = false;
    request.agent = Some("claude".into());
    let job = f.core.video_import(&f.workspace, &request).unwrap().job_id;
    let last = f.wait(&job);
    assert_eq!(last["status"], "done", "{last}");
    assert_eq!(last["detail"], "Notes ready · context.md saved for chat");
    let tab_id = last["notesTabId"].as_str().unwrap();
    let manifest = f.core.workspace_open(&f.workspace).unwrap();
    let tab = manifest.tabs.iter().find(|t| t.id == tab_id).unwrap();
    assert_eq!(tab.title, "Video: Entropy the arrow of time");
    let dir = f.video_dir("capCapCap01");
    let meta: Value = serde_json::from_slice(&std::fs::read(dir.join("meta.json")).unwrap()).unwrap();
    assert_eq!(meta["notesTabId"], tab_id);
    // The fake agent placed no frame, so "Keep context" off dropped them and the raw captions.
    assert!(
        !dir.join("transcript.vtt").exists() && dir.join("context.md").exists() && dir.join("transcript.md").exists()
    );
    assert_eq!(read_frames_len(&dir), 0);
    let notes = f.events.progress(&job);
    assert!(notes.iter().any(|p| p["step"] == "notes" && p["status"] == "active" && p["detail"] == "Claude Code"));
    let argv = std::fs::read_to_string(f.folder.join(".inkboard/fake-argv.txt")).unwrap();
    assert!(argv.contains(
        "Write study notes for the video in videos/capCapCap01/ onto the tab \"Video: Entropy the arrow of time\"."
    ));
    assert!(children().is_empty(), "{:?}", children());
}

#[test]
fn the_import_is_refused_with_its_feature_off() {
    let f = fixture(FeatureSet { youtube_import: false, whisper_fallback: false, ..FeatureSet::all_on() }, true);
    let refused = f.core.video_import(&f.workspace, &request("capCapCap01", false)).unwrap_err();
    assert_eq!(refused.code, "feature_disabled");
    assert_eq!(f.core.video_cancel("v_x").unwrap_err().code, "feature_disabled");
    assert_eq!(f.core.video_retry("v_x").unwrap_err().code, "feature_disabled");
}
