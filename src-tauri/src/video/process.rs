//! Running one sidecar for a pipeline step: an argument vector (never a shell string), a small
//! allowlisted environment, its own process group, and a cancel that kills that group. When the
//! step ends, anything left in the group is killed, so no child outlives its step (06 §7).
use std::ffi::OsString;
use std::io::Read;
use std::os::unix::process::CommandExt;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

/// The child's environment: locale, temp and network settings only. Tokens and build keys stay out.
const PASSED_ENV: [&str; 16] = [
    "HOME",
    "USER",
    "TMPDIR",
    "LANG",
    "TZ",
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "NO_PROXY",
    "ALL_PROXY",
    "http_proxy",
    "https_proxy",
    "no_proxy",
    "all_proxy",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    "PATH",
];
const POLL: Duration = Duration::from_millis(50);
/// The last lines of stderr kept for error messages.
const STDERR_KEEP: usize = 16 * 1024;

/// Cancels one job: the running step's process group is killed and later steps never start.
#[derive(Default)]
pub struct Cancel {
    cancelled: AtomicBool,
    groups: Mutex<Vec<i32>>,
}

impl Cancel {
    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        if let Ok(groups) = self.groups.lock() {
            groups.iter().for_each(|pid| kill_group(*pid));
        }
    }

    pub fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::SeqCst)
    }

    fn track(&self, pid: i32, on: bool) {
        if let Ok(mut groups) = self.groups.lock() {
            if on {
                groups.push(pid);
            } else {
                groups.retain(|p| *p != pid);
            }
        }
    }
}

fn kill_group(pid: i32) {
    // SAFETY: killpg only sends a signal; the group was created for this child.
    unsafe {
        libc::killpg(pid, libc::SIGKILL);
    }
}

#[derive(Debug)]
pub enum RunError {
    Cancelled,
    /// The binary could not be started (missing, not executable).
    Spawn(std::io::Error),
    /// Non-zero exit, with the tail of stderr.
    Failed {
        stderr: String,
    },
}

pub struct Output {
    pub stdout: Vec<u8>,
    pub stderr: String,
}

/// Runs `program args…` in `cwd` and waits for it, polling for a cancel.
pub fn run(program: &Path, args: &[OsString], cwd: &Path, cancel: &Cancel) -> Result<Output, RunError> {
    if cancel.is_cancelled() {
        return Err(RunError::Cancelled);
    }
    let mut command = Command::new(program);
    command.args(args).current_dir(cwd).env_clear().stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    for key in PASSED_ENV {
        if let Some(value) = std::env::var_os(key) {
            command.env(key, value);
        }
    }
    command.process_group(0);
    let mut child = command.spawn().map_err(RunError::Spawn)?;
    let pid = child.id() as i32;
    cancel.track(pid, true);
    let stdout = child.stdout.take().map(|mut out| {
        std::thread::spawn(move || {
            let mut bytes = Vec::new();
            let _ = out.read_to_end(&mut bytes);
            bytes
        })
    });
    let stderr = child.stderr.take().map(|mut err| {
        std::thread::spawn(move || {
            let mut bytes = Vec::new();
            let _ = err.read_to_end(&mut bytes);
            let text = String::from_utf8_lossy(&bytes).into_owned();
            let mut cut = text.len().saturating_sub(STDERR_KEEP);
            while !text.is_char_boundary(cut) {
                cut += 1;
            }
            text[cut..].to_string()
        })
    });
    let status = loop {
        if cancel.is_cancelled() {
            kill_group(pid);
        }
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) => std::thread::sleep(POLL),
            Err(_) => break None,
        }
    };
    // A grandchild (ffmpeg under yt-dlp) may still hold the pipes; end the whole group.
    kill_group(pid);
    cancel.track(pid, false);
    let stdout = stdout.and_then(|t| t.join().ok()).unwrap_or_default();
    let stderr = stderr.and_then(|t| t.join().ok()).unwrap_or_default();
    if cancel.is_cancelled() {
        return Err(RunError::Cancelled);
    }
    match status {
        Some(status) if status.success() => Ok(Output { stdout, stderr }),
        _ => Err(RunError::Failed { stderr }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::time::Instant;

    /// Running and not a zombie waiting to be reaped by init.
    pub fn alive(pid: i32) -> bool {
        let state = Command::new("ps").args(["-o", "stat=", "-p", &pid.to_string()]).output().unwrap();
        let state = String::from_utf8_lossy(&state.stdout);
        !state.trim().is_empty() && !state.trim().starts_with('Z')
    }

    fn sh(script: &str) -> Vec<OsString> {
        vec!["-c".into(), script.into()]
    }

    #[test]
    fn output_failure_and_a_missing_binary() {
        let cancel = Cancel::default();
        let dir = std::env::temp_dir();
        let ok = run(Path::new("/bin/sh"), &sh("echo out; echo err >&2"), &dir, &cancel).unwrap();
        assert_eq!((ok.stdout.as_slice(), ok.stderr.as_str()), (b"out\n".as_slice(), "err\n"));
        let Err(RunError::Failed { stderr }) = run(Path::new("/bin/sh"), &sh("echo nope >&2; exit 3"), &dir, &cancel)
        else {
            panic!("expected a failure")
        };
        assert_eq!(stderr, "nope\n");
        assert!(matches!(run(Path::new("/no/such/tool"), &[], &dir, &cancel), Err(RunError::Spawn(_))));
    }

    #[test]
    fn the_child_sees_only_the_allowlisted_environment() {
        std::env::set_var("INKBOARD_MCP_TOKEN_TEST", "secret");
        let out = run(Path::new("/bin/sh"), &sh("env"), &std::env::temp_dir(), &Cancel::default()).unwrap();
        let env = String::from_utf8(out.stdout).unwrap();
        assert!(!env.contains("INKBOARD_MCP_TOKEN_TEST"));
    }

    #[test]
    fn cancel_kills_the_whole_group_including_grandchildren() {
        let cancel = Arc::new(Cancel::default());
        let dir = tempfile::tempdir().unwrap();
        let marker = dir.path().join("grandchild.pid");
        let script = format!("sleep 30 & echo $! > {}; wait", marker.display());
        let canceller = cancel.clone();
        let started = Instant::now();
        let handle = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(300));
            canceller.cancel();
        });
        assert!(matches!(run(Path::new("/bin/sh"), &sh(&script), dir.path(), &cancel), Err(RunError::Cancelled)));
        handle.join().unwrap();
        assert!(started.elapsed() < Duration::from_secs(5));
        let grandchild: i32 = std::fs::read_to_string(&marker).unwrap().trim().parse().unwrap();
        std::thread::sleep(Duration::from_millis(100));
        assert!(!alive(grandchild), "the grandchild is gone");
        assert!(matches!(run(Path::new("/bin/sh"), &sh("true"), dir.path(), &cancel), Err(RunError::Cancelled)));
    }
}
