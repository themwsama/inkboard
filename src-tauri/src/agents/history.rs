//! Chat history `.inkboard/chat/<agent>.jsonl` and session ids `.inkboard/sessions.json` (03 §8).
//! Both are files in the inkboard folder, so they are parsed as untrusted input: a bad line is skipped.
use std::collections::BTreeMap;
use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::AgentId;
use crate::error::{AppError, AppResult};
use crate::workspace::atomic;

/// History loads the last 200 messages when an inkboard opens (05 §9).
pub const HISTORY_LIMIT: usize = 200;
const SESSIONS_FILE: &str = ".inkboard/sessions.json";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    User,
    Assistant,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage {
    pub id: String,
    pub role: Role,
    pub text: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub activity: Vec<String>,
    /// `{ tabId, selection: [ids] }` of a user message.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run_id: Option<String>,
    /// Set when the run failed; the text says what to do.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub stopped: bool,
    pub at: String,
}

pub fn chat_file(folder: &Path, agent: AgentId) -> PathBuf {
    folder.join(".inkboard/chat").join(format!("{}.jsonl", agent.key()))
}

/// The last `HISTORY_LIMIT` messages; a missing file is an empty history.
pub fn load(folder: &Path, agent: AgentId) -> AppResult<Vec<ChatMessage>> {
    let path = chat_file(folder, agent);
    let text = match std::fs::read_to_string(&path) {
        Ok(text) => text,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(err) => return Err(AppError::io("read the chat history", &err)),
    };
    let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    let parsed: Vec<ChatMessage> = lines.iter().filter_map(|l| serde_json::from_str(l).ok()).collect();
    if parsed.len() < lines.len() {
        tracing::warn!(skipped = lines.len() - parsed.len(), agent = agent.key(), "skipped unreadable chat lines");
    }
    let skip = parsed.len().saturating_sub(HISTORY_LIMIT);
    Ok(parsed.into_iter().skip(skip).collect())
}

/// Appends messages, one JSON object per line.
pub fn append(folder: &Path, agent: AgentId, messages: &[ChatMessage]) -> AppResult<()> {
    let path = chat_file(folder, agent);
    // Only the chat subfolder: if the inkboard folder is gone or renamed, saving must not recreate it.
    if let Some(dir) = path.parent().filter(|_| folder.is_dir()) {
        std::fs::create_dir_all(dir).map_err(|e| AppError::io("create the chat folder", &e))?;
    }
    let mut lines = String::new();
    for message in messages {
        lines.push_str(&serde_json::to_string(message)?);
        lines.push('\n');
    }
    let mut file =
        OpenOptions::new().create(true).append(true).open(&path).map_err(|e| AppError::io("save the chat", &e))?;
    file.write_all(lines.as_bytes()).map_err(|e| AppError::io("save the chat", &e))
}

/// New chat (01 §10): the conversation file moves aside to `chat/<agent>-<stamp>.jsonl`, kept on
/// disk, and the stored session is dropped, so the next message starts a fresh session. `stamp` is
/// an ISO time; only its digits name the file.
pub fn start_new(folder: &Path, agent: AgentId, stamp: &str) -> AppResult<()> {
    let current = chat_file(folder, agent);
    if current.is_file() {
        let digits: String = stamp.chars().filter(char::is_ascii_digit).take(14).collect();
        let archived = (0..)
            .map(|n| match n {
                0 => format!("{}-{digits}.jsonl", agent.key()),
                n => format!("{}-{digits}-{n}.jsonl", agent.key()),
            })
            .map(|name| current.with_file_name(name))
            .find(|path| !path.exists())
            .expect("an unused archive name");
        std::fs::rename(&current, &archived).map_err(|e| AppError::io("start a new chat", &e))?;
    }
    let mut sessions = read_sessions(folder);
    if sessions.remove(agent.key()).is_some() {
        atomic::write_json(&folder.join(SESSIONS_FILE), &sessions)?;
    }
    Ok(())
}

fn read_sessions(folder: &Path) -> BTreeMap<String, String> {
    std::fs::read(folder.join(SESSIONS_FILE))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<BTreeMap<String, Value>>(&bytes).ok())
        .map(|map| map.into_iter().filter_map(|(k, v)| v.as_str().map(|s| (k, s.to_string()))).collect())
        .unwrap_or_default()
}

/// The stored session (Claude) or thread (Codex) id of an agent in this inkboard.
pub fn session(folder: &Path, agent: AgentId) -> Option<String> {
    read_sessions(folder).remove(agent.key()).filter(|id| is_session_id(id))
}

pub fn save_session(folder: &Path, agent: AgentId, id: &str) -> AppResult<()> {
    if !is_session_id(id) {
        return Err(AppError::invalid("The agent reported an unusable session id"));
    }
    let mut sessions = read_sessions(folder);
    sessions.insert(agent.key().to_string(), id.to_string());
    atomic::write_json(&folder.join(SESSIONS_FILE), &sessions).map(|_| ())
}

