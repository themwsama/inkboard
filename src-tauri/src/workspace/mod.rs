//! Inkboards: one folder per inkboard under the root, each with a `workspace.json` (03 §2).
pub mod atomic;
pub mod manifest;
pub mod tabs;
pub mod templates;

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};
use crate::paths;
use manifest::{BoardSettings, WorkspaceManifest};
use templates::{FIRST_TAB_TITLE, TEMPLATE_BLANK, TEMPLATE_WELCOME, WELCOME_NAME, WELCOME_TAB_TITLE};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSummary {
    pub id: String,
    pub name: String,
    pub tab_count: usize,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspacePatch {
    pub name: Option<String>,
    pub board: Option<BoardSettings>,
    pub tab_order: Option<Vec<String>>,
    pub last_tab_id: Option<String>,
    /// The agent the chat panel shows for this inkboard: `claude` or `codex`.
    pub agent: Option<String>,
}

/// Every folder under `root` with a valid `workspace.json`, sorted by name. Others are ignored.
pub fn list(root: &Path) -> AppResult<Vec<(PathBuf, WorkspaceManifest)>> {
    let entries = std::fs::read_dir(root).map_err(|e| AppError::io("read the notes folder", &e))?;
    let mut found: Vec<(PathBuf, WorkspaceManifest)> = entries
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| p.is_dir() && !is_hidden(p))
        .filter_map(|p| manifest::read(&p).ok().map(|m| (p.clone(), with_folder_name(m, &p))))
        .collect();
    found.sort_by_key(|(_, m)| m.name.to_lowercase());
    Ok(found)
}

fn is_hidden(path: &Path) -> bool {
    path.file_name().is_some_and(|n| n.to_string_lossy().starts_with('.'))
}

/// The folder name is the inkboard name, even if the folder was renamed in Finder.
fn with_folder_name(manifest: WorkspaceManifest, folder: &Path) -> WorkspaceManifest {
    let name = folder.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    WorkspaceManifest { name, ..manifest }
}

pub fn summary(manifest: &WorkspaceManifest) -> WorkspaceSummary {
    WorkspaceSummary { id: manifest.id.clone(), name: manifest.name.clone(), tab_count: manifest.tabs.len() }
}

pub fn find(root: &Path, id: &str) -> AppResult<(PathBuf, WorkspaceManifest)> {
    list(root)?
        .into_iter()
        .find(|(_, m)| m.id == id)
        .ok_or_else(|| AppError::not_found("That inkboard no longer exists"))
}

fn name_taken(root: &Path, name: &str) -> bool {
    let lower = name.to_lowercase();
    root.join(name).exists()
        || std::fs::read_dir(root)
            .into_iter()
            .flatten()
            .filter_map(|e| e.ok())
            .any(|e| e.file_name().to_string_lossy().to_lowercase() == lower)
}

const NAME_TAKEN: &str = "An inkboard with this name already exists";

/// Creates `<root>/<name>/` with one tab and the agent files.
pub fn create(root: &Path, raw_name: &str) -> AppResult<(PathBuf, WorkspaceManifest)> {
    create_with(root, raw_name, FIRST_TAB_TITLE, TEMPLATE_BLANK)
}

fn create_with(
    root: &Path,
    raw_name: &str,
    tab_title: &str,
    template: &str,
) -> AppResult<(PathBuf, WorkspaceManifest)> {
    let name = paths::validate_name(raw_name)?;
    if name_taken(root, &name) {
        return Err(AppError::conflict(NAME_TAKEN));
    }
    let folder = root.join(&name);
    std::fs::create_dir(&folder).map_err(|e| AppError::io("create the inkboard folder", &e))?;
    let result = populate(&folder, &name, tab_title, template);
    if result.is_err() {
        let _ = std::fs::remove_dir_all(&folder);
    }
    result.map(|m| (folder, m))
}

fn populate(folder: &Path, name: &str, tab_title: &str, template: &str) -> AppResult<WorkspaceManifest> {
    for dir in ["tabs", ".inkboard"] {
        std::fs::create_dir_all(folder.join(dir)).map_err(|e| AppError::io("create the inkboard folder", &e))?;
    }
    templates::ensure_agent_files(folder, name)?;
    let empty = WorkspaceManifest::empty(uuid::Uuid::new_v4().to_string(), name.to_string(), crate::board::now_iso());
    let tab = tabs::write_new_tab(folder, &empty, tab_title, template)?;
    let manifest = WorkspaceManifest { last_tab_id: Some(tab.id.clone()), tabs: vec![tab], ..empty };
    manifest::write(folder, &manifest)?;
    Ok(manifest)
}

