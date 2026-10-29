//! Chat with Claude Code and Codex (05): `agent_send`, `agent_stop`, `agent_history`, `agent_check`.
//! Everything here needs the `chat` feature; with it off no agent process is ever started.
use std::collections::HashMap;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::{json, Value};

use super::Core;
use crate::agents::discovery::{probe, probe_output, AgentEnv};
use crate::agents::history::{self, ChatMessage, Role};
use crate::agents::prompt::{self, ChatContext, TabRef};
use crate::agents::run::{self, Delta, Outcome, RunConfig, RunHandle, RunResult};
use crate::agents::{driver, AgentId, AgentStatus, RunRequest};
use crate::error::{AppError, AppResult};
use crate::events::EventSink;
use crate::features::Feature;
use crate::workspace::manifest::{slug_of, WorkspaceManifest};
use crate::workspace::templates;

const CHECK_TIMEOUT: Duration = Duration::from_secs(10);
/// Owner-only and runnable: Terminal opens a `.command` file by running it.
const LOGIN_SCRIPT_MODE: u32 = 0o700;
/// How long quitting waits between SIGINT and SIGKILL for a run still going.
const QUIT_GRACE: Duration = Duration::from_millis(300);
/// How long quitting then waits for killed runs to save their messages.
const QUIT_SAVE: Duration = Duration::from_millis(1700);
const QUIT_POLL: Duration = Duration::from_millis(20);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunStarted {
    pub run_id: String,
}

struct ActiveRun {
    workspace_id: String,
    handle: RunHandle,
    /// Set by Stop, so a run between a failed resume and its retry is not started again.
    stop_requested: bool,
}

impl ActiveRun {
    fn stop(&mut self) {
        self.stop_requested = true;
        self.handle.stop();
    }
}

/// Agent state inside the core: the resolved environment, run settings, and the runs in progress.
pub struct Agents {
    pub(super) run_dir: PathBuf,
    env: OnceLock<AgentEnv>,
    config: Mutex<RunConfig>,
    runs: Arc<Mutex<HashMap<String, ActiveRun>>>,
}

