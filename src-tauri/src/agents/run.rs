//! One agent run (05 §1): a child process in its own process group, a reader thread that turns its
//! JSONL into deltas, a watchdog for the timeout, and Stop (SIGINT to the group, SIGKILL 3 s later).
use std::collections::VecDeque;
use std::io::{BufRead, BufReader};
use std::os::unix::process::CommandExt;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use super::discovery::AgentEnv;
use super::{AgentDriver, AgentId, RunRequest, StreamEvent};
use crate::error::{AppError, AppResult};

const STDERR_LINES: usize = 20;
/// Environment variables a child never inherits: build secrets (`VITE_*`, e.g. the tldraw key) and
/// Inkboard's own settings. The driver adds back only what the agent needs.
const PRIVATE_ENV_PREFIXES: [&str; 2] = ["VITE_", "INKBOARD_"];
const AUTH_HINTS: [&str; 6] =
    ["not logged in", "/login", "codex login", "invalid api key", "unauthorized", "authentication"];
/// How long to wait for the last stderr lines after the child exits.
const STDERR_DRAIN: Duration = Duration::from_millis(500);

#[derive(Debug, Clone, Copy)]
pub struct RunConfig {
    pub timeout: Duration,
    pub kill_grace: Duration,
}

impl Default for RunConfig {
    /// 15 minutes per run; SIGKILL 3 s after SIGINT (05 §1).
    fn default() -> Self {
        Self { timeout: Duration::from_secs(15 * 60), kill_grace: Duration::from_secs(3) }
    }
}

/// What the chat panel sees while a reply streams.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Delta {
    Text(String),
    Tool(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    Done,
    Stopped,
    TimedOut,
    Failed,
}

#[derive(Debug, Clone)]
pub struct RunResult {
    pub outcome: Outcome,
    pub reply: String,
    pub activity: Vec<String>,
    pub session: Option<String>,
    /// The readable message for a failed or timed-out run.
    pub error: Option<String>,
    /// The last lines of stderr, shown with an error.
    pub detail: Option<String>,
}

/// Builds the reply from stream events: text blocks are set apart by a blank line.
#[derive(Debug, Default)]
pub struct Reply {
    text: String,
    activity: Vec<String>,
    session: Option<String>,
    final_text: Option<String>,
    errors: Vec<String>,
    new_block: bool,
}

impl Reply {
    pub fn apply(&mut self, event: StreamEvent) -> Option<Delta> {
        match event {
            StreamEvent::TextStart => {
                self.new_block = !self.text.is_empty();
                None
            }
            StreamEvent::TextDelta(chunk) if chunk.is_empty() => None,
            StreamEvent::TextDelta(chunk) => {
                let separator = if !std::mem::take(&mut self.new_block) || self.text.ends_with("\n\n") {
                    ""
                } else if self.text.ends_with('\n') {
                    "\n"
                } else {
                    "\n\n"
                };
                let piece = format!("{separator}{chunk}");
                self.text.push_str(&piece);
                Some(Delta::Text(piece))
            }
            StreamEvent::ToolUse { summary } => {
                self.activity.push(summary.clone());
                Some(Delta::Tool(summary))
            }
            StreamEvent::Session(id) => {
                self.session = Some(id);
                None
            }
            StreamEvent::Final { text, session_id } => {
                self.final_text = Some(text);
                if session_id.is_some() {
                    self.session = session_id;
                }
                None
            }
            StreamEvent::Error { message } => {
                self.errors.push(message);
                None
            }
        }
    }

    /// A CLI that streamed no text but put its answer in the final event still shows it.
    fn fill_from_final(&mut self) -> Option<Delta> {
        let text = self.final_text.as_deref().filter(|t| !t.trim().is_empty() && self.text.is_empty())?;
        self.text = text.to_string();
        Some(Delta::Text(self.text.clone()))
    }
}

pub fn looks_like_auth_error(text: &str) -> bool {
    let lower = text.to_lowercase();
    AUTH_HINTS.iter().any(|hint| lower.contains(hint))
}

/// A run in progress. Dropping it does not stop the child.
pub struct RunHandle {
    pid: i32,
    stopped: Arc<AtomicBool>,
    finished: Arc<AtomicBool>,
    kill_grace: Duration,
}

impl RunHandle {
    /// SIGINT to the process group, then SIGKILL after the grace period if it is still running.
    pub fn stop(&self) {
        if self.finished.load(Ordering::SeqCst) {
            return;
        }
        self.stopped.store(true, Ordering::SeqCst);
        interrupt_then_kill(self.pid, self.finished.clone(), self.kill_grace);
    }

