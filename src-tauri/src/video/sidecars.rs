//! The helper binaries the import runs (06 §4, 08 §4): where they are, the yt-dlp copy that can
//! update itself, and the whisper model download.
use std::ffi::OsString;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use sha2::{Digest, Sha256};

use super::process::{self, Cancel, RunError};
use crate::error::{AppError, AppResult};

pub const MODEL_FILE: &str = "ggml-base.en.bin";
pub const MODEL_URL: &str = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin";
pub const MODEL_BYTES: u64 = 147_964_211;
pub const MODEL_SHA256: &str = "a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002";
const TRIPLE: &str = "aarch64-apple-darwin";
const UPDATE_EVERY: Duration = Duration::from_secs(24 * 3600);
const UPDATE_STAMP: &str = "yt-dlp.updated";

/// Paths of every tool a job uses. Tests point them at fakes.
#[derive(Debug, Clone)]
pub struct Sidecars {
    pub yt_dlp: PathBuf,
    pub ffmpeg: PathBuf,
    pub deno: PathBuf,
    pub whisper: PathBuf,
    /// Downloads the model; the system's own curl, so the app ships no TLS stack for it.
    pub curl: PathBuf,
    pub model: PathBuf,
    pub model_url: String,
    pub model_sha256: String,
    pub model_bytes: u64,
}

/// A bundled binary: next to the app's executable (`Contents/MacOS`, where Tauri puts `externalBin`),
/// or in a development checkout's `src-tauri/binaries/<name>-<triple>`.
pub fn bundled(name: &str) -> PathBuf {
    let beside = std::env::current_exe().ok().and_then(|exe| exe.parent().map(|dir| dir.join(name)));
    if let Some(path) = beside.filter(|p| p.is_file()) {
        return path;
    }
    let dev = Path::new(env!("CARGO_MANIFEST_DIR")).join("binaries").join(format!("{name}-{TRIPLE}"));
    if cfg!(debug_assertions) && dev.is_file() {
        return dev;
    }
    PathBuf::from(name)
}

impl Sidecars {
    /// The app's sidecars. yt-dlp runs from Application Support, so `yt-dlp -U` can replace it
    /// without breaking the app bundle's signature.
    pub fn discover(app_support: &Path) -> Sidecars {
        Sidecars {
            yt_dlp: app_support.join("bin/yt-dlp"),
            ffmpeg: bundled("ffmpeg"),
            deno: bundled("deno"),
            whisper: bundled("whisper-cli"),
            curl: PathBuf::from("/usr/bin/curl"),
            model: app_support.join("models").join(MODEL_FILE),
            model_url: MODEL_URL.into(),
            model_sha256: MODEL_SHA256.into(),
            model_bytes: MODEL_BYTES,
        }
    }

    /// The arguments every yt-dlp call takes: the bundled ffmpeg and the deno JS runtime (V1).
    pub fn yt_dlp_base(&self) -> Vec<OsString> {
        let mut deno = OsString::from("deno:");
        deno.push(&self.deno);
        vec![
            "--no-config".into(),
            "--ffmpeg-location".into(),
            self.ffmpeg.clone().into_os_string(),
            "--js-runtimes".into(),
            deno,
        ]
    }
}

/// Copies the bundled yt-dlp to `<app support>/bin/yt-dlp` the first time; later updates replace
/// that copy only.
pub fn install_yt_dlp(bundled: &Path, target: &Path) -> AppResult<()> {
    if target.is_file() {
        return Ok(());
    }
    if !bundled.is_file() {
        return Err(AppError::not_found("The video downloader is missing from Inkboard"));
    }
    let parent = target.parent().ok_or_else(|| AppError::invalid("yt-dlp needs a folder"))?;
    std::fs::create_dir_all(parent).map_err(|e| AppError::io("create the tools folder", &e))?;
    let temporary = target.with_extension("tmp");
    std::fs::copy(bundled, &temporary).map_err(|e| AppError::io("copy yt-dlp", &e))?;
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(&temporary, std::fs::Permissions::from_mode(0o755))
        .map_err(|e| AppError::io("copy yt-dlp", &e))?;
    std::fs::rename(&temporary, target).map_err(|e| AppError::io("copy yt-dlp", &e))
}

