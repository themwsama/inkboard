//! Steps 1–8 of the import (06 §1): metadata, transcript, keyframes and `context.md`, all inside
//! `videos/<id>/`. A step whose output already exists is skipped, so Retry and a re-import resume.
//! Whatever happens, the temporary video, audio and score files are deleted at the end (06 §7).
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde_json::Value;

use super::context::{self, Frame, Meta};
use super::keyframes;
use super::process::{self, Cancel, RunError};
use super::sidecars::{self, ModelError, Sidecars};
use super::transcript;
use super::url::VideoUrl;
use crate::workspace::atomic;

/// The UI's step list (01 §11): steps 1, 2–3, 4–8 and 9 of 06 §1.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    Meta,
    Transcript,
    Frames,
    Notes,
}

impl Step {
    pub fn key(self) -> &'static str {
        match self {
            Step::Meta => "meta",
            Step::Transcript => "transcript",
            Step::Frames => "frames",
            Step::Notes => "notes",
        }
    }
}

pub const MSG_RESTRICTED: &str = "This video can't be downloaded (private or restricted)";
pub const MSG_UPDATING: &str = "YouTube changed something. Updating the downloader…";
pub const MSG_NO_CAPTIONS_OFF: &str = "No captions, and speech-to-text is turned off";
pub const MSG_MODEL_OFFLINE: &str = "No captions. Connect to the internet once to download the speech model";
pub const MSG_OFFLINE: &str = "Can't reach YouTube. Check the internet connection";

/// Why a step failed, in words for the step list.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum JobError {
    Cancelled,
    /// yt-dlp's extractor no longer matches YouTube; the caller updates yt-dlp and retries once.
    Extractor(String),
    Failed(String),
}

impl JobError {
    pub fn message(&self) -> String {
        match self {
            JobError::Cancelled => "Cancelled".into(),
            JobError::Extractor(_) => MSG_UPDATING.into(),
            JobError::Failed(message) => message.clone(),
        }
    }
}

/// Where a job writes and what it may use.
pub struct JobContext<'a> {
    pub video: &'a VideoUrl,
    /// `<inkboard>/videos/<id>`.
    pub dir: PathBuf,
    pub sidecars: &'a Sidecars,
    pub whisper: bool,
    pub cancel: &'a Cancel,
    pub progress: &'a (dyn Fn(Step, &str) + Sync),
    pub now: String,
}

/// Files that only exist while a job runs.
const TEMPORARY: [&str; 5] = ["video.", "audio.", "scores.txt", "transcript.json", ".tmp"];
/// Frame extractions that run at once (06 §1 step 7).
const EXTRACT_PARALLEL: usize = 4;
/// Below this Laplacian variance a frame counts as blurred (06 §2).
const BLUR_LIMIT: f64 = 60.0;
const THUMB_W: u32 = 160;

fn failed(message: impl Into<String>) -> JobError {
    JobError::Failed(message.into())
}

/// Maps a sidecar failure to the messages of 06 §5.
fn sidecar_error(tool: &str, error: RunError) -> JobError {
    let stderr = match error {
        RunError::Cancelled => return JobError::Cancelled,
        RunError::Spawn(e) => return failed(format!("Inkboard could not start {tool}: {e}")),
        RunError::Failed { stderr } => stderr,
    };
    let lower = stderr.to_lowercase();
    let any = |needles: &[&str]| needles.iter().any(|n| lower.contains(n));
    if any(&["no space left on device", "disk full"]) {
        return failed("The disk is full. Free some space and retry");
    }
    if any(&[
        "private video",
        "video unavailable",
        "confirm your age",
        "members-only",
        "has been removed",
        "not available in your country",
        "sign in to confirm",
    ]) {
        return failed(MSG_RESTRICTED);
    }
    if any(&[
        "unable to extract",
        "nsig extraction failed",
        "signature extraction failed",
        "unsupported url",
        "requested format is not available",
        "http error 403",
    ]) {
        return JobError::Extractor(stderr);
    }
    if any(&[
        "unable to download webpage",
        "failed to resolve",
        "name resolution",
        "nodename nor servname",
        "network is unreachable",
        "timed out",
    ]) {
        return failed(MSG_OFFLINE);
    }
    let last = stderr.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("").trim();
    failed(if last.is_empty() {
        format!("{tool} failed")
    } else {
        format!("{tool} failed: {}", last.chars().take(200).collect::<String>())
    })
}