    /// SIGKILL now, for quitting.
    pub fn kill(&self) {
        if !self.finished.load(Ordering::SeqCst) {
            self.stopped.store(true, Ordering::SeqCst);
            signal_group(self.pid, libc::SIGKILL);
        }
    }
}

fn signal_group(pid: i32, signal: i32) {
    // SAFETY: killpg only sends a signal; `pid` is the group of a child this run spawned and still owns.
    unsafe {
        libc::killpg(pid, signal);
    }
}

fn interrupt_then_kill(pid: i32, finished: Arc<AtomicBool>, grace: Duration) {
    signal_group(pid, libc::SIGINT);
    std::thread::spawn(move || {
        std::thread::sleep(grace);
        if !finished.load(Ordering::SeqCst) {
            signal_group(pid, libc::SIGKILL);
        }
    });
}

pub type OnDelta = Box<dyn FnMut(Delta) + Send>;
pub type OnEnd = Box<dyn FnOnce(RunResult) + Send>;

/// Spawns the agent and streams its output on a reader thread. Returns once the child started.
pub fn start(
    binary: &Path,
    env: &AgentEnv,
    driver: Box<dyn AgentDriver>,
    request: &RunRequest,
    config: RunConfig,
    on_delta: OnDelta,
    on_end: OnEnd,
) -> AppResult<RunHandle> {
    let mut child = spawn(binary, env, driver.as_ref(), request)?;
    let pid = child.id() as i32;
    let stopped = Arc::new(AtomicBool::new(false));
    let finished = Arc::new(AtomicBool::new(false));
    let timed_out = Arc::new(AtomicBool::new(false));
    let (stderr_tail, stderr_done) = collect_stderr(&mut child);
    let (done_tx, done_rx) = mpsc::channel::<()>();
    {
        let (finished, timed_out) = (finished.clone(), timed_out.clone());
        std::thread::spawn(move || {
            if let Err(RecvTimeoutError::Timeout) = done_rx.recv_timeout(config.timeout) {
                timed_out.store(true, Ordering::SeqCst);
                interrupt_then_kill(pid, finished, config.kill_grace);
            }
        });
    }
    let reader = Reader {
        agent: driver.id(),
        driver,
        workspace: request.workspace.to_string_lossy().into_owned(),
        stopped: stopped.clone(),
        finished: finished.clone(),
        timed_out,
        stderr_tail,
        stderr_done,
        timeout: config.timeout,
    };
    std::thread::spawn(move || {
        let result = reader.read(child, on_delta);
        drop(done_tx);
        on_end(result);
    });
    Ok(RunHandle { pid, stopped, finished, kill_grace: config.kill_grace })
}

fn spawn(binary: &Path, env: &AgentEnv, driver: &dyn AgentDriver, request: &RunRequest) -> AppResult<Child> {
    let mut command = Command::new(binary);
    command
        .args(driver.args(request))
        .current_dir(&request.workspace)
        // With stdin open, the CLI waits 3 s for piped input first (A1).
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .process_group(0)
        .env("PATH", env.child_path(binary));
    for (key, _) in std::env::vars_os() {
        let key = key.to_string_lossy();
        if PRIVATE_ENV_PREFIXES.iter().any(|p| key.starts_with(p)) {
            command.env_remove(key.as_ref());
        }
    }
    command.envs(driver.env(request));
    command.spawn().map_err(|e| {
        AppError::new("agent_spawn", format!("{} couldn't start", driver.id().label())).with_detail(e.to_string())
    })
}

type StderrTail = Arc<Mutex<VecDeque<String>>>;

/// Reads stderr to the log and keeps its last lines; the receiver hears when stderr closed.
fn collect_stderr(child: &mut Child) -> (StderrTail, mpsc::Receiver<()>) {
    let tail = Arc::new(Mutex::new(VecDeque::with_capacity(STDERR_LINES)));
    let (done_tx, done_rx) = mpsc::channel();
    if let Some(stderr) = child.stderr.take() {
        let tail = tail.clone();
        std::thread::spawn(move || {
            let _done = done_tx;
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                tracing::info!(target: "agent", "{line}");
                if let Ok(mut tail) = tail.lock() {
                    if tail.len() == STDERR_LINES {
                        tail.pop_front();
                    }
                    tail.push_back(line);
                }
            }
        });
    }
    (tail, done_rx)
}

struct Reader {
    agent: AgentId,
    driver: Box<dyn AgentDriver>,
    workspace: String,
    stopped: Arc<AtomicBool>,
    finished: Arc<AtomicBool>,
    timed_out: Arc<AtomicBool>,
    stderr_tail: StderrTail,
    stderr_done: mpsc::Receiver<()>,
    timeout: Duration,
}

