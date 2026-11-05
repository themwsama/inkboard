//! The Claude Code driver (05 §2): `claude -p` with `stream-json` output, checked in spike A1.
use serde_json::Value;

use super::{edit_guard, relative_to, AgentDriver, AgentId, RunRequest, StreamEvent};

/// Tools Claude may use without asking; the inkboard MCP tools and Bash are added when allowed.
const BASE_TOOLS: [&str; 5] = ["Read", "Glob", "Grep", "Edit", "Write"];
const MCP_TOOLS: &str = "mcp__inkboard__*";
const MCP_PREFIX: &str = "mcp__inkboard__";
/// Claude loads deferred MCP tool schemas with it; it is plumbing, not activity (A1).
const TOOL_SEARCH: &str = "ToolSearch";
const MAX_COMMAND_CHARS: usize = 60;

pub struct ClaudeDriver;

/// `acceptEdits` refuses every edit under a folder whose name ends in a dot, such as the home
/// folder `/Users/name./`, so runs bypass Claude's prompts instead. The app binary's edit guard
/// then keeps file changes inside the inkboard, and `--tools` keeps the built-in tools to the ones
/// `acceptEdits` allowed. Without its own path the app cannot run the guard, so it stays on `acceptEdits`.
fn permission_args(workspace: &std::path::Path, allow_shell: bool) -> Vec<String> {
    let Ok(binary) = std::env::current_exe() else {
        return vec!["--permission-mode".into(), "acceptEdits".into()];
    };
    let mut args: Vec<String> = vec!["--permission-mode".into(), "bypassPermissions".into(), "--tools".into()];
    args.extend(BASE_TOOLS.iter().chain([&TOOL_SEARCH]).map(|t| t.to_string()));
    if allow_shell {
        args.push("Bash".into());
    }
    args.extend(["--settings".into(), edit_guard::settings(&binary, workspace)]);
    args
}

impl AgentDriver for ClaudeDriver {
    fn id(&self) -> AgentId {
        AgentId::Claude
    }

    fn args(&self, run: &RunRequest) -> Vec<String> {
        let mut args: Vec<String> =
            ["-p", &run.prompt, "--output-format", "stream-json", "--verbose"].iter().map(|s| s.to_string()).collect();
        args.push("--include-partial-messages".into());
        if let Some(session) = &run.session {
            args.extend(["--resume".into(), session.clone()]);
        }
        if let Some(mcp) = &run.mcp {
            args.extend([
                "--mcp-config".into(),
                mcp.claude_config.to_string_lossy().into_owned(),
                "--strict-mcp-config".into(),
            ]);
        }
        args.extend(permission_args(&run.workspace, run.allow_shell));
        // No settings file is read: the user's own hooks stay out of agent runs (A1), and the inkboard
        // folder may come from anywhere, so a `.claude/settings.json` in it must not add hooks, env or
        // permissions. The app's own `--settings` (the edit guard) still applies.
        args.extend(["--setting-sources".into(), String::new()]);
        args.push("--allowedTools".into());
        args.extend(BASE_TOOLS.iter().map(|t| t.to_string()));
        if run.mcp.is_some() {
            args.push(MCP_TOOLS.into());
        }
        if run.allow_shell {
            args.push("Bash".into());
        } else {
            // A deny wins over any allow rule.
            args.extend(["--disallowedTools".into(), "Bash".into()]);
        }
        args.extend(["--append-system-prompt-file".into(), run.system_prompt_file.to_string_lossy().into_owned()]);
        args
    }

    fn parse_line(&self, line: &str, workspace: &str) -> Vec<StreamEvent> {
        let Ok(value) = serde_json::from_str::<Value>(line) else {
            return Vec::new();
        };
        // Lines from a subagent belong to its own conversation, not the reply.
        if !value["parent_tool_use_id"].is_null() {
            return Vec::new();
        }
        match value["type"].as_str() {
            Some("system") if value["subtype"] == "init" => session(&value).into_iter().collect(),
            Some("stream_event") => text_event(&value["event"]).into_iter().collect(),
            Some("assistant") => tool_uses(&value["message"]["content"], workspace),
            Some("result") => result_events(&value),
            _ => Vec::new(),
        }
    }

