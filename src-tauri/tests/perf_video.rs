//! Perf smoke (09 §5.1, video import): after a whole import with stubbed sidecars, the core keeps
//! no heap from it and no child process runs. One test per file: dhat allows one profiler per process.
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use inkboard_lib::core::{Core, VideoRequest};
use inkboard_lib::error::AppResult;
use inkboard_lib::events::EventSink;
use inkboard_lib::trash::Trasher;
use inkboard_lib::video::sidecars::Sidecars;
use serde_json::{json, Value};

#[global_allocator]
static ALLOC: dhat::Alloc = dhat::Alloc;

/// The worker thread, the queue and the ended-job record of one import.
const RETAINED_LIMIT: usize = 64 * 1024;

struct NullSink;

impl EventSink for NullSink {
    fn emit(&self, _event: &str, _payload: Value) {}
}

struct NoTrash;

impl Trasher for NoTrash {
    fn trash(&self, _paths: &[PathBuf]) -> AppResult<()> {
        Ok(())
    }
}

fn child_count() -> usize {
    let me = std::process::id().to_string();
    let out = std::process::Command::new("ps").args(["-A", "-o", "ppid=,stat=,comm="]).output().unwrap();
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter(|l| {
            let cols: Vec<&str> = l.split_whitespace().collect();
            cols.len() >= 3 && cols[0] == me && !cols[1].starts_with('Z') && cols[2] != "ps"
        })
        .count()
}

fn import(core: &Core, workspace: &str, id: &str) {
    let request =
        VideoRequest { url: format!("https://youtu.be/{id}"), write_notes: false, keep_context: true, agent: None };
    core.video_import(workspace, &request).unwrap();
    let deadline = Instant::now() + Duration::from_secs(60);
    // The worker clears its flag once the queue is empty.
    std::thread::sleep(Duration::from_millis(50));
    while !core.video_idle() {
        assert!(Instant::now() < deadline, "the import did not end");
        std::thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn a_finished_import_leaves_no_heap_and_no_process() {
    let root_dir = tempfile::tempdir().unwrap();
    let support = tempfile::tempdir().unwrap();
    let bin = tempfile::tempdir().unwrap();
    let root = root_dir.path().canonicalize().unwrap();
    let settings = json!({ "rootFolder": root, "ytDlpAutoUpdate": false });
    std::fs::write(support.path().join("settings.json"), settings.to_string()).unwrap();
    let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests");
    for tool in ["yt-dlp", "ffmpeg", "whisper-cli", "curl"] {
        std::fs::copy(source.join("bin/video").join(tool), bin.path().join(tool)).unwrap();
    }
    std::fs::create_dir_all(bin.path().join("fixtures")).unwrap();
    for file in ["meta.json", "captions.vtt"] {
        std::fs::copy(source.join("fixtures/video").join(file), bin.path().join("fixtures").join(file)).unwrap();
    }
    image::GrayImage::from_fn(64, 48, |x, y| image::Luma([if (x / 4 + y / 4) % 2 == 0 { 20 } else { 235 }]))
        .save(bin.path().join("frame.jpg"))
        .unwrap();
    let core = Arc::new(Core::new(support.path(), Box::new(NoTrash), Arc::new(NullSink)));
    core.attach();
    core.set_video_sidecars(Sidecars {
        yt_dlp: bin.path().join("yt-dlp"),
        ffmpeg: bin.path().join("ffmpeg"),
        deno: bin.path().join("deno"),
        whisper: bin.path().join("whisper-cli"),
        curl: bin.path().join("curl"),
        model: support.path().join("models/ggml-base.en.bin"),
        model_url: "https://example.invalid/model".into(),
        // The fake curl writes "model\n".
        model_sha256: "98ad61a25e3683b6adf2474b01bbe1c27de6aad2ce3a80ff4140fe473c14e691".into(),
        model_bytes: 6,
    });
    let workspace = core.workspace_create("Perf").unwrap().id;
    core.workspace_open(&workspace).unwrap();
    import(&core, &workspace, "capCapCap01"); // warm-up: thread-locals, the jpeg decoder's tables

    let _profiler = dhat::Profiler::builder().testing().build();
    let before = dhat::HeapStats::get();
    import(&core, &workspace, "noCaption01");
    let after = dhat::HeapStats::get();
    let retained = after.curr_bytes.saturating_sub(before.curr_bytes);
    let blocks = after.total_blocks - before.total_blocks;
    println!("video import: peak {} KB, retained {} KB, {blocks} allocations", after.max_bytes / 1024, retained / 1024);
    dhat::assert!(retained <= RETAINED_LIMIT, "retained heap {retained} B over {RETAINED_LIMIT} B");
    dhat::assert_eq!(child_count(), 0);
    let dir = root.join("Perf/videos/noCaption01");
    dhat::assert!(dir.join("context.md").is_file(), "the measured import finished");
    for temporary in ["video.mp4", "audio.wav", "scores.txt", "transcript.json"] {
        dhat::assert!(!dir.join(temporary).exists(), "{temporary} was left behind");
    }
}