/// First launch, or a root without any inkboard: create `Welcome` with its "Getting started" tab.
pub fn ensure_welcome(root: &Path) -> AppResult<Option<WorkspaceManifest>> {
    if !list(root)?.is_empty() || name_taken(root, WELCOME_NAME) {
        return Ok(None);
    }
    create_with(root, WELCOME_NAME, WELCOME_TAB_TITLE, TEMPLATE_WELCOME).map(|(_, m)| Some(m))
}

/// Applies a patch: rename (moves the folder), board settings, tab order, last tab.
pub fn update(root: &Path, id: &str, patch: &WorkspacePatch) -> AppResult<(PathBuf, WorkspaceManifest)> {
    let (folder, current) = find(root, id)?;
    let (folder, renamed) = match &patch.name {
        Some(raw) => rename_folder(root, &folder, &current, raw)?,
        None => (folder, current),
    };
    let board = match &patch.board {
        Some(board) => {
            board.validate()?;
            board.clone()
        }
        None => renamed.board.clone(),
    };
    let tabs = match &patch.tab_order {
        Some(order) => tabs::reorder(&renamed, order)?,
        None => renamed.tabs.clone(),
    };
    let last_tab_id = match &patch.last_tab_id {
        Some(tab_id) => Some(renamed.tab(tab_id)?.id.clone()),
        None => renamed.last_tab_id.clone(),
    };
    let agent = match &patch.agent {
        Some(agent) => crate::agents::AgentId::parse(agent)?.key().to_string(),
        None => renamed.agent.clone(),
    };
    let next = WorkspaceManifest { board, tabs, last_tab_id, agent, ..renamed };
    manifest::write(&folder, &next)?;
    Ok((folder, next))
}