    fn login_args(&self) -> Vec<String> {
        vec!["auth".into(), "status".into(), "--json".into()]
    }

    /// `claude auth status --json` prints `{ "loggedIn": bool, … }`; only that field is read.
    fn logged_in(&self, _success: bool, stdout: &str) -> Option<bool> {
        serde_json::from_str::<Value>(stdout).ok()?.get("loggedIn")?.as_bool()
    }

    /// The email and plan, e.g. `a@b.c · Pro`, when logged in.
    fn account(&self, stdout: &str, _stderr: &str) -> Option<String> {
        let value = serde_json::from_str::<Value>(stdout).ok()?;
        if value["loggedIn"] != true {
            return None;
        }
        let email = value["email"].as_str().filter(|e| !e.is_empty())?;
        Some(match value["subscriptionType"].as_str().filter(|p| !p.is_empty()) {
            Some(plan) => format!("{email} · {}", capitalized(plan)),
            None => email.to_string(),
        })
    }

    fn sign_in_args(&self) -> Vec<String> {
        vec!["auth".into(), "login".into()]
    }
}

fn capitalized(word: &str) -> String {
    let mut chars = word.chars();
    chars.next().map(|first| first.to_uppercase().chain(chars).collect()).unwrap_or_default()
}

fn session(value: &Value) -> Option<StreamEvent> {
    value["session_id"].as_str().map(|id| StreamEvent::Session(id.to_string()))
}

fn text_event(event: &Value) -> Option<StreamEvent> {
    match event["type"].as_str()? {
        "content_block_start" if event["content_block"]["type"] == "text" => Some(StreamEvent::TextStart),
        "content_block_delta" if event["delta"]["type"] == "text_delta" => {
            event["delta"]["text"].as_str().map(|t| StreamEvent::TextDelta(t.to_string()))
        }
        _ => None,
    }
}

fn tool_uses(content: &Value, workspace: &str) -> Vec<StreamEvent> {
    let Some(blocks) = content.as_array() else {
        return Vec::new();
    };
    blocks
        .iter()
        .filter(|b| b["type"] == "tool_use")
        .filter_map(|b| tool_summary(b["name"].as_str()?, &b["input"], workspace))
        .map(|summary| StreamEvent::ToolUse { summary })
        .collect()
}

/// The activity line for one tool call, e.g. `read tabs/lecture-1.md`.
fn tool_summary(name: &str, input: &Value, workspace: &str) -> Option<String> {
    let field = |key: &str| input[key].as_str().unwrap_or_default();
    let path = |key: &str| relative_to(workspace, field(key));
    let summary = match name {
        TOOL_SEARCH => return None,
        "Read" => format!("read {}", path("file_path")),
        "Edit" | "MultiEdit" => format!("edit {}", path("file_path")),
        "Write" => format!("write {}", path("file_path")),
        "Glob" => format!("list {}", field("pattern")),
        "Grep" => format!("search {}", field("pattern")),
        "Bash" => format!("ran {}", truncate(field("command"), MAX_COMMAND_CHARS)),
        other => other.strip_prefix(MCP_PREFIX).unwrap_or(other).to_string(),
    };
    Some(summary)
}

fn truncate(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_string();
    }
    format!("{}…", text.chars().take(max).collect::<String>())
}

fn result_events(value: &Value) -> Vec<StreamEvent> {
    let text = value["result"].as_str().unwrap_or_default().to_string();
    let session_id = value["session_id"].as_str().map(str::to_string);
    let denied =
        value["permission_denials"].as_array().into_iter().flatten().filter_map(|d| d["tool_name"].as_str()).map(
            |name| StreamEvent::ToolUse { summary: format!("not allowed: {}", name.trim_start_matches(MCP_PREFIX)) },
        );
    let end = if value["is_error"].as_bool().unwrap_or(false) {
        let message = if text.is_empty() { value["subtype"].as_str().unwrap_or("error").to_string() } else { text };
        StreamEvent::Error { message }
    } else {
        StreamEvent::Final { text, session_id: session_id.clone() }
    };
    let mut events: Vec<StreamEvent> = denied.collect();
    if let Some(id) = session_id {
        events.push(StreamEvent::Session(id));
    }
    events.push(end);
    events
}