/// Session ids go back into an argv, so only plain ids are accepted (UUIDs and similar), and never
/// one that starts like an option.
fn is_session_id(id: &str) -> bool {
    id.len() <= 128
        && id.starts_with(|c: char| c.is_ascii_alphanumeric())
        && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

#[cfg(test)]
mod tests {
    use super::*;

    fn message(i: usize, role: Role) -> ChatMessage {
        ChatMessage {
            id: format!("m_{i}"),
            role,
            text: format!("text {i}"),
            activity: vec![],
            context: None,
            run_id: None,
            error: None,
            stopped: false,
            at: "2026-10-22T10:00:00Z".into(),
        }
    }

    #[test]
    fn append_does_not_recreate_a_missing_inkboard_folder() {
        let root = tempfile::tempdir().unwrap();
        let gone = root.path().join("OldName");
        let err = append(&gone, AgentId::Claude, &[message(1, Role::User)]).unwrap_err();
        assert_eq!(err.code, "io");
        assert!(!gone.exists(), "a renamed inkboard's old folder came back");
        // An existing inkboard folder still gets its chat subfolder.
        std::fs::create_dir(&gone).unwrap();
        append(&gone, AgentId::Claude, &[message(1, Role::User)]).unwrap();
        assert_eq!(load(&gone, AgentId::Claude).unwrap().len(), 1);
    }

    #[test]
    fn append_then_load_round_trips() {
        let dir = tempfile::tempdir().unwrap();
        assert!(load(dir.path(), AgentId::Claude).unwrap().is_empty());
        let user = message(1, Role::User);
        let reply =
            ChatMessage { activity: vec!["read tabs/a.md".into()], stopped: true, ..message(2, Role::Assistant) };
        append(dir.path(), AgentId::Claude, &[user.clone(), reply.clone()]).unwrap();
        assert_eq!(load(dir.path(), AgentId::Claude).unwrap(), [user, reply]);
        assert!(load(dir.path(), AgentId::Codex).unwrap().is_empty(), "each agent has its own file");
    }

    #[test]
    fn the_line_format_matches_the_data_model() {
        let dir = tempfile::tempdir().unwrap();
        append(dir.path(), AgentId::Codex, &[message(1, Role::User)]).unwrap();
        let line = std::fs::read_to_string(chat_file(dir.path(), AgentId::Codex)).unwrap();
        assert_eq!(line, "{\"id\":\"m_1\",\"role\":\"user\",\"text\":\"text 1\",\"at\":\"2026-10-22T10:00:00Z\"}\n");
    }

    #[test]
    fn load_keeps_the_last_200_and_skips_bad_lines() {
        let dir = tempfile::tempdir().unwrap();
        let messages: Vec<_> = (0..250).map(|i| message(i, Role::User)).collect();
        append(dir.path(), AgentId::Claude, &messages).unwrap();
        let mut file = OpenOptions::new().append(true).open(chat_file(dir.path(), AgentId::Claude)).unwrap();
        file.write_all(b"{broken\n\n[1,2]\n").unwrap();
        let loaded = load(dir.path(), AgentId::Claude).unwrap();
        assert_eq!(loaded.len(), HISTORY_LIMIT);
        assert_eq!(loaded[0].id, "m_50");
        assert_eq!(loaded.last().unwrap().id, "m_249");
    }

    #[test]
    fn sessions_are_stored_per_agent_and_validated() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(session(dir.path(), AgentId::Claude), None);
        save_session(dir.path(), AgentId::Claude, "00000000-0000-4000-8000-000000000001").unwrap();
        save_session(dir.path(), AgentId::Codex, "thread_2").unwrap();
        assert_eq!(session(dir.path(), AgentId::Claude).as_deref(), Some("00000000-0000-4000-8000-000000000001"));
        assert_eq!(session(dir.path(), AgentId::Codex).as_deref(), Some("thread_2"));
        assert!(save_session(dir.path(), AgentId::Codex, "--help me").is_err());
    }

    #[test]
    fn a_new_chat_archives_the_history_and_forgets_only_that_session() {
        let dir = tempfile::tempdir().unwrap();
        start_new(dir.path(), AgentId::Claude, "2026-10-29T04:03:44Z").unwrap();
        append(dir.path(), AgentId::Claude, &[message(1, Role::User)]).unwrap();
        append(dir.path(), AgentId::Codex, &[message(2, Role::User)]).unwrap();
        save_session(dir.path(), AgentId::Claude, "s-claude").unwrap();
        save_session(dir.path(), AgentId::Codex, "s-codex").unwrap();

        start_new(dir.path(), AgentId::Claude, "2026-10-29T04:03:44.120Z").unwrap();
        assert!(load(dir.path(), AgentId::Claude).unwrap().is_empty());
        assert_eq!(session(dir.path(), AgentId::Claude), None);
        assert_eq!(load(dir.path(), AgentId::Codex).unwrap().len(), 1, "the other agent keeps its chat");
        assert_eq!(session(dir.path(), AgentId::Codex).as_deref(), Some("s-codex"));
        let chat = dir.path().join(".inkboard/chat");
        let kept = std::fs::read_to_string(chat.join("claude-20261029040344.jsonl")).unwrap();
        assert!(kept.contains("\"m_1\""));

        append(dir.path(), AgentId::Claude, &[message(3, Role::User)]).unwrap();
        start_new(dir.path(), AgentId::Claude, "2026-10-29T04:03:44Z").unwrap();
        assert!(chat.join("claude-20261029040344-1.jsonl").is_file(), "a second archive in the same second");
    }

    #[test]
    fn an_edited_sessions_file_cannot_inject_an_option() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join(".inkboard")).unwrap();
        std::fs::write(dir.path().join(SESSIONS_FILE), r#"{"claude":"--dangerously","codex":5}"#).unwrap();
        assert_eq!(session(dir.path(), AgentId::Claude), None);
        assert_eq!(session(dir.path(), AgentId::Codex), None);
        std::fs::write(dir.path().join(SESSIONS_FILE), "not json").unwrap();
        assert_eq!(session(dir.path(), AgentId::Claude), None);
    }
}