impl Reader {
    fn read(self, mut child: Child, mut on_delta: OnDelta) -> RunResult {
        let mut reply = Reply::default();
        if let Some(stdout) = child.stdout.take() {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                for event in self.driver.parse_line(&line, &self.workspace) {
                    if let Some(delta) = reply.apply(event) {
                        on_delta(delta);
                    }
                }
            }
        }
        let status = child.wait();
        self.finished.store(true, Ordering::SeqCst);
        // The stderr reader ends when the child's stderr closes; a grandchild holding it open only
        // delays the result by the drain time.
        let _ = self.stderr_done.recv_timeout(STDERR_DRAIN);
        let code = status.ok().and_then(|s| s.code());
        self.finish(reply, code, &mut on_delta)
    }

    fn finish(&self, mut reply: Reply, code: Option<i32>, on_delta: &mut OnDelta) -> RunResult {
        let tail: Vec<String> = self.stderr_tail.lock().map(|t| t.iter().cloned().collect()).unwrap_or_default();
        let detail = (!tail.is_empty()).then(|| tail.join("\n"));
        let label = self.agent.label();
        let (outcome, error) = if self.stopped.load(Ordering::SeqCst) {
            (Outcome::Stopped, None)
        } else if self.timed_out.load(Ordering::SeqCst) {
            let minutes = self.timeout.as_secs().div_ceil(60).max(1);
            (
                Outcome::TimedOut,
                Some(format!("{label} didn't finish within {minutes} minutes, so Inkboard stopped it.")),
            )
        } else if reply.final_text.is_some() {
            if let Some(delta) = reply.fill_from_final() {
                on_delta(delta);
            }
            (Outcome::Done, None)
        } else {
            let said = reply.errors.join("\n");
            let message = if looks_like_auth_error(&format!("{said}\n{}", tail.join("\n"))) {
                self.agent.login_message()
            } else if let Some(last) = reply.errors.last() {
                format!("{label} stopped with an error: {last}")
            } else {
                let code = code.map(|c| format!(" (exit code {c})")).unwrap_or_default();
                format!("{label} stopped unexpectedly{code}.")
            };
            (Outcome::Failed, Some(message))
        };
        RunResult {
            outcome,
            reply: reply.text,
            activity: reply.activity,
            session: reply.session,
            error,
            detail: if outcome == Outcome::Failed { detail } else { None },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn feed(events: Vec<StreamEvent>) -> (Reply, Vec<Delta>) {
        let mut reply = Reply::default();
        let deltas = events.into_iter().filter_map(|e| reply.apply(e)).collect();
        (reply, deltas)
    }

    #[test]
    fn blocks_are_set_apart_by_one_blank_line() {
        let (reply, deltas) = feed(vec![
            StreamEvent::TextStart,
            StreamEvent::TextDelta("I'll check.".into()),
            StreamEvent::ToolUse { summary: "read tabs/a.md".into() },
            StreamEvent::TextStart,
            StreamEvent::TextDelta("Lecture 1 ".into()),
            StreamEvent::TextDelta("has 3 items.".into()),
        ]);
        assert_eq!(reply.text, "I'll check.\n\nLecture 1 has 3 items.");
        assert_eq!(deltas[1], Delta::Tool("read tabs/a.md".into()));
        assert_eq!(deltas[2], Delta::Text("\n\nLecture 1 ".into()));
    }

    #[test]
    fn a_trailing_newline_is_reused() {
        let (reply, _) = feed(vec![
            StreamEvent::TextStart,
            StreamEvent::TextDelta("Captain, I'll call them.\n".into()),
            StreamEvent::TextStart,
            StreamEvent::TextDelta("done".into()),
        ]);
        assert_eq!(reply.text, "Captain, I'll call them.\n\ndone");
    }

    #[test]
    fn final_fills_an_empty_reply_and_keeps_the_session() {
        let (mut reply, _) =
            feed(vec![StreamEvent::Session("s1".into()), StreamEvent::Final { text: "done".into(), session_id: None }]);
        assert_eq!(reply.fill_from_final(), Some(Delta::Text("done".into())));
        assert_eq!(reply.session.as_deref(), Some("s1"));
        let (mut streamed, _) = feed(vec![
            StreamEvent::TextDelta("done".into()),
            StreamEvent::Final { text: "done".into(), session_id: Some("s2".into()) },
        ]);
        assert_eq!(streamed.fill_from_final(), None, "already streamed");
        assert_eq!(streamed.session.as_deref(), Some("s2"));
    }

    #[test]
    fn auth_errors_are_recognized() {
        assert!(looks_like_auth_error("Invalid API key · Please run /login"));
        assert!(looks_like_auth_error("Error: Not logged in. Run `codex login`."));
        assert!(!looks_like_auth_error("stream disconnected before completion"));
    }
}
