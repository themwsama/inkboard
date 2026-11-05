//! Integration test 3 (09 §2): the core runs the fake `claude` and `codex` scripts in `tests/bin`,
//! which replay the recorded JSONL. Asserts the streamed events, history and sessions, Stop (SIGINT,
//! then SIGKILL), the timeout, the not-logged-in error, and that no agent process outlives its run.
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use inkboard_lib::agents::discovery::AgentEnv;
use inkboard_lib::agents::prompt::{ChatContext, SelectedItem};
use inkboard_lib::agents::run::RunConfig;
use inkboard_lib::core::Core;
use inkboard_lib::error::AppResult;
use inkboard_lib::events::EventSink;
use inkboard_lib::features::{Feature, FeatureSet};
use inkboard_lib::trash::Trasher;
use rstest::rstest;
use serde_json::{json, Value};

const RUN_DEADLINE: Duration = Duration::from_secs(10);
const SESSION: &str = "00000000-0000-4000-8000-000000000001";
/// A session this machine's CLI does not know (cleaned up, or made on another Mac).
const STALE: &str = "11111111-1111-4111-8111-111111111111";

#[derive(Default)]
struct RecordingSink(Mutex<Vec<(String, Value)>>);

impl EventSink for RecordingSink {
    fn emit(&self, event: &str, payload: Value) {
        self.0.lock().unwrap().push((event.to_string(), payload));
    }
}

struct NoTrash;

impl Trasher for NoTrash {
    fn trash(&self, _paths: &[PathBuf]) -> AppResult<()> {
        Ok(())
    }
}

struct Fixture {
    _dirs: (tempfile::TempDir, tempfile::TempDir),
    folder: PathBuf,
    core: Core,
    sink: Arc<RecordingSink>,
    ws: String,
}

fn bin_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/bin")
}

impl Fixture {
    fn new(features: FeatureSet) -> Self {
        Self::with_env(features, AgentEnv::with_dirs(vec![bin_dir()]))
    }

    fn with_env(features: FeatureSet, env: AgentEnv) -> Self {
        let root_dir = tempfile::tempdir().unwrap();
        let support = tempfile::tempdir().unwrap();
        let root = root_dir.path().canonicalize().unwrap();
        let settings = json!({ "rootFolder": root, "features": serde_json::to_value(features).unwrap() });
        std::fs::write(support.path().join("settings.json"), settings.to_string()).unwrap();
        let sink = Arc::new(RecordingSink::default());
        let core = Core::new(support.path(), Box::new(NoTrash), sink.clone());
        core.set_agent_env(env);
        let ws = core.workspace_create("Physics").unwrap().id;
        core.workspace_open(&ws).unwrap();
        Fixture { _dirs: (root_dir, support), folder: root.join("Physics"), core, sink, ws }
    }

    fn send(&self, agent: &str, text: &str) -> String {
        self.core.agent_send(&self.ws, agent, text, &ChatContext::default()).unwrap().run_id
    }

    fn deltas(&self, run_id: &str) -> Vec<Value> {
        let events = self.sink.0.lock().unwrap();
        events.iter().filter(|(e, p)| e == "chat-delta" && p["runId"] == run_id).map(|(_, p)| p.clone()).collect()
    }

