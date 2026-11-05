//! Finding the agent CLIs and the environment they run in (05 §1). An app opened from Finder gets a
//! minimal `PATH`, so the user's login-shell `PATH` is resolved once and used for lookup and children.
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use crate::paths;

const LOGIN_SHELL: &str = "/bin/zsh";
const PROBE_POLL: Duration = Duration::from_millis(20);
/// How long to wait for a probe's stdout to close after the command exited.
const PROBE_DRAIN: Duration = Duration::from_millis(500);
/// A login shell that hangs on a prompt or a slow rc file must not hold up the first message.
const LOGIN_PATH_TIMEOUT: Duration = Duration::from_secs(5);
const FALLBACK_PATH: &str = "/usr/bin:/bin:/usr/sbin:/sbin";

/// Where agent binaries are looked up, and the `PATH` their children get.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AgentEnv {
    pub path: String,
    pub search_dirs: Vec<PathBuf>,
}

impl AgentEnv {
    /// The login `PATH`, then `~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin` (05 §1).
    pub fn system() -> AgentEnv {
        let path = login_path().unwrap_or_else(|| {
            tracing::warn!("could not read the login shell PATH; using the app's own");
            std::env::var("PATH").unwrap_or_else(|_| FALLBACK_PATH.into())
        });
        let home = paths::home_dir();
        let extra = [home.join(".local/bin"), PathBuf::from("/opt/homebrew/bin"), PathBuf::from("/usr/local/bin")];
        let search_dirs = split_path(&path).into_iter().chain(extra).collect();
        AgentEnv { path, search_dirs }
    }

    /// Only these folders, for tests with fake agent scripts.
    pub fn with_dirs(dirs: Vec<PathBuf>) -> AgentEnv {
        let joined: Vec<String> = dirs.iter().map(|d| d.to_string_lossy().into_owned()).collect();
        AgentEnv { path: format!("{}:{FALLBACK_PATH}", joined.join(":")), search_dirs: dirs }
    }

    /// The first executable `binary` in the search folders, then under the npm global prefix.
    pub fn find(&self, binary: &str) -> Option<PathBuf> {
        self.search_dirs.iter().map(|d| d.join(binary)).find(|p| is_executable(p)).or_else(|| {
            let prefix = self.npm_prefix()?;
            Some(PathBuf::from(prefix).join("bin").join(binary)).filter(|p| is_executable(p))
        })
    }

    fn npm_prefix(&self) -> Option<String> {
        let npm = self.search_dirs.iter().map(|d| d.join("npm")).find(|p| is_executable(p))?;
        let mut command = Command::new(npm);
        command.args(["prefix", "-g"]).env("PATH", &self.path);
        let (ok, out) = probe(command, Duration::from_secs(5))?;
        ok.then(|| out.trim().to_string()).filter(|p| !p.is_empty())
    }

    /// The child's `PATH`: the binary's own folder first, so a `#!/usr/bin/env node` script finds
    /// the node it was installed with.
    pub fn child_path(&self, binary: &Path) -> String {
        match binary.parent().map(|p| p.to_string_lossy().into_owned()) {
            Some(dir) if !split_path(&self.path).iter().any(|p| p.to_string_lossy() == dir) => {
                format!("{dir}:{}", self.path)
            }
            _ => self.path.clone(),
        }
    }
}

fn split_path(path: &str) -> Vec<PathBuf> {
    path.split(':').filter(|p| !p.is_empty()).map(PathBuf::from).collect()
}

fn is_executable(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(path).map(|m| m.is_file() && m.permissions().mode() & 0o111 != 0).unwrap_or(false)
}

/// Runs `zsh -lic 'echo $PATH'`. An interactive shell may print other lines first, so the last
/// line that looks like a `PATH` wins.
fn login_path() -> Option<String> {
    let mut command = Command::new(LOGIN_SHELL);
    command.args(["-lic", "echo $PATH"]);
    let (ok, out) = probe(command, LOGIN_PATH_TIMEOUT)?;
    if !ok {
        return None;
    }
    out.lines().rev().map(str::trim).find(|l| l.starts_with('/') && !l.contains(' ')).map(str::to_string)
}

