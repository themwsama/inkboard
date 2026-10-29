//! The Codex driver (05 §3): `codex exec --json`, and `codex exec resume` for follow-ups (spike A2).
use serde_json::Value;

use super::{relative_to, AgentDriver, AgentId, RunRequest, StreamEvent};

/// The child-only environment variable that carries the MCP bearer token (05 §3).
pub const TOKEN_ENV: &str = "INKBOARD_MCP_TOKEN";
const MAX_COMMAND_CHARS: usize = 60;

pub struct CodexDriver;

/// `-c` settings every run repeats, because `-c` applies only to the invocation it is given to.
fn config_overrides(run: &RunRequest) -> Vec<String> {
    let mut settings = Vec::new();
    if let Some(mcp) = &run.mcp {
        settings.push(format!(r#"mcp_servers.inkboard.url="http://127.0.0.1:{}/mcp""#, mcp.port));
        settings.push(format!(r#"mcp_servers.inkboard.bearer_token_env_var="{TOKEN_ENV}""#));
        // Without it `codex exec` rejects every MCP call (A2).
        settings.push(r#"mcp_servers.inkboard.default_tools_approval_mode="approve""#.into());
    }
    if !run.allow_shell {
        settings.push("sandbox_workspace_write.network_access=false".into());
    }
    settings.into_iter().flat_map(|s| ["-c".to_string(), s]).collect()
}

impl AgentDriver for CodexDriver {
    fn id(&self) -> AgentId {
        AgentId::Codex
    }

    fn args(&self, run: &RunRequest) -> Vec<String> {
        let common = ["--json", "--skip-git-repo-check", "--ignore-user-config"].map(String::from);
        let mut args: Vec<String> = vec!["exec".into()];
        match &run.session {
            // `exec resume` takes neither --cd nor --sandbox: the spawn sets the directory (A2).
            Some(thread) => {
                args.extend(["resume".into(), thread.clone()]);
                args.extend(common);
                args.extend(["-c".into(), r#"sandbox_mode="workspace-write""#.into()]);
            }
            None => {
                args.push(common[0].clone());
                args.extend(["--cd".into(), run.workspace.to_string_lossy().into_owned()]);
                args.extend(common[1..].iter().cloned());
                args.extend(["--sandbox".into(), "workspace-write".into()]);
            }
        }
        args.extend(config_overrides(run));
        args.push(run.prompt.clone());
        args
    }

    fn env(&self, run: &RunRequest) -> Vec<(String, String)> {
        run.mcp.iter().map(|mcp| (TOKEN_ENV.to_string(), mcp.token.clone())).collect()
    }

    fn parse_line(&self, line: &str, workspace: &str) -> Vec<StreamEvent> {
        let Ok(value) = serde_json::from_str::<Value>(line) else {
            return Vec::new();
        };
        match value["type"].as_str() {
            Some("thread.started") => {
                value["thread_id"].as_str().map(|id| StreamEvent::Session(id.to_string())).into_iter().collect()
            }
            Some("item.completed") => item_events(&value["item"], workspace),
            Some("turn.completed") => vec![StreamEvent::Final { text: String::new(), session_id: None }],
            Some("turn.failed") => vec![error(&value["error"]["message"])],
            Some("error") => vec![error(&value["message"])],
            _ => Vec::new(),
        }
    }

    fn login_args(&self) -> Vec<String> {
        vec!["login".into(), "status".into()]
    }

    /// `codex login status` exits 0 when logged in.
    fn logged_in(&self, success: bool, _stdout: &str) -> Option<bool> {
        Some(success)
    }

    /// `Logged in using ChatGPT` names the login method; Codex reports no email.
    fn account(&self, stdout: &str, stderr: &str) -> Option<String> {
        stdout
            .lines()
            .chain(stderr.lines())
            .find_map(|line| line.trim().strip_prefix("Logged in using "))
            .map(|method| method.trim().to_string())
            .filter(|method| !method.is_empty())
    }

    fn sign_in_args(&self) -> Vec<String> {
        vec!["login".into()]
    }
}

fn error(message: &Value) -> StreamEvent {
    StreamEvent::Error { message: message.as_str().unwrap_or("Codex reported an error").to_string() }
}

fn item_events(item: &Value, workspace: &str) -> Vec<StreamEvent> {
    let tool = |summary: String| vec![StreamEvent::ToolUse { summary }];
    match item["type"].as_str() {
        Some("agent_message") => match item["text"].as_str() {
            Some(text) => vec![StreamEvent::TextStart, StreamEvent::TextDelta(text.to_string())],
            None => Vec::new(),
        },
        Some("mcp_tool_call") => {
            let name = item["tool"].as_str().unwrap_or("tool");
            if item["status"] == "failed" {
                tool(format!("{name} failed"))
            } else {
                tool(name.to_string())
            }
        }
        Some("command_execution") => tool(format!("ran {}", short(item["command"].as_str().unwrap_or_default()))),
        Some("file_change") => item["changes"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|c| c["path"].as_str())
            .map(|p| StreamEvent::ToolUse { summary: format!("edit {}", relative_to(workspace, p)) })
            .collect(),
        _ => Vec::new(),
    }
}

fn short(text: &str) -> String {
    if text.chars().count() <= MAX_COMMAND_CHARS {
        return text.to_string();
    }
    format!("{}…", text.chars().take(MAX_COMMAND_CHARS).collect::<String>())
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;
    use crate::agents::McpEndpoint;

    const FIXTURE: &str = include_str!("../../tests/fixtures/codex-stream.jsonl");
    const THREAD: &str = "00000000-0000-4000-8000-000000000001";

    fn request(session: Option<&str>, allow_shell: bool, mcp: bool) -> RunRequest {
        RunRequest {
            workspace: PathBuf::from("/Users/me/Notes/Physics"),
            prompt: "[context]\n[/context]\nhi".into(),
            session: session.map(str::to_string),
            allow_shell,
            mcp: mcp.then(|| McpEndpoint {
                port: 4711,
                token: "secret".into(),
                claude_config: PathBuf::from("/run/mcp-claude.json"),
            }),
            system_prompt_file: PathBuf::from("/run/system-claude.md"),
        }
    }

    const MCP: [&str; 6] = [
        "-c",
        r#"mcp_servers.inkboard.url="http://127.0.0.1:4711/mcp""#,
        "-c",
        r#"mcp_servers.inkboard.bearer_token_env_var="INKBOARD_MCP_TOKEN""#,
        "-c",
        r#"mcp_servers.inkboard.default_tools_approval_mode="approve""#,
    ];

    #[test]
    fn first_run_argv_matches_a2() {
        let args = CodexDriver.args(&request(None, true, true));
        let mut expected = vec![
            "exec",
            "--json",
            "--cd",
            "/Users/me/Notes/Physics",
            "--skip-git-repo-check",
            "--ignore-user-config",
            "--sandbox",
            "workspace-write",
        ];
        expected.extend(MCP);
        expected.push("[context]\n[/context]\nhi");
        assert_eq!(args, expected);
    }

    #[test]
    fn resumed_run_repeats_every_setting_without_cd_or_sandbox_flags() {
        let args = CodexDriver.args(&request(Some(THREAD), false, true));
        let mut expected = vec![
            "exec",
            "resume",
            THREAD,
            "--json",
            "--skip-git-repo-check",
            "--ignore-user-config",
            "-c",
            r#"sandbox_mode="workspace-write""#,
        ];
        expected.extend(MCP);
        expected.extend(["-c", "sandbox_workspace_write.network_access=false", "[context]\n[/context]\nhi"]);
        assert_eq!(args, expected);
    }

    #[test]
    fn shell_off_turns_network_access_off() {
        let off = CodexDriver.args(&request(None, false, false));
        assert!(off.contains(&"sandbox_workspace_write.network_access=false".to_string()));
        let on = CodexDriver.args(&request(None, true, false));
        assert!(!on.iter().any(|a| a.contains("network_access")));
    }

    #[test]
    fn without_canvas_tools_no_mcp_settings_or_token() {
        let run = request(None, true, false);
        assert!(!CodexDriver.args(&run).iter().any(|a| a.contains("mcp_servers")));
        assert!(CodexDriver.env(&run).is_empty());
    }

    #[test]
    fn the_token_goes_only_to_the_child_environment() {
        let run = request(None, true, true);
        assert!(!CodexDriver.args(&run).iter().any(|a| a.contains("secret")));
        assert_eq!(CodexDriver.env(&run), [(TOKEN_ENV.to_string(), "secret".to_string())]);
    }

    #[test]
    fn fixture_parses_both_runs() {
        let events: Vec<_> = FIXTURE.lines().flat_map(|l| CodexDriver.parse_line(l, "/w")).collect();
        let sessions = events.iter().filter(|e| **e == StreamEvent::Session(THREAD.into())).count();
        assert_eq!(sessions, 2, "the resumed run reports the same thread again");
        let tools: Vec<_> = events
            .iter()
            .filter_map(|e| match e {
                StreamEvent::ToolUse { summary } => Some(summary.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(tools, ["list_tabs", "add_text", "list_tabs"], "item.started is not repeated");
        let finals = events.iter().filter(|e| matches!(e, StreamEvent::Final { .. })).count();
        assert_eq!(finals, 2);
        assert!(events.contains(&StreamEvent::TextDelta("done".into())));
        assert!(events.contains(&StreamEvent::TextDelta("Lecture 1".into())));
    }

    #[test]
    fn failures_and_other_items() {
        let parse = |l: &str| CodexDriver.parse_line(l, "/w");
        assert_eq!(
            parse(r#"{"type":"turn.failed","error":{"message":"stream disconnected"}}"#),
            [StreamEvent::Error { message: "stream disconnected".into() }]
        );
        assert_eq!(
            parse(r#"{"type":"item.completed","item":{"type":"mcp_tool_call","tool":"add_text","status":"failed"}}"#),
            [StreamEvent::ToolUse { summary: "add_text failed".into() }]
        );
        assert_eq!(
            parse(r#"{"type":"item.completed","item":{"type":"file_change","changes":[{"path":"/w/notes.md"}]}}"#),
            [StreamEvent::ToolUse { summary: "edit notes.md".into() }]
        );
        assert!(parse(r#"{"type":"item.completed","item":{"type":"reasoning","text":"…"}}"#).is_empty());
        assert!(parse("{").is_empty());
    }

    #[test]
    fn login_state_is_the_exit_status() {
        assert_eq!(CodexDriver.logged_in(true, ""), Some(true));
        assert_eq!(CodexDriver.logged_in(false, "Not logged in"), Some(false));
    }

    #[test]
    fn the_account_is_the_login_method_from_either_stream() {
        assert_eq!(CodexDriver.account("", "Logged in using ChatGPT\n").as_deref(), Some("ChatGPT"));
        assert_eq!(CodexDriver.account("Logged in using an API key", "").as_deref(), Some("an API key"));
        assert_eq!(CodexDriver.account("", "Not logged in"), None);
    }
}