fn rename_folder(
    root: &Path,
    folder: &Path,
    current: &WorkspaceManifest,
    raw: &str,
) -> AppResult<(PathBuf, WorkspaceManifest)> {
    let name = paths::validate_name(raw)?;
    if name == current.name {
        return Ok((folder.to_path_buf(), current.clone()));
    }
    let case_only = name.to_lowercase() == current.name.to_lowercase();
    if !case_only && name_taken(root, &name) {
        return Err(AppError::conflict(NAME_TAKEN));
    }
    let target = root.join(&name);
    std::fs::rename(folder, &target).map_err(|e| AppError::io("rename the inkboard folder", &e))?;
    Ok((target, WorkspaceManifest { name, ..current.clone() }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::trash::fake::FakeTrash;

    #[test]
    fn create_makes_exactly_one_folder_with_tab_1() {
        let root = tempfile::tempdir().unwrap();
        let (folder, m) = create(root.path(), "Physics 101").unwrap();
        assert_eq!(folder, root.path().join("Physics 101"));
        assert_eq!(std::fs::read_dir(root.path()).unwrap().count(), 1);
        assert_eq!(m.tabs.len(), 1);
        assert_eq!(m.tabs[0].title, "Tab 1");
        assert_eq!(m.tabs[0].file, "tabs/tab-1.board.json");
        assert!(folder.join("tabs/tab-1.board.json").is_file());
        assert_eq!(std::fs::read_to_string(folder.join("CLAUDE.md")).unwrap(), "@AGENTS.md\n");
        assert!(std::fs::read_to_string(folder.join("AGENTS.md")).unwrap().contains("Physics 101"));
    }

    #[test]
    fn duplicate_name_is_rejected_case_insensitively() {
        let root = tempfile::tempdir().unwrap();
        create(root.path(), "Physics").unwrap();
        let err = create(root.path(), "physics").unwrap_err();
        assert_eq!(err.message, "An inkboard with this name already exists");
    }

    #[test]
    fn list_ignores_folders_without_a_valid_manifest() {
        let root = tempfile::tempdir().unwrap();
        create(root.path(), "B").unwrap();
        create(root.path(), "a").unwrap();
        std::fs::create_dir(root.path().join("random")).unwrap();
        std::fs::create_dir(root.path().join("broken")).unwrap();
        std::fs::write(root.path().join("broken/workspace.json"), "{").unwrap();
        let names: Vec<String> = list(root.path()).unwrap().into_iter().map(|(_, m)| m.name).collect();
        assert_eq!(names, vec!["a", "B"]);
    }

    #[test]
    fn rename_moves_the_folder_and_keeps_tab_files() {
        let root = tempfile::tempdir().unwrap();
        let (_, m) = create(root.path(), "Old").unwrap();
        let patch = WorkspacePatch { name: Some("New".into()), ..Default::default() };
        let (folder, next) = update(root.path(), &m.id, &patch).unwrap();
        assert_eq!(next.name, "New");
        assert!(folder.join("tabs/tab-1.board.json").is_file());
        assert!(!root.path().join("Old").exists());
    }

    #[test]
    fn agent_patch_is_validated_and_stored() {
        let root = tempfile::tempdir().unwrap();
        let (_, m) = create(root.path(), "P").unwrap();
        let bad = WorkspacePatch { agent: Some("gpt".into()), ..Default::default() };
        assert!(update(root.path(), &m.id, &bad).is_err());
        let good = WorkspacePatch { agent: Some("codex".into()), ..Default::default() };
        let (folder, _) = update(root.path(), &m.id, &good).unwrap();
        assert_eq!(manifest::read(&folder).unwrap().agent, "codex");
    }

    #[test]
    fn board_patch_is_validated_and_stored() {
        let root = tempfile::tempdir().unwrap();
        let (_, m) = create(root.path(), "P").unwrap();
        let bad = WorkspacePatch {
            board: Some(BoardSettings { background: "x".into(), pattern: "dots".into() }),
            ..Default::default()
        };
        assert!(update(root.path(), &m.id, &bad).is_err());
        let good = WorkspacePatch {
            board: Some(BoardSettings { background: "bg-3".into(), pattern: "grid".into() }),
            ..Default::default()
        };
        let (folder, _) = update(root.path(), &m.id, &good).unwrap();
        assert_eq!(manifest::read(&folder).unwrap().board.pattern, "grid");
    }

    #[test]
    fn welcome_is_created_once() {
        let root = tempfile::tempdir().unwrap();
        let welcome = ensure_welcome(root.path()).unwrap().unwrap();
        assert_eq!(welcome.name, "Welcome");
        assert_eq!(welcome.tabs[0].title, "Getting started");
        let board = crate::board::load::load(&root.path().join("Welcome/tabs/getting-started.board.json")).unwrap();
        assert_eq!(board.template.as_deref(), Some("welcome"));
        assert!(ensure_welcome(root.path()).unwrap().is_none());
    }

    #[test]
    fn tab_lifecycle() {
        let root = tempfile::tempdir().unwrap();
        let (folder, m) = create(root.path(), "P").unwrap();
        let (m, tab) = tabs::create(&folder, &m, None).unwrap();
        assert_eq!(tab.title, "Untitled");
        assert_eq!(m.tabs.len(), 2);
        let (m, renamed) = tabs::rename(&folder, &m, &tab.id, "Formulas").unwrap();
        assert_eq!(renamed.title, "Formulas");
        assert_eq!(renamed.file, tab.file, "renaming never renames the file");
        assert!(tabs::rename(&folder, &m, &tab.id, "  ").is_err());
        let (m, copy) = tabs::duplicate(&folder, &m, &tab.id).unwrap();
        assert_eq!(copy.title, "Formulas copy");
        assert_eq!(m.tabs[2].id, copy.id);
        let order: Vec<String> = m.tabs.iter().rev().map(|t| t.id.clone()).collect();
        let reordered = tabs::reorder(&m, &order).unwrap();
        assert_eq!(reordered[0].id, copy.id);
        assert!(tabs::reorder(&m, &order[..1]).is_err());
    }

    #[test]
    fn slugs_stay_unique_within_a_workspace() {
        let root = tempfile::tempdir().unwrap();
        let (folder, m) = create(root.path(), "P").unwrap();
        let (m, a) = tabs::create(&folder, &m, Some("Tab 1")).unwrap();
        let (_, b) = tabs::create(&folder, &m, Some("tab 1")).unwrap();
        assert_eq!(a.file, "tabs/tab-1-2.board.json");
        assert_eq!(b.file, "tabs/tab-1-3.board.json");
    }

    #[test]
    fn delete_moves_files_to_trash_and_never_leaves_zero_tabs() {
        let root = tempfile::tempdir().unwrap();
        let (folder, m) = create(root.path(), "P").unwrap();
        std::fs::write(folder.join("tabs/tab-1.md"), "mirror").unwrap();
        let trash = FakeTrash::default();
        let only = m.tabs[0].id.clone();
        let next = tabs::delete(&folder, &m, &only, &trash).unwrap();
        assert_eq!(next.tabs.len(), 1);
        assert_eq!(next.tabs[0].title, "Untitled");
        assert_eq!(next.last_tab_id.as_deref(), Some(next.tabs[0].id.as_str()));
        assert_eq!(trash.trashed.lock().unwrap().len(), 2);
        assert!(!folder.join("tabs/tab-1.board.json").exists());
        assert_eq!(manifest::read(&folder).unwrap(), next);
    }
}