fn io_error(context: &str, error: std::io::Error) -> JobError {
    if error.raw_os_error() == Some(libc::ENOSPC) {
        failed("The disk is full. Free some space and retry")
    } else {
        failed(format!("Could not {context}: {error}"))
    }
}

impl JobContext<'_> {
    fn path(&self, name: &str) -> PathBuf {
        self.dir.join(name)
    }

    fn yt_dlp(&self, extra: &[&str]) -> Result<process::Output, JobError> {
        let mut args = self.sidecars.yt_dlp_base();
        args.extend(extra.iter().map(OsString::from));
        args.push(self.video.canonical.clone().into());
        process::run(&self.sidecars.yt_dlp, &args, &self.dir, self.cancel).map_err(|e| sidecar_error("yt-dlp", e))
    }

    fn write(&self, name: &str, bytes: &[u8]) -> Result<(), JobError> {
        atomic::write_atomic(&self.path(name), bytes).map(|_| ()).map_err(|e| failed(e.message))
    }

    /// Step 1: `meta.json`.
    fn meta(&self) -> Result<Meta, JobError> {
        if let Some(meta) = read_meta(&self.dir) {
            return Ok(meta);
        }
        let out = self.yt_dlp(&["--dump-single-json", "--skip-download", "--no-playlist"])?;
        let dump: Value = serde_json::from_slice(&out.stdout).map_err(|_| failed("YouTube sent no video details"))?;
        let meta = Meta::from_dump(&dump, &self.video.id, &self.video.canonical, &self.now)
            .ok_or_else(|| failed("This video has no length; live streams can't be imported"))?;
        write_meta(&self.dir, &meta)?;
        Ok(meta)
    }

    /// Steps 2 and 3: `transcript.vtt` and `transcript.md`.
    fn transcript(&self, meta: &mut Meta) -> Result<(), JobError> {
        if self.path("transcript.md").is_file() {
            return Ok(());
        }
        let source = match self.captions()? {
            Some(source) => source,
            None if !self.whisper => return Err(failed(MSG_NO_CAPTIONS_OFF)),
            None => self.whisper_transcript()?,
        };
        let vtt = std::fs::read_to_string(self.path("transcript.vtt")).map_err(|e| io_error("read the captions", e))?;
        let md = transcript::transcript_md(&vtt);
        if md.trim().is_empty() {
            return Err(failed("The captions are empty"));
        }
        self.write("transcript.md", md.as_bytes())?;
        meta.transcript_source = Some(source.into());
        write_meta(&self.dir, meta)
    }

    /// Step 2a. Keeps uploaded captions over automatic ones, as `transcript.vtt` (V1).
    fn captions(&self) -> Result<Option<&'static str>, JobError> {
        self.yt_dlp(&[
            "--skip-download",
            "--write-subs",
            "--write-auto-subs",
            "--sub-langs",
            "en.*,en",
            "--sub-format",
            "vtt",
            "--convert-subs",
            "vtt",
            "-o",
            "transcript.%(ext)s",
        ])?;
        let mut found: Vec<String> = std::fs::read_dir(&self.dir)
            .map_err(|e| io_error("read the video folder", e))?
            .flatten()
            .filter_map(|e| e.file_name().into_string().ok())
            .filter(|n| n.starts_with("transcript.en") && n.ends_with(".vtt"))
            .collect();
        found.sort();
        let keep = ["transcript.en.vtt", "transcript.en-orig.vtt"]
            .into_iter()
            .find(|n| found.iter().any(|f| f == n))
            .map(str::to_string)
            .or_else(|| found.first().cloned());
        let Some(keep) = keep else { return Ok(None) };
        for other in found.iter().filter(|f| **f != keep) {
            let _ = std::fs::remove_file(self.path(other));
        }
        std::fs::rename(self.path(&keep), self.path("transcript.vtt")).map_err(|e| io_error("keep the captions", e))?;
        Ok(Some(if keep == "transcript.en.vtt" { "captions" } else { "auto-captions" }))
    }

    /// Step 2b: the audio, transcribed by whisper.cpp.
    fn whisper_transcript(&self) -> Result<&'static str, JobError> {
        let report =
            |percent: u8| (self.progress)(Step::Transcript, &format!("Downloading the speech model ({percent} %)"));
        match sidecars::ensure_model(self.sidecars, self.cancel, &report) {
            Ok(()) => {}
            Err(ModelError::Cancelled) => return Err(JobError::Cancelled),
            Err(ModelError::Offline) => return Err(failed(MSG_MODEL_OFFLINE)),
            Err(ModelError::Corrupt) => return Err(failed("The speech model download was damaged. Retry")),
        }
        (self.progress)(Step::Transcript, "Transcribing the audio");
        self.yt_dlp(&[
            "-f",
            "bestaudio",
            "-x",
            "--audio-format",
            "wav",
            "--postprocessor-args",
            "ffmpeg:-ar 16000 -ac 1",
            "-o",
            "audio.%(ext)s",
        ])?;
        let args: Vec<OsString> = vec![
            "-m".into(),
            self.sidecars.model.clone().into_os_string(),
            "-f".into(),
            "audio.wav".into(),
            "-oj".into(),
            "-of".into(),
            "transcript".into(),
        ];
        process::run(&self.sidecars.whisper, &args, &self.dir, self.cancel).map_err(|e| sidecar_error("whisper", e))?;
        let _ = std::fs::remove_file(self.path("audio.wav"));
        let json =
            std::fs::read_to_string(self.path("transcript.json")).map_err(|e| io_error("read the transcription", e))?;
        let vtt = transcript::whisper_to_vtt(&json).ok_or_else(|| failed("Speech-to-text returned nothing"))?;
        self.write("transcript.vtt", vtt.as_bytes())?;
        let _ = std::fs::remove_file(self.path("transcript.json"));
        Ok("whisper")
    }

    /// Steps 4–7: a low-resolution copy, scene scores, picks, and `frames/*.jpg` + `frames.json`.
    fn frames(&self, meta: &mut Meta) -> Result<Vec<Frame>, JobError> {
        if let Some(frames) = read_frames(&self.dir) {
            return Ok(frames);
        }
        self.yt_dlp(&[
            "-f",
            "bv*[height<=480][vcodec^=avc1]/bv*[height<=480][ext=mp4]/bv*[height<=480]",
            "-o",
            "video.%(ext)s",
        ])?;
        let video = std::fs::read_dir(&self.dir)
            .map_err(|e| io_error("read the video folder", e))?
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .find(|n| n.starts_with("video.") && !n.ends_with(".part") && !n.ends_with(".ytdl"))
            .ok_or_else(|| failed("The video download produced no file"))?;
        let filter = "scale=320:-1,select='gte(scene,0)',metadata=print:file=scores.txt";
        let args: Vec<OsString> =
            ["-nostdin", "-i", &video, "-vf", filter, "-an", "-f", "null", "-"].iter().map(OsString::from).collect();
        process::run(&self.sidecars.ffmpeg, &args, &self.dir, self.cancel).map_err(|e| sidecar_error("ffmpeg", e))?;
        let scores = keyframes::parse_scores(&std::fs::read_to_string(self.path("scores.txt")).unwrap_or_default());
        let picks = keyframes::pick(&scores, meta.duration_sec);
        std::fs::create_dir_all(self.path("frames")).map_err(|e| io_error("create the frames folder", e))?;
        let frames = self.extract(&video, &picks)?;
        let json = serde_json::to_vec_pretty(&frames).map_err(|e| failed(e.to_string()))?;
        self.write("frames.json", &json)?;
        meta.frames = frames.len();
        write_meta(&self.dir, meta)?;
        Ok(frames)
    }

    fn extract_one(&self, video: &str, time: f64, out: &str) -> Result<(), JobError> {
        let at = format!("{time:.3}");
        let args: Vec<OsString> =
            ["-nostdin", "-y", "-ss", &at, "-i", video, "-frames:v", "1", "-vf", "scale=960:-1", "-q:v", "3", out]
                .iter()
                .map(OsString::from)
                .collect();
        process::run(&self.sidecars.ffmpeg, &args, &self.dir, self.cancel)
            .map(|_| ())
            .map_err(|e| sidecar_error("ffmpeg", e))
    }

    /// Step 7, four at a time, with the blur guard: a blurred pick tries ±0.5 s and keeps the sharpest.
    fn extract(&self, video: &str, picks: &[f64]) -> Result<Vec<Frame>, JobError> {
        let results: Mutex<Vec<Result<Frame, JobError>>> = Mutex::new(Vec::new());
        for chunk in picks.chunks(EXTRACT_PARALLEL) {
            std::thread::scope(|scope| {
                for &time in chunk {
                    let results = &results;
                    scope.spawn(move || {
                        let result = self.extract_sharp(video, time);
                        results.lock().expect("frame results").push(result);
                    });
                }
            });
            if self.cancel.is_cancelled() {
                return Err(JobError::Cancelled);
            }
        }
        let mut frames = results.into_inner().expect("frame results").into_iter().collect::<Result<Vec<_>, _>>()?;
        frames.sort_by(|a, b| a.time.total_cmp(&b.time));
        Ok(frames)
    }

    fn extract_sharp(&self, video: &str, time: f64) -> Result<Frame, JobError> {
        let file = format!("frames/{}", keyframes::frame_name(time));
        self.extract_one(video, time, &file)?;
        if sharpness_of(&self.path(&file)).is_some_and(|s| s < BLUR_LIMIT) {
            let mut best = (sharpness_of(&self.path(&file)).unwrap_or(0.0), time);
            for (i, neighbor) in [time - 0.5, time + 0.5].into_iter().enumerate() {
                let probe = format!("frames/.probe-{}-{i}.jpg", keyframes::frame_name(time).trim_end_matches(".jpg"));
                if neighbor >= 0.0 && self.extract_one(video, neighbor, &probe).is_ok() {
                    let score = sharpness_of(&self.path(&probe)).unwrap_or(0.0);
                    if score > best.0 {
                        best = (score, neighbor);
                        let _ = std::fs::rename(self.path(&probe), self.path(&file));
                    }
                }
                let _ = std::fs::remove_file(self.path(&probe));
            }
            return Ok(Frame { time: best.1, file, description: None });
        }
        Ok(Frame { time, file, description: None })
    }

    /// Step 8: `context.md`. An existing one may carry the agent's frame descriptions; it is kept.
    fn context(&self, meta: &Meta, frames: &[Frame]) -> Result<(), JobError> {
        if self.path("context.md").is_file() {
            return Ok(());
        }
        let transcript =
            std::fs::read_to_string(self.path("transcript.md")).map_err(|e| io_error("read the transcript", e))?;
        self.write("context.md", context::render(meta, frames, &transcript).as_bytes())
    }
}

