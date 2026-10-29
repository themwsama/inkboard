//! Chat agents (05): the Claude Code and Codex CLIs installed on the Mac, driven through one trait.
//! Each driver builds an argument vector (no shell) and parses the CLI's JSONL stream into events.
pub mod claude;
pub mod codex;
pub mod discovery;
pub mod edit_guard;
pub mod history;
pub mod prompt;
pub mod run;

use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AgentId {
    Claude,
    Codex,
}

impl AgentId {
    pub fn parse(raw: &str) -> AppResult<AgentId> {
        match raw {
            "claude" => Ok(AgentId::Claude),
            "codex" => Ok(AgentId::Codex),
            _ => Err(AppError::invalid("Unknown agent")),
        }
    }

    pub fn key(self) -> &'static str {
        match self {
            AgentId::Claude => "claude",
            AgentId::Codex => "codex",
        }
    }

    /// The name the user sees.
    pub fn label(self) -> &'static str {
        match self {
            AgentId::Claude => "Claude Code",
            AgentId::Codex => "Codex",
        }
    }

    pub fn binary(self) -> &'static str {
        self.key()
    }

    /// The copy for a CLI that is not installed (01 §15).
    pub fn missing_message(self) -> String {
        match self {
            AgentId::Claude => "Claude Code isn't installed. Install: `npm i -g @anthropic-ai/claude-code`".into(),
            AgentId::Codex => "Codex isn't installed. Install: `npm i -g @openai/codex`".into(),
        }
    }

    /// The copy for a CLI that is not logged in (01 §15).
    pub fn login_message(self) -> String {
        match self {
            AgentId::Claude => "Claude Code isn't logged in. Open Terminal, run `claude` and log in.".into(),
            AgentId::Codex => "Codex isn't logged in. Open Terminal and run `codex login`.".into(),
        }
    }
}

/// `agent_check`: whether the CLI is installed, its version, and its login state when known.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentStatus {
    pub installed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub logged_in: Option<bool>,
    /// The account the CLI is logged into, as it names it (an email and plan, or a login method).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account: Option<String>,
}

/// Inkboard's local MCP server, given to the agent only when `mcpCanvasTools` is on (05 §5).
#[derive(Clone, PartialEq, Eq)]
pub struct McpEndpoint {
    pub port: u16,
    /// The per-launch bearer token. Only Codex's child environment carries it; never logged.
    pub token: String,
    /// `mcp-claude.json`, written at mode 0600 next to the system prompt.
    pub claude_config: PathBuf,
}

impl std::fmt::Debug for McpEndpoint {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("McpEndpoint")
            .field("port", &self.port)
            .field("token", &"[redacted]")
            .field("claude_config", &self.claude_config)
            .finish()
    }
}

/// Everything a driver needs to build one run's command.
#[derive(Debug, Clone)]
pub struct RunRequest {
    pub workspace: PathBuf,
    pub prompt: String,
    /// Resume this session (Claude) or thread (Codex); `None` starts a new one.
    pub session: Option<String>,
    pub allow_shell: bool,
    pub mcp: Option<McpEndpoint>,
    /// The system prompt file Claude appends; Codex gets it inside the prompt instead.
    pub system_prompt_file: PathBuf,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StreamEvent {
    /// A new block of reply text begins; it is set apart from earlier text by a blank line.
    TextStart,
    /// More text of the current block.
    TextDelta(String),
    ToolUse {
        summary: String,
    },
    /// The session or thread id, as soon as the CLI reports it.
    Session(String),
    Final {
        text: String,
        session_id: Option<String>,
    },
    Error {
        message: String,
    },
}

pub trait AgentDriver: Send + Sync {
    fn id(&self) -> AgentId;
    /// Argv after the binary; never a shell string.
    fn args(&self, run: &RunRequest) -> Vec<String>;
    /// Extra environment for the child (only Codex's MCP token).
    fn env(&self, _run: &RunRequest) -> Vec<(String, String)> {
        Vec::new()
    }
    /// One JSONL line to events. Unknown or malformed lines give none. Paths in activity lines are
    /// shortened relative to `workspace`.
    fn parse_line(&self, line: &str, workspace: &str) -> Vec<StreamEvent>;
    /// Argv that prints the login state, and how to read its output and exit status.
    fn login_args(&self) -> Vec<String>;
    fn logged_in(&self, success: bool, stdout: &str) -> Option<bool>;
    /// The account named in the login-state output, for Settings (01 §13). Stderr is read too.
    fn account(&self, stdout: &str, stderr: &str) -> Option<String>;
    /// Argv that starts the CLI's own interactive login, run in Terminal.
    fn sign_in_args(&self) -> Vec<String>;
}

pub fn driver(agent: AgentId) -> Box<dyn AgentDriver> {
    match agent {
        AgentId::Claude => Box::new(claude::ClaudeDriver),
        AgentId::Codex => Box::new(codex::CodexDriver),
    }
}

/// Shortens an absolute path under the workspace to a workspace-relative one for activity lines.
pub(crate) fn relative_to(workspace: &str, path: &str) -> String {
    let trimmed = workspace.trim_end_matches('/');
    match path.strip_prefix(trimmed) {
        Some(rest) if rest.starts_with('/') => rest.trim_start_matches('/').to_string(),
        _ => path.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn agent_ids_round_trip() {
        assert_eq!(AgentId::parse("claude").unwrap(), AgentId::Claude);
        assert_eq!(AgentId::parse("codex").unwrap().key(), "codex");
        assert_eq!(AgentId::parse("gpt").unwrap_err().code, "invalid_input");
    }

    #[test]
    fn messages_carry_the_fix_command() {
        assert!(AgentId::Claude.missing_message().contains("npm i -g @anthropic-ai/claude-code"));
        assert!(AgentId::Codex.missing_message().contains("npm i -g @openai/codex"));
        assert!(AgentId::Codex.login_message().contains("codex login"));
        assert!(AgentId::Claude.login_message().contains("`claude`"));
    }

    #[test]
    fn relative_paths_inside_the_workspace() {
        assert_eq!(relative_to("/w/ink", "/w/ink/tabs/a.md"), "tabs/a.md");
        assert_eq!(relative_to("/w/ink/", "/w/ink/tabs/a.md"), "tabs/a.md");
        assert_eq!(relative_to("/w/ink", "/w/inkother/a.md"), "/w/inkother/a.md");
        assert_eq!(relative_to("/w/ink", "tabs/a.md"), "tabs/a.md");
    }
}
