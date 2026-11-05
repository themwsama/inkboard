//! Live smoke with the real `claude` and `codex` CLIs (10 Phase 3 accept): asking "What's on my
//! Lecture 1 tab?" answers from the tab's Markdown mirror. It calls the real models, so it is ignored
//! in the fast tier; run it locally, logged in to both CLIs:
//! `cargo nextest run --run-ignored only --test live_agents`.
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use inkboard_lib::agents::discovery::AgentEnv;
use inkboard_lib::agents::prompt::ChatContext;
use inkboard_lib::core::Core;
use inkboard_lib::error::AppResult;
use inkboard_lib::events::EventSink;
use inkboard_lib::trash::Trasher;
use rstest::rstest;
use serde_json::{json, Value};

const DEADLINE: Duration = Duration::from_secs(240);
/// A fact only the mirror holds, so a right answer proves the agent read it.
const FACT: &str = "The glycolysis quiz is on Thursday in room B12.";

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

#[rstest]
#[case::claude("claude")]
#[case::codex("codex")]
#[ignore = "calls the real agent CLIs and models"]
fn asking_about_lecture_1_answers_from_the_mirror(#[case] agent: &str) {
    let root_dir = tempfile::tempdir().unwrap();
    let support = tempfile::tempdir().unwrap();
    let root = root_dir.path().canonicalize().unwrap();
    std::fs::write(support.path().join("settings.json"), json!({ "rootFolder": root }).to_string()).unwrap();
    let sink = Arc::new(RecordingSink::default());
    let core = Core::new(support.path(), Box::new(NoTrash), sink.clone());
    core.set_agent_env(AgentEnv::system());
    let ws = core.workspace_create("Biology 201").unwrap().id;
    let manifest = core.workspace_open(&ws).unwrap();
    let tab = core.tab_rename(&ws, &manifest.tabs[0].id, "Lecture 1").unwrap();
    let mirror = root.join("Biology 201").join(tab.file.replace(".board.json", ".md"));
    std::fs::write(&mirror, format!("# Lecture 1\n\n- Glycolysis splits glucose into two pyruvate.\n- {FACT}\n"))
        .unwrap();

    let context = ChatContext { tab_id: Some(tab.id.clone()), selection: vec![] };
    let run =
        core.agent_send(&ws, agent, "What's on my Lecture 1 tab? Answer in two short lines.", &context).unwrap().run_id;
    let start = Instant::now();
    let end = loop {
        assert!(start.elapsed() < DEADLINE, "{agent} did not answer in time");
        let events = sink.0.lock().unwrap().clone();
        let done = events
            .into_iter()
            .find(|(e, p)| e == "chat-delta" && p["runId"] == run && (p["kind"] == "done" || p["kind"] == "error"));
        if let Some((_, end)) = done {
            break end;
        }
        std::thread::sleep(Duration::from_millis(200));
    };
    assert_eq!(end["kind"], "done", "{end}");
    let text = end["message"]["text"].as_str().unwrap_or_default();
    eprintln!("{agent} answered: {text}\nactivity: {}", end["message"]["activity"]);
    assert!(text.contains("Thursday") || text.contains("B12"), "{agent} did not read the mirror: {text}");
}

#[rstest]
#[case::claude("claude")]
#[case::codex("codex")]
#[ignore = "reads the real agent CLIs' login state"]
fn the_real_cli_reports_its_account_and_a_login_script(#[case] agent: &str) {
    let root_dir = tempfile::tempdir().unwrap();
    let support = tempfile::tempdir().unwrap();
    let root = root_dir.path().canonicalize().unwrap();
    std::fs::write(support.path().join("settings.json"), json!({ "rootFolder": root }).to_string()).unwrap();
    let core = Core::new(support.path(), Box::new(NoTrash), Arc::new(RecordingSink::default()));
    core.set_agent_env(AgentEnv::system());

    let status = core.agent_check(agent).unwrap();
    assert!(status.installed, "{agent} is not installed");
    assert_eq!(status.logged_in, Some(true), "{agent} is not logged in");
    assert!(status.account.as_deref().is_some_and(|a| !a.is_empty()), "{agent} named no account");
    let script = std::fs::read_to_string(core.agent_login_script(agent).unwrap()).unwrap();
    let login = if agent == "claude" { "'auth' 'login'" } else { "'login'" };
    assert!(script.contains(login), "{script}");
}