#[cfg(test)]
mod tests {
    use std::path::{Path, PathBuf};

    use super::*;
    use crate::agents::McpEndpoint;

    const FIXTURE: &str = include_str!("../../tests/fixtures/claude-stream.jsonl");
    const SESSION: &str = "00000000-0000-4000-8000-000000000001";

    fn request(session: Option<&str>, allow_shell: bool, mcp: bool) -> RunRequest {
        RunRequest {
            workspace: PathBuf::from("/Users/me/Notes/Physics"),
            prompt: "[context]\nactive_tab: Lecture 1\n[/context]\nhi".into(),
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

    fn parse_all(text: &str) -> Vec<StreamEvent> {
        text.lines().flat_map(|l| ClaudeDriver.parse_line(l, "/Users/USER/workspace")).collect()
    }

    #[test]
    fn first_run_argv_matches_a1() {
        let args = ClaudeDriver.args(&request(None, false, true));
        let guard = edit_guard::settings(&std::env::current_exe().unwrap(), Path::new("/Users/me/Notes/Physics"));
        let expected = [
            "-p",
            "[context]\nactive_tab: Lecture 1\n[/context]\nhi",
            "--output-format",
            "stream-json",
            "--verbose",
            "--include-partial-messages",
            "--mcp-config",
            "/run/mcp-claude.json",
            "--strict-mcp-config",
            "--permission-mode",
            "bypassPermissions",
            "--tools",
            "Read",
            "Glob",
            "Grep",
            "Edit",
            "Write",
            "ToolSearch",
            "--settings",
            &guard,
            "--setting-sources",
            "",
            "--allowedTools",
            "Read",
            "Glob",
            "Grep",
            "Edit",
            "Write",
            "mcp__inkboard__*",
            "--disallowedTools",
            "Bash",
            "--append-system-prompt-file",
            "/run/system-claude.md",
        ];
        assert_eq!(args, expected);
    }

    #[test]
    fn resumed_run_passes_the_session() {
        let args = ClaudeDriver.args(&request(Some("abc"), false, true));
        let at = args.iter().position(|a| a == "--resume").unwrap();
        assert_eq!(args[at + 1], "abc");
        assert!(!ClaudeDriver.args(&request(None, false, true)).contains(&"--resume".to_string()));
    }

    #[test]
    fn bash_only_when_the_shell_is_allowed() {
        let allowed = ClaudeDriver.args(&request(None, true, true));
        assert!(allowed.contains(&"Bash".to_string()));
        assert!(!allowed.contains(&"--disallowedTools".to_string()));
        let denied = ClaudeDriver.args(&request(None, false, true));
        let at = denied.iter().position(|a| a == "--disallowedTools").unwrap();
        assert_eq!(denied[at + 1], "Bash");
        assert_eq!(denied.iter().filter(|a| *a == "Bash").count(), 1);
        // Bash is a built-in only when allowed: the `--tools` list stops at the guard's `--settings`.
        let tools = |args: &[String]| {
            let at = args.iter().position(|a| a == "--tools").unwrap();
            args[at + 1..].iter().take_while(|a| *a != "--settings").cloned().collect::<Vec<_>>()
        };
        assert!(tools(&allowed).contains(&"Bash".to_string()));
        assert!(!tools(&denied).contains(&"Bash".to_string()));
    }

    #[test]
    fn without_canvas_tools_the_mcp_flags_are_omitted() {
        let args = ClaudeDriver.args(&request(None, false, false));
        for flag in ["--mcp-config", "--strict-mcp-config", "mcp__inkboard__*"] {
            assert!(!args.contains(&flag.to_string()), "{flag}");
        }
        assert!(args.contains(&"--allowedTools".to_string()));
    }

    #[test]
    fn the_token_never_reaches_the_argv_or_env() {
        let run = request(None, false, true);
        assert!(!ClaudeDriver.args(&run).iter().any(|a| a.contains("secret")));
        assert!(ClaudeDriver.env(&run).is_empty());
    }

    #[test]
    fn fixture_parses_to_session_tools_text_and_final() {
        let events = parse_all(FIXTURE);
        assert_eq!(events.first(), Some(&StreamEvent::Session(SESSION.into())));
        let tools: Vec<_> = events
            .iter()
            .filter_map(|e| match e {
                StreamEvent::ToolUse { summary } => Some(summary.as_str()),
                _ => None,
            })
            .collect();
        // ToolSearch is hidden; the two inkboard tools show.
        assert_eq!(tools, ["list_tabs", "add_text"]);
        let text: String = events
            .iter()
            .filter_map(|e| match e {
                StreamEvent::TextDelta(t) => Some(t.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(text, "done");
        assert!(events.contains(&StreamEvent::TextStart));
        assert_eq!(events.last(), Some(&StreamEvent::Final { text: "done".into(), session_id: Some(SESSION.into()) }));
    }

    #[test]
    fn unknown_and_malformed_lines_are_ignored() {
        assert!(parse_all(r#"{"type":"rate_limit_event","rate_limit_info":{}}"#).is_empty());
        assert!(parse_all(r#"{"type":"system","subtype":"status"}"#).is_empty());
        assert!(parse_all("not json").is_empty());
        assert!(parse_all(r#"{"type":"brand_new"}"#).is_empty());
    }

    #[test]
    fn subagent_lines_are_skipped() {
        let line = r#"{"type":"stream_event","parent_tool_use_id":"toolu_1","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"x"}}}"#;
        assert!(parse_all(line).is_empty());
    }

    #[test]
    fn file_tools_show_workspace_paths() {
        let line = r#"{"type":"assistant","parent_tool_use_id":null,"message":{"content":[
            {"type":"tool_use","name":"Read","input":{"file_path":"/Users/USER/workspace/tabs/lecture-1.md"}},
            {"type":"tool_use","name":"Bash","input":{"command":"ls"}},
            {"type":"text","text":"ignored, deltas carry it"}]}}"#;
        let events = parse_all(&line.replace('\n', ""));
        assert_eq!(
            events,
            [
                StreamEvent::ToolUse { summary: "read tabs/lecture-1.md".into() },
                StreamEvent::ToolUse { summary: "ran ls".into() }
            ]
        );
    }

    #[test]
    fn an_error_result_and_denials_map_to_events() {
        let line = r#"{"type":"result","is_error":true,"result":"Invalid API key · Please run /login","session_id":"s1","permission_denials":[{"tool_name":"Bash"}]}"#;
        assert_eq!(
            parse_all(line),
            [
                StreamEvent::ToolUse { summary: "not allowed: Bash".into() },
                StreamEvent::Session("s1".into()),
                StreamEvent::Error { message: "Invalid API key · Please run /login".into() },
            ]
        );
    }

    #[test]
    fn login_state_comes_from_auth_status_json() {
        assert_eq!(ClaudeDriver.logged_in(true, r#"{"loggedIn":true,"email":"x"}"#), Some(true));
        assert_eq!(ClaudeDriver.logged_in(false, r#"{"loggedIn":false}"#), Some(false));
        assert_eq!(ClaudeDriver.logged_in(false, "garbage"), None);
    }

    #[test]
    fn the_account_is_the_email_and_plan() {
        let status = r#"{"loggedIn":true,"email":"a@b.c","subscriptionType":"pro"}"#;
        assert_eq!(ClaudeDriver.account(status, "").as_deref(), Some("a@b.c · Pro"));
        assert_eq!(ClaudeDriver.account(r#"{"loggedIn":true,"email":"a@b.c"}"#, "").as_deref(), Some("a@b.c"));
        assert_eq!(ClaudeDriver.account(r#"{"loggedIn":false,"email":"a@b.c"}"#, ""), None);
        assert_eq!(ClaudeDriver.account(r#"{"loggedIn":true,"authMethod":"apiKey"}"#, ""), None);
    }
}