/// Runs `yt-dlp -U` when the last update is a day old or `force` is set (an extractor broke).
/// Returns whether an update ran.
pub fn update_yt_dlp(sidecars: &Sidecars, state_dir: &Path, force: bool, cancel: &Cancel) -> bool {
    let stamp = state_dir.join(UPDATE_STAMP);
    let fresh = std::fs::metadata(&stamp)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|at| SystemTime::now().duration_since(at).ok())
        .is_some_and(|age| age < UPDATE_EVERY);
    if fresh && !force {
        return false;
    }
    let cwd = sidecars.yt_dlp.parent().unwrap_or(state_dir);
    match process::run(&sidecars.yt_dlp, &["-U".into()], cwd, cancel) {
        Ok(_) => tracing::info!("yt-dlp is up to date"),
        Err(error) => tracing::warn!(?error, "yt-dlp could not update"),
    }
    let _ = std::fs::create_dir_all(state_dir);
    let _ = std::fs::write(&stamp, b"");
    true
}

/// The SHA-256 of a file, read in chunks so a 148 MB model is never held in memory.
pub fn sha256_file(path: &Path) -> std::io::Result<String> {
    let mut file = std::fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 64 * 1024];
    loop {
        let n = file.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        hasher.update(&buffer[..n]);
    }
    Ok(hasher.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

/// Why the model is not there to use.
#[derive(Debug, PartialEq, Eq)]
pub enum ModelError {
    Offline,
    Corrupt,
    Cancelled,
}

/// Downloads and verifies the whisper model on first use, reporting whole percents.
pub fn ensure_model(sidecars: &Sidecars, cancel: &Cancel, progress: &(dyn Fn(u8) + Sync)) -> Result<(), ModelError> {
    if sidecars.model.is_file() {
        return Ok(());
    }
    let dir = sidecars.model.parent().ok_or(ModelError::Corrupt)?;
    std::fs::create_dir_all(dir).map_err(|_| ModelError::Corrupt)?;
    let partial = sidecars.model.with_extension("download");
    let done = std::sync::atomic::AtomicBool::new(false);
    let result = std::thread::scope(|scope| {
        scope.spawn(|| {
            let mut last = 0u8;
            while !done.load(std::sync::atomic::Ordering::SeqCst) {
                let size = std::fs::metadata(&partial).map(|m| m.len()).unwrap_or(0);
                let percent = (size * 100 / sidecars.model_bytes.max(1)).min(99) as u8;
                if percent != last {
                    last = percent;
                    progress(percent);
                }
                std::thread::sleep(Duration::from_millis(250));
            }
        });
        let args: Vec<OsString> = vec![
            "-fsSL".into(),
            "--retry".into(),
            "2".into(),
            "-o".into(),
            partial.clone().into_os_string(),
            sidecars.model_url.clone().into(),
        ];
        let result = process::run(&sidecars.curl, &args, dir, cancel);
        done.store(true, std::sync::atomic::Ordering::SeqCst);
        result
    });
    match result {
        Ok(_) => {}
        Err(RunError::Cancelled) => {
            let _ = std::fs::remove_file(&partial);
            return Err(ModelError::Cancelled);
        }
        Err(_) => {
            let _ = std::fs::remove_file(&partial);
            return Err(ModelError::Offline);
        }
    }
    if sha256_file(&partial).ok().as_deref() != Some(sidecars.model_sha256.as_str()) {
        let _ = std::fs::remove_file(&partial);
        return Err(ModelError::Corrupt);
    }
    std::fs::rename(&partial, &sidecars.model).map_err(|_| ModelError::Corrupt)?;
    progress(100);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    fn fake_sidecars(dir: &Path) -> Sidecars {
        Sidecars {
            yt_dlp: dir.join("bin/yt-dlp"),
            ffmpeg: dir.join("ffmpeg"),
            deno: dir.join("deno"),
            whisper: dir.join("whisper-cli"),
            curl: dir.join("curl"),
            model: dir.join("models").join(MODEL_FILE),
            model_url: "https://example.invalid/model.bin".into(),
            model_sha256: "98ad61a25e3683b6adf2474b01bbe1c27de6aad2ce3a80ff4140fe473c14e691".into(),
            model_bytes: 6,
        }
    }

    fn script(path: &Path, body: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, format!("#!/bin/sh\n{body}\n")).unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
    }

    #[test]
    fn yt_dlp_is_copied_once_and_updates_at_most_daily() {
        let dir = tempfile::tempdir().unwrap();
        let sidecars = fake_sidecars(dir.path());
        let bundled = dir.path().join("bundled-yt-dlp");
        script(&bundled, &format!("echo update >> {}", dir.path().join("log").display()));
        assert!(install_yt_dlp(&dir.path().join("none"), &sidecars.yt_dlp).is_err());
        install_yt_dlp(&bundled, &sidecars.yt_dlp).unwrap();
        std::fs::write(&bundled, "changed").unwrap();
        install_yt_dlp(&bundled, &sidecars.yt_dlp).unwrap();
        assert_ne!(std::fs::read(&sidecars.yt_dlp).unwrap(), b"changed", "an installed copy is kept");
        let state = dir.path().join("state");
        let cancel = Cancel::default();
        assert!(update_yt_dlp(&sidecars, &state, false, &cancel));
        assert!(!update_yt_dlp(&sidecars, &state, false, &cancel));
        assert!(update_yt_dlp(&sidecars, &state, true, &cancel));
        assert_eq!(std::fs::read_to_string(dir.path().join("log")).unwrap(), "update\nupdate\n");
        let base = sidecars.yt_dlp_base();
        assert!(base.contains(&OsString::from("--js-runtimes")));
        assert!(base.iter().any(|a| a.to_string_lossy().starts_with("deno:")));
    }

    #[test]
    fn the_model_downloads_once_with_progress_and_a_checked_hash() {
        let dir = tempfile::tempdir().unwrap();
        let sidecars = fake_sidecars(dir.path());
        // A fake curl writing "model\n" (6 bytes) to its -o path, the 5th argument.
        script(&sidecars.curl, "printf 'model\\n' > \"$5\"");
        let seen = Mutex::new(Vec::new());
        ensure_model(&sidecars, &Cancel::default(), &|p| seen.lock().unwrap().push(p)).unwrap();
        assert_eq!(std::fs::read(&sidecars.model).unwrap(), b"model\n");
        assert_eq!(seen.lock().unwrap().last(), Some(&100));
        script(&sidecars.curl, "exit 9");
        ensure_model(&sidecars, &Cancel::default(), &|_| {}).unwrap();

        std::fs::remove_file(&sidecars.model).unwrap();
        assert_eq!(ensure_model(&sidecars, &Cancel::default(), &|_| {}), Err(ModelError::Offline));
        script(&sidecars.curl, "printf 'tampered' > \"$5\"");
        assert_eq!(ensure_model(&sidecars, &Cancel::default(), &|_| {}), Err(ModelError::Corrupt));
        assert!(!sidecars.model.exists() && !sidecars.model.with_extension("download").exists());
    }

    #[test]
    fn hashes_are_streamed() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("f");
        std::fs::write(&file, b"model\n").unwrap();
        assert_eq!(sha256_file(&file).unwrap(), "98ad61a25e3683b6adf2474b01bbe1c27de6aad2ce3a80ff4140fe473c14e691");
    }
}