/// Runs a short command with stdin closed and a deadline, and returns its exit status and stdout.
/// It is killed when the deadline passes.
pub fn probe(command: Command, timeout: Duration) -> Option<(bool, String)> {
    probe_output(command, timeout, false).map(|(ok, out, _)| (ok, out))
}

/// Like `probe`, and also stderr when `with_stderr` is set (`codex login status` reports there).
pub fn probe_output(mut command: Command, timeout: Duration, with_stderr: bool) -> Option<(bool, String, String)> {
    let stderr = if with_stderr { Stdio::piped() } else { Stdio::null() };
    command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(stderr);
    let mut child = command.spawn().ok()?;
    let out_rx = drain(child.stdout.take()?);
    let err_rx = child.stderr.take().map(drain);
    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) if started.elapsed() < timeout => std::thread::sleep(PROBE_POLL),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                break None;
            }
        }
    };
    // A background job the command started may keep a pipe open after it exits; its output so far
    // is not worth waiting for.
    let out = out_rx.recv_timeout(PROBE_DRAIN).unwrap_or_default();
    let err = err_rx.and_then(|rx| rx.recv_timeout(PROBE_DRAIN).ok()).unwrap_or_default();
    status.map(|s| (s.success(), out, err))
}

/// Reads a pipe to its end on its own thread, so a full pipe never blocks the child.
fn drain(mut pipe: impl Read + Send + 'static) -> std::sync::mpsc::Receiver<String> {
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut out = String::new();
        let _ = pipe.read_to_string(&mut out);
        let _ = tx.send(out);
    });
    rx
}

#[cfg(test)]
mod tests {
    use std::os::unix::fs::PermissionsExt;

    use super::*;

    fn script(dir: &Path, name: &str, body: &str) -> PathBuf {
        let path = dir.join(name);
        std::fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path
    }

    #[test]
    fn finds_only_executables_in_order() {
        let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        std::fs::write(a.path().join("claude"), "not executable").unwrap();
        let wanted = script(b.path(), "claude", "exit 0");
        let env = AgentEnv::with_dirs(vec![a.path().into(), b.path().into()]);
        assert_eq!(env.find("claude"), Some(wanted));
        assert_eq!(env.find("codex"), None);
    }

    #[test]
    fn child_path_puts_the_binary_folder_first_once() {
        let env = AgentEnv { path: "/usr/bin:/opt/homebrew/bin".into(), search_dirs: vec![] };
        assert_eq!(
            env.child_path(Path::new("/Users/me/.local/bin/claude")),
            "/Users/me/.local/bin:/usr/bin:/opt/homebrew/bin"
        );
        assert_eq!(env.child_path(Path::new("/opt/homebrew/bin/codex")), "/usr/bin:/opt/homebrew/bin");
    }

    #[test]
    fn probe_reads_output_and_status() {
        let dir = tempfile::tempdir().unwrap();
        let ok = script(dir.path(), "ok", "echo 2.1.0");
        let bad = script(dir.path(), "bad", "echo nope; exit 3");
        assert_eq!(probe(Command::new(ok), Duration::from_secs(5)), Some((true, "2.1.0\n".into())));
        assert_eq!(probe(Command::new(bad), Duration::from_secs(5)), Some((false, "nope\n".into())));
        assert_eq!(probe(Command::new(dir.path().join("missing")), Duration::from_secs(1)), None);
    }

    #[test]
    fn probe_kills_a_command_past_its_deadline() {
        let dir = tempfile::tempdir().unwrap();
        let slow = script(dir.path(), "slow", "exec sleep 30");
        let started = Instant::now();
        assert_eq!(probe(Command::new(slow), Duration::from_millis(200)), None);
        assert!(started.elapsed() < Duration::from_secs(5));
    }

    #[test]
    fn probe_returns_when_a_background_job_keeps_stdout_open() {
        let dir = tempfile::tempdir().unwrap();
        let leaky = script(dir.path(), "leaky", "echo /usr/bin; (sleep 30 &)");
        let started = Instant::now();
        assert!(probe(Command::new(leaky), Duration::from_secs(5)).is_some_and(|(ok, _)| ok));
        assert!(started.elapsed() < Duration::from_secs(5));
    }
}
