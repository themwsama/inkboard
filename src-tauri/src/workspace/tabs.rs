//! Tab operations on one inkboard folder. Each returns the new manifest, already written.
use std::collections::HashSet;
use std::path::Path;

use crate::board::{load, BoardFile};
use crate::error::{AppError, AppResult};
use crate::paths;
use crate::trash::Trasher;
use crate::workspace::atomic;
use crate::workspace::manifest::{self, slug_of, TabMeta, WorkspaceManifest};
use crate::workspace::templates::{NEW_TAB_TITLE, TEMPLATE_BLANK};

pub fn new_tab_id(manifest: &WorkspaceManifest) -> String {
    loop {
        let raw = uuid::Uuid::new_v4().simple().to_string();
        let id = format!("t_{}", &raw[..8]);
        if manifest.tabs.iter().all(|t| t.id != id) {
            return id;
        }
    }
}

/// Slugs in the manifest plus any tab files already on disk (for example, left by a sync tool).
fn taken_slugs(folder: &Path, manifest: &WorkspaceManifest) -> HashSet<String> {
    let on_disk = std::fs::read_dir(folder.join("tabs"))
        .into_iter()
        .flatten()
        .filter_map(|e| e.ok())
        .filter_map(|e| e.file_name().to_str().and_then(|n| n.strip_suffix(".board.json")).map(str::to_string));
    manifest.tabs.iter().map(|t| slug_of(&t.file).to_string()).chain(on_disk).collect()
}

/// Writes a new blank tab file and returns its metadata. Does not touch the manifest.
pub fn write_new_tab(folder: &Path, manifest: &WorkspaceManifest, title: &str, template: &str) -> AppResult<TabMeta> {
    let title = paths::validate_tab_title(title)?;
    let slug = paths::unique_slug(&paths::slugify(&title), &taken_slugs(folder, manifest));
    let tab = TabMeta { id: new_tab_id(manifest), title, file: format!("tabs/{slug}.board.json") };
    atomic::write_json(&folder.join(&tab.file), &BoardFile::blank(&tab.id, template))?;
    Ok(tab)
}

pub fn create(
    folder: &Path,
    current: &WorkspaceManifest,
    title: Option<&str>,
) -> AppResult<(WorkspaceManifest, TabMeta)> {
    let tab = write_new_tab(folder, current, title.unwrap_or(NEW_TAB_TITLE), TEMPLATE_BLANK)?;
    let tabs = current.tabs.iter().cloned().chain([tab.clone()]).collect();
    let next = WorkspaceManifest { tabs, last_tab_id: Some(tab.id.clone()), ..current.clone() };
    manifest::write(folder, &next)?;
    Ok((next, tab))
}

pub fn rename(
    folder: &Path,
    current: &WorkspaceManifest,
    tab_id: &str,
    title: &str,
) -> AppResult<(WorkspaceManifest, TabMeta)> {
    let title = paths::validate_tab_title(title)?;
    current.tab(tab_id)?;
    let tabs: Vec<TabMeta> = current
        .tabs
        .iter()
        .map(|t| if t.id == tab_id { TabMeta { title: title.clone(), ..t.clone() } } else { t.clone() })
        .collect();
    let renamed = tabs.iter().find(|t| t.id == tab_id).cloned().expect("tab exists");
    let next = WorkspaceManifest { tabs, ..current.clone() };
    manifest::write(folder, &next)?;
    Ok((next, renamed))
}

pub fn duplicate(folder: &Path, current: &WorkspaceManifest, tab_id: &str) -> AppResult<(WorkspaceManifest, TabMeta)> {
    let source = current.tab(tab_id)?.clone();
    let board = load::load(&folder.join(&source.file))?;
    let title = format!("{} copy", source.title);
    let slug = paths::unique_slug(&paths::slugify(&title), &taken_slugs(folder, current));
    let tab = TabMeta { id: new_tab_id(current), title, file: format!("tabs/{slug}.board.json") };
    let copy = BoardFile { tab_id: tab.id.clone(), rev: 0, saved_at: crate::board::now_iso(), ..board };
    atomic::write_json(&folder.join(&tab.file), &copy)?;
    let position = current.tabs.iter().position(|t| t.id == tab_id).expect("tab exists") + 1;
    let mut tabs = current.tabs.clone();
    tabs.insert(position, tab.clone());
    let next = WorkspaceManifest { tabs, last_tab_id: Some(tab.id.clone()), ..current.clone() };
    manifest::write(folder, &next)?;
    Ok((next, tab))
}

/// Moves the tab file and its mirror to the Trash. Deleting the last tab first adds "Untitled".
pub fn delete(
    folder: &Path,
    current: &WorkspaceManifest,
    tab_id: &str,
    trasher: &dyn Trasher,
) -> AppResult<WorkspaceManifest> {
    let doomed = current.tab(tab_id)?.clone();
    let base = if current.tabs.len() == 1 {
        let replacement = write_new_tab(folder, current, NEW_TAB_TITLE, TEMPLATE_BLANK)?;
        WorkspaceManifest { tabs: vec![doomed.clone(), replacement], ..current.clone() }
    } else {
        current.clone()
    };
    let index = base.tabs.iter().position(|t| t.id == tab_id).expect("tab exists");
    let tabs: Vec<TabMeta> = base.tabs.iter().filter(|t| t.id != tab_id).cloned().collect();
    let neighbor = tabs.get(index.min(tabs.len() - 1)).map(|t| t.id.clone());
    let last_tab_id = match &base.last_tab_id {
        Some(id) if id != tab_id => Some(id.clone()),
        _ => neighbor,
    };
    let next = WorkspaceManifest { tabs, last_tab_id, ..base };
    let board_path = folder.join(&doomed.file);
    let mirror_path = board_path.with_file_name(format!("{}.md", slug_of(&doomed.file)));
    trasher.trash(&[board_path, mirror_path])?;
    manifest::write(folder, &next)?;
    Ok(next)
}

/// Reorders tabs; `order` must be a permutation of the current tab ids.
pub fn reorder(current: &WorkspaceManifest, order: &[String]) -> AppResult<Vec<TabMeta>> {
    let same_set = order.len() == current.tabs.len() && order.iter().all(|id| current.tab(id).is_ok());
    let unique: HashSet<&String> = order.iter().collect();
    if !same_set || unique.len() != order.len() {
        return Err(AppError::invalid("The tab order doesn't match the tabs"));
    }
    Ok(order.iter().map(|id| current.tab(id).expect("checked").clone()).collect())
}