impl Agents {
    pub fn new(app_support: &Path) -> Self {
        Self {
            run_dir: app_support.join("run"),
            env: OnceLock::new(),
            config: Mutex::new(RunConfig::default()),
            runs: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// Resolved on first use, not at launch, so a session that never chats starts no shell.
    fn env(&self) -> &AgentEnv {
        self.env.get_or_init(AgentEnv::system)
    }

    pub(super) fn busy(&self, workspace_id: &str) -> bool {
        self.runs.lock().map(|runs| runs.values().any(|r| r.workspace_id == workspace_id)).unwrap_or(false)
    }
}

fn now() -> String {
    crate::board::now_iso()
}

fn short_id(prefix: &str) -> String {
    format!("{prefix}_{}", &uuid::Uuid::new_v4().simple().to_string()[..12])
}

/// A resumed run started again without its session, for when the CLI no longer knows that session.
#[derive(Clone)]
struct Retry {
    binary: PathBuf,
    env: AgentEnv,
    config: RunConfig,
    request: RunRequest,
}

/// Where a run's results go when it ends.
#[derive(Clone)]
struct RunEnd {
    run_id: String,
    workspace_id: String,
    agent: AgentId,
    folder: PathBuf,
    user: ChatMessage,
    system_file: PathBuf,
    sink: Arc<dyn EventSink>,
    runs: Arc<Mutex<HashMap<String, ActiveRun>>>,
    retry: Option<Retry>,
}

impl RunEnd {
    fn event(&self, kind: &str, extra: Value) -> Value {
        let mut payload = json!({
            "runId": self.run_id, "workspaceId": self.workspace_id, "agent": self.agent.key(), "kind": kind,
        });
        if let (Some(target), Some(fields)) = (payload.as_object_mut(), extra.as_object()) {
            target.extend(fields.clone());
        }
        payload
    }

    fn deltas(&self) -> run::OnDelta {
        let sink = self.sink.clone();
        let base = self.event("", json!({}));
        Box::new(move |delta| {
            let mut payload = base.clone();
            let (kind, field, value) = match delta {
                Delta::Text(text) => ("text", "text", text),
                Delta::Tool(line) => ("tool", "line", line),
            };
            payload["kind"] = json!(kind);
            payload[field] = json!(value);
            sink.emit("chat-delta", payload);
        })
    }

    /// A resumed run that failed, for a reason other than login, without the CLI ever confirming the
    /// session could not resume: the session is gone (deleted by the CLI, or made on another Mac).
    fn lost_session(&self, result: &RunResult) -> bool {
        result.outcome == Outcome::Failed
            && result.session.is_none()
            && result.error != Some(self.agent.login_message())
    }

    /// Sends the same message again in a new session, under the same run id. The new session
    /// replaces the stored one once the CLI reports it. False when Stop came first.
    fn restart(&self, retry: Retry) -> AppResult<bool> {
        let next = RunEnd { retry: None, ..self.clone() };
        let mut runs = self.runs.lock().map_err(|_| state_error())?;
        if runs.get(&self.run_id).is_some_and(|r| r.stop_requested) {
            return Ok(false);
        }
        tracing::warn!(run = %self.run_id, agent = self.agent.key(), "the session could not be resumed; starting a new one");
        let handle = run::start(
            &retry.binary,
            &retry.env,
            driver(self.agent),
            &retry.request,
            retry.config,
            next.deltas(),
            Box::new(|r| next.finish(r)),
        )?;
        let run = ActiveRun { workspace_id: self.workspace_id.clone(), handle, stop_requested: false };
        runs.insert(self.run_id.clone(), run);
        Ok(true)
    }

    fn finish(mut self, mut result: RunResult) {
        if let Some(retry) = self.retry.take().filter(|_| self.lost_session(&result)) {
            match self.restart(retry) {
                Ok(true) => return,
                Ok(false) => result = RunResult { outcome: Outcome::Stopped, error: None, detail: None, ..result },
                Err(err) => tracing::error!(error = %err, "could not start the agent again"),
            }
        }
        if let Some(session) = &result.session {
            if let Err(err) = history::save_session(&self.folder, self.agent, session) {
                tracing::error!(error = %err, "could not store the agent session");
            }
        }
        let reply = ChatMessage {
            id: short_id("m"),
            role: Role::Assistant,
            text: result.reply,
            activity: result.activity,
            context: None,
            run_id: Some(self.run_id.clone()),
            error: result.error,
            stopped: result.outcome == Outcome::Stopped,
            at: now(),
        };
        if let Err(err) = history::append(&self.folder, self.agent, &[self.user.clone(), reply.clone()]) {
            tracing::error!(error = %err, "could not save the chat history");
        }
        let _ = std::fs::remove_file(&self.system_file);
        if let Ok(mut runs) = self.runs.lock() {
            runs.remove(&self.run_id);
        }
        let kind = match result.outcome {
            Outcome::Done | Outcome::Stopped => "done",
            Outcome::Failed | Outcome::TimedOut => "error",
        };
        tracing::info!(run = %self.run_id, agent = self.agent.key(), ?result.outcome, "agent run ended");
        let payload = self.event(kind, json!({ "message": reply, "detail": result.detail }));
        self.sink.emit("chat-delta", payload);
    }
}

impl Core {
    /// Tests point agent lookup at fake CLIs. Has no effect once the environment was resolved.
    pub fn set_agent_env(&self, env: AgentEnv) {
        let _ = self.agents.env.set(env);
    }

    pub fn set_agent_run_config(&self, config: RunConfig) {
        if let Ok(mut current) = self.agents.config.lock() {
            *current = config;
        }
    }

    pub fn agent_check(&self, agent: &str) -> AppResult<AgentStatus> {
        self.features.require(Feature::Chat)?;
        let agent = AgentId::parse(agent)?;
        let env = self.agents.env();
        let Some(binary) = env.find(agent.binary()) else {
            return Ok(AgentStatus { installed: false, version: None, logged_in: None, account: None });
        };
        let command = |args: Vec<String>| {
            let mut command = run::agent_command(&binary, env);
            command.args(args);
            command
        };
        let version = probe(command(vec!["--version".into()]), CHECK_TIMEOUT)
            .and_then(|(ok, out)| ok.then(|| out.lines().next().unwrap_or_default().trim().to_string()))
            .filter(|v| !v.is_empty());
        let driver = driver(agent);
        let login = probe_output(command(driver.login_args()), CHECK_TIMEOUT, true);
        let logged_in = login.as_ref().and_then(|(ok, out, _)| driver.logged_in(*ok, out));
        let account =
            login.as_ref().filter(|_| logged_in == Some(true)).and_then(|(_, out, err)| driver.account(out, err));
        Ok(AgentStatus { installed: true, version, logged_in, account })
    }

    /// Writes a Terminal script that runs the CLI's own login (`claude auth login`, `codex login`)
    /// and returns its path for the shell to open. Inkboard never sees the credentials.
    pub fn agent_login_script(&self, agent: &str) -> AppResult<PathBuf> {
        self.features.require(Feature::Chat)?;
        let agent = AgentId::parse(agent)?;
        let env = self.agents.env();
        let binary = env.find(agent.binary()).ok_or_else(|| AppError::new("agent_missing", agent.missing_message()))?;
        let dir = &self.agents.run_dir;
        std::fs::create_dir_all(dir).map_err(|e| AppError::io("create the run folder", &e))?;
        let path = dir.join(format!("login-{}.command", agent.key()));
        std::fs::write(&path, login_script(agent, &binary, &env.child_path(&binary), &driver(agent).sign_in_args()))
            .map_err(|e| AppError::io("write the login script", &e))?;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(LOGIN_SCRIPT_MODE))
            .map_err(|e| AppError::io("mark the login script runnable", &e))?;
        Ok(path)
    }

    pub fn agent_history(&self, workspace_id: &str, agent: &str) -> AppResult<Vec<ChatMessage>> {
        self.features.require(Feature::Chat)?;
        let agent = AgentId::parse(agent)?;
        let (folder, _) = self.folder_of(workspace_id)?;
        history::load(&folder, agent)
    }

    /// New chat (01 §10): refused while a reply runs in this inkboard, so the run cannot save its
    /// session into the conversation just left.
    pub fn agent_new_chat(&self, workspace_id: &str, agent: &str) -> AppResult<()> {
        self.features.require(Feature::Chat)?;
        let agent = AgentId::parse(agent)?;
        let (folder, _) = self.folder_of(workspace_id)?;
        let runs = self.agents.runs.lock().map_err(|_| state_error())?;
        if runs.values().any(|r| r.workspace_id == workspace_id) {
            return Err(AppError::conflict("Wait for the current reply to finish, or stop it."));
        }
        history::start_new(&folder, agent, &now())
    }

    pub fn agent_stop(&self, run_id: &str) -> AppResult<()> {
        self.features.require(Feature::Chat)?;
        if let Some(run) = self.agents.runs.lock().map_err(|_| state_error())?.get_mut(run_id) {
            run.stop();
        }
        Ok(())
    }

    /// Stops every run when the app quits, so no agent outlives it.
    pub fn agent_shutdown(&self) {
        let Ok(mut runs) = self.agents.runs.lock() else { return };
        if runs.is_empty() {
            return;
        }
        runs.values_mut().for_each(ActiveRun::stop);
        drop(runs);
        std::thread::sleep(QUIT_GRACE);
        // Each run leaves the map once its messages are saved.
        let deadline = Instant::now() + QUIT_SAVE;
        while Instant::now() < deadline {
            let Ok(runs) = self.agents.runs.lock() else { return };
            if runs.is_empty() {
                return;
            }
            runs.values().for_each(|r| r.handle.kill());
            drop(runs);
            std::thread::sleep(QUIT_POLL);
        }
        tracing::warn!("quit before every agent run saved its messages");
    }

    pub fn agent_send(
        &self,
        workspace_id: &str,
        agent: &str,
        text: &str,
        context: &ChatContext,
    ) -> AppResult<RunStarted> {
        self.features.require(Feature::Chat)?;
        let agent = AgentId::parse(agent)?;
        let text = prompt::validate_text(text)?;
        let (folder, manifest) = self.folder_of(workspace_id)?;
        if self.agents.busy(workspace_id) {
            return Err(AppError::conflict("Wait for the current reply to finish, or stop it."));
        }
        let env = self.agents.env().clone();
        let binary = env.find(agent.binary()).ok_or_else(|| AppError::new("agent_missing", agent.missing_message()))?;
        if let Err(err) = templates::ensure_agent_files(&folder, &manifest.name) {
            tracing::warn!(error = %err, "could not write the agent files");
        }
        let run_id = short_id("r");
        let (request, fresh) = self.run_request(&run_id, agent, &folder, &manifest, text, context)?;
        let config = *self.agents.config.lock().map_err(|_| state_error())?;
        let end = RunEnd {
            run_id: run_id.clone(),
            workspace_id: workspace_id.to_string(),
            agent,
            folder: folder.clone(),
            user: user_message(text, context),
            system_file: request.system_prompt_file.clone(),
            sink: self.sink.clone(),
            runs: self.agents.runs.clone(),
            retry: fresh.map(|request| Retry { binary: binary.clone(), env: env.clone(), config, request }),
        };
        let deltas = end.deltas();
        // Holding the lock across the spawn keeps a fast run from finishing before it is listed.
        let mut runs = self.agents.runs.lock().map_err(|_| state_error())?;
        // Checked again under the lock: two sends at once must not both resume the same session.
        if runs.values().any(|r| r.workspace_id == workspace_id) {
            let _ = std::fs::remove_file(&request.system_prompt_file);
            return Err(AppError::conflict("Wait for the current reply to finish, or stop it."));
        }
        let handle = run::start(&binary, &env, driver(agent), &request, config, deltas, Box::new(|r| end.finish(r)))
            .inspect_err(|_| {
                let _ = std::fs::remove_file(&request.system_prompt_file);
            })?;
        tracing::info!(run = %run_id, agent = agent.key(), resumed = request.session.is_some(), "agent run started");
        runs.insert(
            run_id.clone(),
            ActiveRun { workspace_id: workspace_id.to_string(), handle, stop_requested: false },
        );
        Ok(RunStarted { run_id })
    }

    fn run_request(
        &self,
        run_id: &str,
        agent: AgentId,
        folder: &Path,
        manifest: &WorkspaceManifest,
        text: &str,
        context: &ChatContext,
    ) -> AppResult<(RunRequest, Option<RunRequest>)> {
        let allow_shell = self.settings_snapshot().allow_agent_shell;
        let mcp = self.mcp_endpoint.get().cloned();
        let system = prompt::system_prompt(&manifest.name, mcp.is_some(), allow_shell);
        let system_file = self.agents.run_dir.join(format!("system-{run_id}.md"));
        crate::workspace::atomic::write_atomic(&system_file, system.as_bytes())?;
        let tab = context.tab_id.as_deref().and_then(|id| manifest.tabs.iter().find(|t| t.id == id));
        let mirror = tab.map(|t| format!("tabs/{}.md", slug_of(&t.file)));
        let tab_ref = tab.zip(mirror.as_deref()).map(|(t, m)| TabRef { id: &t.id, title: &t.title, mirror: m });
        let session = history::session(folder, agent);
        let videos = tab.map(|t| super::video::videos_of_tab(folder, &t.id)).unwrap_or_default();
        let message = prompt::message(tab_ref.as_ref(), &context.selection, &videos, text);
        let first = |message: &str| match agent {
            AgentId::Codex => prompt::with_preamble(&system, message),
            AgentId::Claude => message.to_string(),
        };
        let fresh = RunRequest {
            workspace: folder.to_path_buf(),
            prompt: first(&message),
            session: None,
            allow_shell,
            mcp,
            system_prompt_file: system_file,
        };
        // A resumed run keeps a fresh request in case the CLI no longer knows the session.
        Ok(match session {
            Some(session) => (RunRequest { prompt: message, session: Some(session), ..fresh.clone() }, Some(fresh)),
            None => (fresh, None),
        })
    }
}

fn user_message(text: &str, context: &ChatContext) -> ChatMessage {
    let selection: Vec<&str> = context.selection.iter().map(|s| s.id.as_str()).collect();
    ChatMessage {
        id: short_id("m"),
        role: Role::User,
        text: text.to_string(),
        activity: Vec::new(),
        context: Some(json!({ "tabId": context.tab_id, "selection": selection })),
        run_id: None,
        error: None,
        stopped: false,
        at: now(),
    }
}

fn state_error() -> AppError {
    AppError::new("state", "Chat state is unavailable")
}

/// A zsh script that runs `binary args…` on the agent's `PATH`, every word single-quoted so no
/// path is parsed.
fn login_script(agent: AgentId, binary: &Path, path: &str, args: &[String]) -> String {
    let words: Vec<String> = std::iter::once(binary.to_string_lossy().into_owned())
        .chain(args.iter().cloned())
        .map(|w| quoted(&w))
        .collect();
    format!(
        "#!/bin/zsh\n# Written by Inkboard to log in to {label}.\nclear\nexport PATH={}\n{}\necho\necho {}\n",
        quoted(path),
        words.join(" "),
        quoted("When you're done, go back to Inkboard. It checks again by itself."),
        label = agent.label(),
    )
}

fn quoted(word: &str) -> String {
    format!("'{}'", word.replace('\'', r"'\''"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_login_script_quotes_every_word() {
        let script = login_script(AgentId::Codex, Path::new("/Users/o'neil/bin/codex"), "/a b:/c", &["login".into()]);
        assert!(script.starts_with("#!/bin/zsh\n"));
        assert!(script.contains("export PATH='/a b:/c'\n"), "{script}");
        assert!(script.contains(r"'/Users/o'\''neil/bin/codex' 'login'"), "{script}");
    }
}