/// The Laplacian variance of a 160px grayscale thumbnail of a JPEG.
fn sharpness_of(path: &Path) -> Option<f64> {
    let image = image::open(path).ok()?;
    let thumb = image.thumbnail(THUMB_W, THUMB_W).to_luma8();
    Some(keyframes::sharpness(thumb.as_raw(), thumb.width() as usize, thumb.height() as usize))
}

pub fn read_meta(dir: &Path) -> Option<Meta> {
    serde_json::from_slice(&std::fs::read(dir.join("meta.json")).ok()?).ok()
}

pub fn write_meta(dir: &Path, meta: &Meta) -> Result<(), JobError> {
    let bytes = serde_json::to_vec_pretty(meta).map_err(|e| failed(e.to_string()))?;
    atomic::write_atomic(&dir.join("meta.json"), &bytes).map(|_| ()).map_err(|e| failed(e.message))
}

/// The frame list, only when every listed frame is still on disk.
pub fn read_frames(dir: &Path) -> Option<Vec<Frame>> {
    let frames: Vec<Frame> = serde_json::from_slice(&std::fs::read(dir.join("frames.json")).ok()?).ok()?;
    (!frames.is_empty() && frames.iter().all(|f| crate::paths::safe_join(dir, &f.file).is_ok_and(|p| p.is_file())))
        .then_some(frames)
}

