//! `workspace.json` (03 §4): tab list, board settings. `tabs` is never empty.
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};
use crate::workspace::atomic;

pub const MANIFEST_FILE: &str = "workspace.json";
pub const MANIFEST_VERSION: u32 = 1;
pub const BACKGROUNDS: [&str; 5] = ["bg-1", "bg-2", "bg-3", "bg-4", "bg-5"];
pub const PATTERNS: [&str; 3] = ["dots", "grid", "plain"];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TabMeta {
    pub id: String,
    pub title: String,
    pub file: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardSettings {
    pub background: String,
    pub pattern: String,
}

impl Default for BoardSettings {
    fn default() -> Self {
        Self { background: BACKGROUNDS[0].into(), pattern: PATTERNS[0].into() }
    }
}

impl BoardSettings {
    pub fn validate(&self) -> AppResult<()> {
        if !BACKGROUNDS.contains(&self.background.as_str()) {
            return Err(AppError::invalid("Unknown background preset"));
        }
        if !PATTERNS.contains(&self.pattern.as_str()) {
            return Err(AppError::invalid("Unknown board pattern"));
        }
        Ok(())
    }

    fn normalized(self) -> Self {
        if self.validate().is_ok() {
            self
        } else {
            tracing::warn!(?self, "invalid board settings in workspace.json; using defaults");
            Self::default()
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceManifest {
    pub version: u32,
    pub id: String,
    pub name: String,
    pub created_at: String,
    pub tabs: Vec<TabMeta>,
    pub last_tab_id: Option<String>,
    #[serde(default)]
    pub board: BoardSettings,
    #[serde(default = "default_agent")]
    pub agent: String,
}

fn default_agent() -> String {
    "claude".into()
}

impl WorkspaceManifest {
    /// A manifest with no tabs yet; it must get one before it is written.
    pub fn empty(id: String, name: String, created_at: String) -> Self {
        Self {
            version: MANIFEST_VERSION,
            id,
            name,
            created_at,
            tabs: Vec::new(),
            last_tab_id: None,
            board: BoardSettings::default(),
            agent: default_agent(),
        }
    }

    #[cfg(test)]
    pub fn new(id: String, name: String, created_at: String, first_tab: TabMeta) -> Self {
        Self { last_tab_id: Some(first_tab.id.clone()), tabs: vec![first_tab], ..Self::empty(id, name, created_at) }
    }

    pub fn tab(&self, tab_id: &str) -> AppResult<&TabMeta> {
        self.tabs.iter().find(|t| t.id == tab_id).ok_or_else(|| AppError::not_found("That tab no longer exists"))
    }

    /// Repairs fields a hand edit could break: board settings and a dangling `lastTabId`.
    fn normalized(self) -> Self {
        let last_ok = self.last_tab_id.as_ref().is_some_and(|id| self.tabs.iter().any(|t| &t.id == id));
        let last_tab_id = if last_ok { self.last_tab_id } else { self.tabs.first().map(|t| t.id.clone()) };
        Self { board: self.board.normalized(), last_tab_id, ..self }
    }
}

pub fn read(folder: &Path) -> AppResult<WorkspaceManifest> {
    let path = folder.join(MANIFEST_FILE);
    let text = std::fs::read_to_string(&path).map_err(|e| AppError::io("read workspace.json", &e))?;
    let manifest: WorkspaceManifest = serde_json::from_str(&text)?;
    if manifest.tabs.iter().any(|t| !is_tab_file_path(&t.file)) {
        return Err(AppError::corrupt("workspace.json lists a tab file outside tabs/"));
    }
    Ok(manifest.normalized())
}

pub fn write(folder: &Path, manifest: &WorkspaceManifest) -> AppResult<String> {
    if manifest.tabs.is_empty() {
        return Err(AppError::invalid("An inkboard needs at least one tab"));
    }
    atomic::write_json(&folder.join(MANIFEST_FILE), manifest)
}

/// Tab files are `tabs/<slug>.board.json`, one level deep.
pub fn is_tab_file_path(file: &str) -> bool {
    file.strip_prefix("tabs/")
        .and_then(|rest| rest.strip_suffix(".board.json"))
        .is_some_and(|slug| !slug.is_empty() && slug.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
}

pub fn slug_of(file: &str) -> &str {
    file.trim_start_matches("tabs/").trim_end_matches(".board.json")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tab(id: &str) -> TabMeta {
        TabMeta { id: id.into(), title: "Tab 1".into(), file: "tabs/tab-1.board.json".into() }
    }

    #[test]
    fn round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let m = WorkspaceManifest::new("w1".into(), "Physics".into(), "2026-10-21T09:00:00Z".into(), tab("t_1"));
        write(dir.path(), &m).unwrap();
        assert_eq!(read(dir.path()).unwrap(), m);
    }

    #[test]
    fn empty_tab_list_is_never_written() {
        let dir = tempfile::tempdir().unwrap();
        let mut m = WorkspaceManifest::new("w1".into(), "P".into(), "now".into(), tab("t_1"));
        m.tabs.clear();
        assert!(write(dir.path(), &m).is_err());
    }

    #[test]
    fn hand_edits_are_repaired() {
        let dir = tempfile::tempdir().unwrap();
        let json = r#"{"version":1,"id":"w","name":"P","createdAt":"x","tabs":[{"id":"t_1","title":"A","file":"tabs/a.board.json"}],"lastTabId":"gone","board":{"background":"pink","pattern":"dots"}}"#;
        std::fs::write(dir.path().join(MANIFEST_FILE), json).unwrap();
        let m = read(dir.path()).unwrap();
        assert_eq!(m.last_tab_id.as_deref(), Some("t_1"));
        assert_eq!(m.board, BoardSettings::default());
        assert_eq!(m.agent, "claude");
    }

    #[test]
    fn tab_files_outside_tabs_are_rejected() {
        assert!(is_tab_file_path("tabs/lecture-1.board.json"));
        assert!(!is_tab_file_path("../x.board.json"));
        assert!(!is_tab_file_path("tabs/../../x.board.json"));
        assert!(!is_tab_file_path("tabs/a/b.board.json"));
        let dir = tempfile::tempdir().unwrap();
        let json = r#"{"version":1,"id":"w","name":"P","createdAt":"x","tabs":[{"id":"t_1","title":"A","file":"/etc/passwd"}],"lastTabId":null}"#;
        std::fs::write(dir.path().join(MANIFEST_FILE), json).unwrap();
        assert_eq!(read(dir.path()).unwrap_err().code, "corrupt");
    }
}