    /// The last event of a run (`done` or `error`), once it arrived.
    fn end(&self, run_id: &str) -> Value {
        let start = Instant::now();
        while start.elapsed() < RUN_DEADLINE {
            if let Some(end) = self.deltas(run_id).into_iter().find(|d| d["kind"] == "done" || d["kind"] == "error") {
                return end;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        panic!("run {run_id} did not end; events: {:?}", self.deltas(run_id));
    }

    fn of_kind(&self, run_id: &str, kind: &str, field: &str) -> Vec<String> {
        self.deltas(run_id)
            .iter()
            .filter(|d| d["kind"] == kind)
            .map(|d| d[field].as_str().unwrap().to_string())
            .collect()
    }

    fn file(&self, rel: &str) -> String {
        std::fs::read_to_string(self.folder.join(rel)).unwrap_or_default()
    }

    fn store_session(&self, agent: &str, id: &str) {
        std::fs::create_dir_all(self.folder.join(".inkboard")).unwrap();
        std::fs::write(self.folder.join(".inkboard/sessions.json"), json!({ agent: id }).to_string()).unwrap();
    }

    /// Waits until the fake agent created `rel` (for example once its SIGINT trap is set).
    fn wait_for(&self, rel: &str) {
        let start = Instant::now();
        while !self.folder.join(rel).exists() {
            assert!(start.elapsed() < RUN_DEADLINE, "the fake agent never created {rel}");
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    /// Waits until the fake agent wrote its pid, which is also its process group.
    fn agent_pid(&self) -> i32 {
        let start = Instant::now();
        while start.elapsed() < RUN_DEADLINE {
            if let Ok(pid) = self.file(".inkboard/fake-pid").trim().parse() {
                return pid;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        panic!("the fake agent never started");
    }
}

/// True once no process of the group is left (zombies are reaped by the run's `wait`).
fn group_gone(pgid: i32) -> bool {
    let start = Instant::now();
    while start.elapsed() < RUN_DEADLINE {
        // SAFETY: signal 0 only checks whether the group exists.
        if unsafe { libc::killpg(pgid, 0) } != 0 {
            return true;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    false
}

#[test]
fn claude_streams_saves_history_and_resumes() {
    // A build secret in the app's environment must never reach an agent.
    std::env::set_var("VITE_TLDRAW_LICENSE_KEY", "secret");
    // Nor any other tool's token: the agent gets only its own allowlisted environment.
    std::env::set_var("GITHUB_TOKEN", "secret");
    let f = Fixture::new(FeatureSet::all_on());
    let run = f.send("claude", "What's on my Lecture 1 tab?");
    let end = f.end(&run);
    assert_eq!(end["kind"], "done", "{end}");
    assert_eq!(f.of_kind(&run, "tool", "line"), ["list_tabs", "add_text"]);
    let text = f.of_kind(&run, "text", "text").concat();
    assert!(text.ends_with("done"), "{text}");
    assert_eq!(end["message"]["text"], text);
    assert_eq!(end["message"]["role"], "assistant");
    assert!(group_gone(f.agent_pid()), "the agent outlived its run");
    assert_eq!(f.file(".inkboard/fake-env.txt"), "", "no secret or Inkboard variable reaches the agent");
    let argv = f.file(".inkboard/fake-argv.txt");
    assert!(argv.starts_with("-p\n[context]\n"), "{argv}");
    assert!(!argv.contains("--resume") && !argv.contains("mcp"), "{argv}");
    // Shell commands are off: Bash is denied, never allowed.
    assert!(argv.contains("--disallowedTools\nBash\n") && argv.matches("Bash").count() == 1, "{argv}");

    let history = f.core.agent_history(&f.ws, "claude").unwrap();
    assert_eq!(history.len(), 2);
    assert_eq!(history[0].text, "What's on my Lecture 1 tab?");
    assert!(f.file(".inkboard/sessions.json").contains(SESSION));
    assert!(f.core.agent_history(&f.ws, "codex").unwrap().is_empty());

    let again = f.send("claude", "And Lecture 2?");
    assert_eq!(f.end(&again)["kind"], "done");
    assert!(f.file(".inkboard/fake-argv.txt").contains(&format!("--resume\n{SESSION}\n")));
    assert_eq!(f.core.agent_history(&f.ws, "claude").unwrap().len(), 4);
}

#[test]
fn codex_streams_and_resumes_its_thread() {
    let f = Fixture::new(FeatureSet::all_on());
    let context = ChatContext {
        tab_id: None,
        selection: vec![SelectedItem { id: "shape:a".into(), kind: "text".into(), text: Some("Ohm".into()) }],
    };
    let run = f.core.agent_send(&f.ws, "codex", "Explain this", &context).unwrap().run_id;
    let end = f.end(&run);
    assert_eq!(end["kind"], "done", "{end}");
    assert_eq!(f.of_kind(&run, "tool", "line"), ["list_tabs", "add_text"]);
    assert!(f.of_kind(&run, "text", "text").concat().ends_with("\n\ndone"));
    let argv = f.file(".inkboard/fake-argv.txt");
    assert!(argv.starts_with("exec\n--json\n--cd\n"), "{argv}");
    assert!(argv.contains("selection: text:a \"Ohm\""), "{argv}");
    assert!(argv.contains("[instructions]"), "the first message carries the system prompt");
    assert!(group_gone(f.agent_pid()));

    let again = f.send("codex", "More");
    assert_eq!(f.end(&again)["kind"], "done");
    let argv = f.file(".inkboard/fake-argv.txt");
    assert!(argv.starts_with(&format!("exec\nresume\n{SESSION}\n")), "{argv}");
    assert!(!argv.contains("[instructions]"));
}

#[rstest]
#[case("claude")]
#[case("codex")]
fn stop_interrupts_the_agent(#[case] agent: &str) {
    let f = Fixture::new(FeatureSet::all_on());
    let run = f.send(agent, "FAKE_SLOW");
    let pid = f.agent_pid();
    f.wait_for(".inkboard/fake-ready");
    f.core.agent_stop(&run).unwrap();
    let end = f.end(&run);
    // The fake's SIGINT trap ran: Stop ended it cooperatively, not with the SIGKILL fallback.
    assert!(f.folder.join(".inkboard/fake-interrupted").exists(), "SIGINT ends a cooperative agent");
    assert_eq!(end["kind"], "done");
    assert_eq!(end["message"]["stopped"], true);
    assert!(group_gone(pid));
    assert_eq!(f.core.agent_history(&f.ws, agent).unwrap().len(), 2, "a stopped reply is kept");
}

#[test]
fn stop_kills_an_agent_that_ignores_sigint() {
    let f = Fixture::new(FeatureSet::all_on());
    f.core.set_agent_run_config(RunConfig { kill_grace: Duration::from_millis(300), ..RunConfig::default() });
    let run = f.send("claude", "FAKE_STUBBORN");
    let pid = f.agent_pid();
    f.core.agent_stop(&run).unwrap();
    let end = f.end(&run);
    assert_eq!(end["message"]["stopped"], true);
    assert!(group_gone(pid));
}

#[test]
fn a_run_past_the_timeout_is_stopped_with_an_error() {
    let f = Fixture::new(FeatureSet::all_on());
    f.core.set_agent_run_config(RunConfig {
        timeout: Duration::from_millis(400),
        kill_grace: Duration::from_millis(300),
    });
    let run = f.send("claude", "FAKE_SLOW");
    let pid = f.agent_pid();
    let end = f.end(&run);
    assert_eq!(end["kind"], "error");
    assert!(end["message"]["error"].as_str().unwrap().contains("didn't finish within 1 minutes"), "{end}");
    assert!(group_gone(pid));
}

#[rstest]
#[case("claude", "Claude Code isn't logged in. Open Terminal, run `claude` and log in.")]
#[case("codex", "Codex isn't logged in. Open Terminal and run `codex login`.")]
fn a_logged_out_agent_says_how_to_log_in(#[case] agent: &str, #[case] copy: &str) {
    let f = Fixture::new(FeatureSet::all_on());
    let run = f.send(agent, "FAKE_AUTH");
    let end = f.end(&run);
    assert_eq!(end["kind"], "error");
    assert_eq!(end["message"]["error"], copy);
    // The session id seen before the failure is kept only when the run produced one.
    assert!(!f.file(".inkboard/sessions.json").contains(agent));
}

#[rstest]
#[case("claude")]
#[case("codex")]
fn a_session_the_cli_lost_is_forgotten_and_the_message_sent_again(#[case] agent: &str) {
    let f = Fixture::new(FeatureSet::all_on());
    f.store_session(agent, STALE);
    let run = f.send(agent, "FAKE_STALE hello");
    let end = f.end(&run);
    assert_eq!(end["kind"], "done", "{end}");
    assert!(f.of_kind(&run, "text", "text").concat().ends_with("done"));
    let argv = f.file(".inkboard/fake-argv.txt");
    assert!(!argv.contains(STALE), "the answer came from a new session: {argv}");
    if agent == "codex" {
        assert!(argv.contains("[instructions]"), "a new Codex thread gets the system prompt again");
    }
    let sessions = f.file(".inkboard/sessions.json");
    assert!(sessions.contains(SESSION) && !sessions.contains(STALE), "{sessions}");
    let history = f.core.agent_history(&f.ws, agent).unwrap();
    assert_eq!(history.len(), 2, "the message is saved once");
    assert_eq!(history[0].text, "FAKE_STALE hello");
    assert_eq!(history[1].error, None);

    let again = f.send(agent, "More");
    assert_eq!(f.end(&again)["kind"], "done");
    assert!(f.file(".inkboard/fake-argv.txt").contains(SESSION), "later messages resume the new session");
}

#[rstest]
#[case("claude")]
#[case("codex")]
fn a_transient_failure_on_a_resumed_session_keeps_it(#[case] agent: &str) {
    let f = Fixture::new(FeatureSet::all_on());
    f.store_session(agent, SESSION);
    let run = f.send(agent, "FAKE_TRANSIENT");
    let end = f.end(&run);
    assert_eq!(end["kind"], "error", "{end}");
    assert!(f.file(".inkboard/fake-argv.txt").contains(SESSION), "not sent again in a new session");
    assert!(f.file(".inkboard/sessions.json").contains(SESSION));
    assert_eq!(f.core.agent_history(&f.ws, agent).unwrap().len(), 2);
}

#[test]
fn stop_before_a_lost_session_is_retried_ends_the_run() {
    let f = Fixture::new(FeatureSet::all_on());
    f.store_session("claude", STALE);
    let run = f.send("claude", "FAKE_STALE HOLD_OUTPUT");
    f.wait_for(".inkboard/fake-ready");
    // The CLI has exited; its output is still open, so the run has not ended yet.
    std::thread::sleep(Duration::from_millis(200));
    f.core.agent_stop(&run).unwrap();
    let end = f.end(&run);
    assert_eq!(end["kind"], "done", "{end}");
    assert_eq!(end["message"]["stopped"], true);
    assert!(f.file(".inkboard/fake-argv.txt").contains(STALE), "no retry started after Stop");
    assert!(f.file(".inkboard/sessions.json").contains(STALE));
}

#[test]
fn quitting_before_a_lost_session_is_retried_starts_no_retry() {
    let f = Fixture::new(FeatureSet::all_on());
    f.store_session("claude", STALE);
    f.send("claude", "FAKE_STALE HOLD_OUTPUT");
    f.wait_for(".inkboard/fake-ready");
    std::thread::sleep(Duration::from_millis(200));
    f.core.agent_shutdown();
    assert!(f.file(".inkboard/fake-argv.txt").contains(STALE), "no retry started while quitting");
    let history = f.core.agent_history(&f.ws, "claude").unwrap();
    assert_eq!(history.len(), 2, "saved before shutdown returns");
    assert!(history[1].stopped);
}

#[test]
fn a_logged_out_agent_keeps_its_session() {
    let f = Fixture::new(FeatureSet::all_on());
    f.store_session("claude", STALE);
    let run = f.send("claude", "FAKE_AUTH");
    assert_eq!(f.end(&run)["kind"], "error");
    assert!(f.file(".inkboard/sessions.json").contains(STALE));
    assert_eq!(f.core.agent_history(&f.ws, "claude").unwrap().len(), 2);
}

#[test]
fn quitting_mid_reply_saves_the_message_and_the_partial_reply() {
    let f = Fixture::new(FeatureSet::all_on());
    f.send("claude", "FAKE_STUBBORN");
    let pid = f.agent_pid();
    f.core.agent_shutdown();
    let history = f.core.agent_history(&f.ws, "claude").unwrap();
    assert_eq!(history.len(), 2, "saved before shutdown returns");
    assert_eq!(history[0].text, "FAKE_STUBBORN");
    assert!(history[1].stopped);
    assert!(group_gone(pid));
}

#[test]
fn one_run_per_inkboard() {
    let f = Fixture::new(FeatureSet::all_on());
    let run = f.send("claude", "FAKE_SLOW");
    f.agent_pid();
    let second = f.core.agent_send(&f.ws, "codex", "hi", &ChatContext::default()).unwrap_err();
    assert_eq!(second.code, "conflict");
    f.core.agent_stop(&run).unwrap();
    f.end(&run);
    let next = f.send("codex", "hi");
    assert_eq!(f.end(&next)["kind"], "done");
}

#[test]
fn a_missing_cli_explains_how_to_install_it() {
    let empty = tempfile::tempdir().unwrap();
    let f = Fixture::with_env(FeatureSet::all_on(), AgentEnv::with_dirs(vec![empty.path().into()]));
    let err = f.core.agent_send(&f.ws, "claude", "hi", &ChatContext::default()).unwrap_err();
    assert_eq!(err.code, "agent_missing");
    assert_eq!(err.message, "Claude Code isn't installed. Install: `npm i -g @anthropic-ai/claude-code`");
    let status = f.core.agent_check("codex").unwrap();
    assert!(!status.installed);
}

#[test]
fn check_reports_version_and_login() {
    let f = Fixture::new(FeatureSet::all_on());
    let claude = f.core.agent_check("claude").unwrap();
    assert!(claude.installed);
    assert_eq!(claude.version.as_deref(), Some("2.1.308 (Claude Code)"));
    assert_eq!(claude.logged_in, Some(true));
    assert_eq!(claude.account.as_deref(), Some("fake@example.com · Max"));
    let codex = f.core.agent_check("codex").unwrap();
    assert_eq!(codex.logged_in, Some(true));
    assert_eq!(codex.account.as_deref(), Some("ChatGPT"));
    assert_eq!(f.core.agent_check("gpt").unwrap_err().code, "invalid_input");
}

#[test]
fn login_opens_the_cli_own_login_in_a_private_script() {
    use std::os::unix::fs::PermissionsExt;
    let f = Fixture::new(FeatureSet::all_on());
    let script = f.core.agent_login_script("claude").unwrap();
    assert_eq!(script.extension().and_then(|e| e.to_str()), Some("command"));
    assert_eq!(std::fs::metadata(&script).unwrap().permissions().mode() & 0o777, 0o700);
    let body = std::fs::read_to_string(&script).unwrap();
    assert!(body.contains("/claude' 'auth' 'login'"), "{body}");
    assert!(f.core.agent_login_script("codex").unwrap().ends_with("login-codex.command"));
    assert_eq!(f.core.agent_login_script("gpt").unwrap_err().code, "invalid_input");
}

#[test]
fn login_explains_how_to_install_a_missing_cli() {
    let empty = tempfile::tempdir().unwrap();
    let f = Fixture::with_env(FeatureSet::all_on(), AgentEnv::with_dirs(vec![empty.path().into()]));
    assert_eq!(f.core.agent_login_script("codex").unwrap_err().code, "agent_missing");
}

#[test]
fn a_bad_message_starts_nothing() {
    let f = Fixture::new(FeatureSet::all_on());
    let blank = f.core.agent_send(&f.ws, "claude", "   ", &ChatContext::default()).unwrap_err();
    assert_eq!(blank.code, "invalid_input");
    assert!(f.core.agent_send("nope", "claude", "hi", &ChatContext::default()).is_err());
    assert_eq!(f.file(".inkboard/fake-pid"), "");
}

#[rstest]
fn chat_is_gated_in_every_flag_state(#[values(0, 1, 2, 3, 4, 5, 6, 7, 8)] index: usize) {
    let (name, features) = FeatureSet::test_states().remove(index);
    let f = Fixture::new(features);
    let on = features.is_on(Feature::Chat);
    let code = |result: AppResult<()>| result.err().map(|e| e.code);
    let disabled = if on { None } else { Some("feature_disabled".to_string()) };
    assert_eq!(code(f.core.agent_history(&f.ws, "claude").map(|_| ())), disabled, "{name}");
    assert_eq!(code(f.core.agent_check("claude").map(|_| ())), disabled, "{name}");
    assert_eq!(code(f.core.agent_login_script("claude").map(|_| ())), disabled, "{name}");
    assert_eq!(code(f.core.agent_stop("r_none")), disabled, "{name}");
    if !on {
        let sent = f.core.agent_send(&f.ws, "claude", "hi", &ChatContext::default()).map(|_| ());
        assert_eq!(code(sent), disabled, "{name}");
        std::thread::sleep(Duration::from_millis(100));
        assert_eq!(f.file(".inkboard/fake-pid"), "", "{name}: no agent process exists with chat off");
    }
}

#[test]
fn a_new_inkboard_chats_with_the_default_agent() {
    let fx = Fixture::new(FeatureSet::defaults());
    assert_eq!(fx.core.workspace_open(&fx.ws).unwrap().agent, "claude");
    let settings = fx.core.settings_get().settings;
    fx.core.settings_set(inkboard_lib::settings::Settings { default_agent: "codex".into(), ..settings }).unwrap();
    let id = fx.core.workspace_create("Chemistry").unwrap().id;
    assert_eq!(fx.core.workspace_open(&id).unwrap().agent, "codex");
}

#[test]
fn renaming_an_inkboard_is_refused_while_a_reply_is_running() {
    let f = Fixture::new(FeatureSet::all_on());
    let slow = f.send("claude", "FAKE_SLOW");
    f.agent_pid();
    let rename = inkboard_lib::workspace::WorkspacePatch { name: Some("Optics".into()), ..Default::default() };
    let err = f.core.workspace_update(&f.ws, &rename).unwrap_err();
    assert_eq!(err.code, "conflict");
    assert!(err.message.contains("rename"), "{}", err.message);
    assert!(f.folder.exists(), "the folder stayed where the run writes");
    f.core.agent_stop(&slow).unwrap();
    f.end(&slow);
    // The run ends once its reply is saved; the rename then goes through and no ghost folder appears.
    let start = Instant::now();
    while f.core.workspace_update(&f.ws, &rename).is_err() {
        assert!(start.elapsed() < RUN_DEADLINE, "the rename stayed refused after the reply ended");
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(!f.folder.exists());
    assert_eq!(f.core.agent_history(&f.ws, "claude").unwrap().len(), 2);
}

#[test]
fn a_new_chat_starts_a_fresh_session_and_is_refused_mid_reply() {
    let f = Fixture::new(FeatureSet::all_on());
    let first = f.send("claude", "hi");
    assert_eq!(f.end(&first)["kind"], "done");
    let slow = f.send("claude", "FAKE_SLOW");
    f.agent_pid();
    assert_eq!(f.core.agent_new_chat(&f.ws, "claude").unwrap_err().code, "conflict");
    f.core.agent_stop(&slow).unwrap();
    f.end(&slow);

    f.core.agent_new_chat(&f.ws, "claude").unwrap();
    assert!(f.core.agent_history(&f.ws, "claude").unwrap().is_empty());
    let fresh = f.send("claude", "Hello again");
    assert_eq!(f.end(&fresh)["kind"], "done");
    assert!(!f.file(".inkboard/fake-argv.txt").contains("--resume"), "the new chat resumed the old session");
    assert_eq!(f.core.agent_history(&f.ws, "claude").unwrap().len(), 2);
}