/// Deletes the job's temporary files, keeping everything the import produced.
pub fn clean(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let temporary = TEMPORARY.iter().any(|t| name.starts_with(t) || name.ends_with(t))
            || name.ends_with(".part")
            || name.ends_with(".ytdl")
            || (name.starts_with("transcript.") && name.ends_with(".vtt") && name != "transcript.vtt");
        if temporary && entry.file_type().is_ok_and(|t| t.is_file()) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
    if let Ok(frames) = std::fs::read_dir(dir.join("frames")) {
        for entry in frames.flatten() {
            if entry.file_name().to_string_lossy().starts_with(".probe-") {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
}

/// Runs steps 1–8. Reports each step as it starts and ends. Temporary files are removed on every
/// way out.
pub fn run(job: &JobContext) -> Result<Meta, JobError> {
    std::fs::create_dir_all(&job.dir).map_err(|e| io_error("create the video folder", e))?;
    let result = run_steps(job);
    clean(&job.dir);
    result
}

fn run_steps(job: &JobContext) -> Result<Meta, JobError> {
    (job.progress)(Step::Meta, "");
    let mut meta = job.meta()?;
    (job.progress)(Step::Transcript, "");
    job.transcript(&mut meta)?;
    let frames_label = format!("{} min → {} frames", meta.minutes(), keyframes::frame_count(meta.duration_sec));
    (job.progress)(Step::Frames, &frames_label);
    let frames = job.frames(&mut meta)?;
    job.context(&meta, &frames)?;
    Ok(meta)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sidecar_failures_map_to_the_documented_messages() {
        let fail = |stderr: &str| sidecar_error("yt-dlp", RunError::Failed { stderr: stderr.into() });
        assert_eq!(fail("ERROR: [youtube] x: Private video. Sign in").message(), MSG_RESTRICTED);
        assert_eq!(fail("ERROR: [youtube] x: Video unavailable").message(), MSG_RESTRICTED);
        assert!(matches!(
            fail("ERROR: [youtube] x: Unable to extract initial player response"),
            JobError::Extractor(_)
        ));
        assert_eq!(fail("ERROR: Unable to download webpage: <urlopen error>").message(), MSG_OFFLINE);
        assert!(fail("OSError: [Errno 28] No space left on device").message().contains("disk is full"));
        assert_eq!(fail("WARNING: x\nERROR: something odd\n\n").message(), "yt-dlp failed: ERROR: something odd");
        assert_eq!(fail("").message(), "yt-dlp failed");
        assert_eq!(sidecar_error("ffmpeg", RunError::Cancelled), JobError::Cancelled);
        let spawn = sidecar_error("ffmpeg", RunError::Spawn(std::io::Error::from(std::io::ErrorKind::NotFound)));
        assert!(spawn.message().starts_with("Inkboard could not start ffmpeg"));
        assert!(io_error("write", std::io::Error::from_raw_os_error(libc::ENOSPC)).message().contains("disk is full"));
    }

    #[test]
    fn cleaning_keeps_outputs_and_removes_temporary_files() {
        let dir = tempfile::tempdir().unwrap();
        let keep = ["meta.json", "transcript.vtt", "transcript.md", "frames.json", "context.md", "frames/00-00-03.jpg"];
        let remove = [
            "video.mp4",
            "video.webm.part",
            "audio.wav",
            "scores.txt",
            "transcript.json",
            "transcript.en-de.vtt",
            "x.ytdl",
            "frames/.probe-00-00-03-0.jpg",
        ];
        std::fs::create_dir_all(dir.path().join("frames")).unwrap();
        for name in keep.iter().chain(remove.iter()) {
            std::fs::write(dir.path().join(name), b"x").unwrap();
        }
        clean(dir.path());
        assert!(keep.iter().all(|n| dir.path().join(n).exists()));
        assert!(remove.iter().all(|n| !dir.path().join(n).exists()));
    }

    #[test]
    fn a_frame_list_counts_only_while_every_frame_exists() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("frames")).unwrap();
        let frames = vec![Frame { time: 3.0, file: "frames/00-00-03.jpg".into(), description: None }];
        std::fs::write(dir.path().join("frames.json"), serde_json::to_vec(&frames).unwrap()).unwrap();
        assert!(read_frames(dir.path()).is_none());
        std::fs::write(dir.path().join("frames/00-00-03.jpg"), b"x").unwrap();
        assert_eq!(read_frames(dir.path()).unwrap(), frames);
        std::fs::write(dir.path().join("frames.json"), br#"[{"time":1,"file":"../escape.jpg"}]"#).unwrap();
        assert!(read_frames(dir.path()).is_none());
    }
}
