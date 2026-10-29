//! Search (Phase 6): the FTS5 index for the `search` command, ⌘⇧F and MCP `search`. The index is
//! synced in the background when an inkboard opens and again, cheaply, before every query.
use std::path::PathBuf;
use std::sync::{Mutex, RwLock};

use serde_json::{json, Value};

use super::Core;
use crate::error::{AppError, AppResult};
use crate::features::Feature;
use crate::search::{snippet_markdown, Index, SearchHit};

pub(super) struct SearchState {
    path: RwLock<PathBuf>,
    index: Mutex<Option<Index>>,
}

impl SearchState {
    pub(super) fn new(path: PathBuf) -> Self {
        Self { path: RwLock::new(path), index: Mutex::new(None) }
    }
}

fn state_error() -> AppError {
    AppError::new("state", "Search is unavailable")
}

impl Core {
    /// Where the index lives; the app sets the caches folder, tests a temporary one.
    pub fn set_search_path(&self, path: PathBuf) {
        if let Ok(mut current) = self.search.path.write() {
            *current = path;
        }
        if let Ok(mut index) = self.search.index.lock() {
            *index = None;
        }
    }

    /// Hits for `query` in an inkboard (the open one when `workspace_id` is None).
    pub fn search(&self, workspace_id: Option<&str>, query: &str) -> AppResult<Vec<SearchHit>> {
        self.features.require(Feature::Search)?;
        let id = match workspace_id {
            Some(id) => id.to_string(),
            None => self.open_workspace_id().ok_or_else(|| AppError::not_found("Open an inkboard first"))?,
        };
        crate::search::fts_query(query)?;
        self.search_sync(&id)?;
        let index = self.search.index.lock().map_err(|_| state_error())?;
        index.as_ref().ok_or_else(state_error)?.query(&id, query)
    }

    /// Brings the index up to date with one inkboard, opening the index on first use.
    pub(super) fn search_sync(&self, workspace_id: &str) -> AppResult<()> {
        let (folder, manifest) = self.folder_of(workspace_id)?;
        let mut index = self.search.index.lock().map_err(|_| state_error())?;
        if index.is_none() {
            let path = self.search.path.read().map_err(|_| state_error())?.clone();
            *index = Some(Index::open(&path)?);
        }
        index.as_mut().ok_or_else(state_error)?.sync(workspace_id, &folder, &manifest)
    }

    /// Indexes an inkboard that just opened, off the caller's thread.
    pub(super) fn search_warm(&self, workspace_id: &str) {
        if !self.features.search {
            return;
        }
        let Some(core) = self.video.me.get().cloned() else { return };
        let id = workspace_id.to_string();
        std::thread::spawn(move || {
            if let Some(core) = core.upgrade() {
                if let Err(error) = core.search_sync(&id) {
                    tracing::warn!(%error, "the search index could not sync");
                }
            }
        });
    }

    /// MCP `search` (05 §5.1): hits with the matched words in bold.
    pub(super) fn search_for_agent(&self, workspace_id: &str, query: &str) -> AppResult<Value> {
        let (_, manifest) = self.folder_of(workspace_id)?;
        let hits = self.search(Some(workspace_id), query)?;
        let hits: Vec<Value> = hits
            .into_iter()
            .map(|hit| {
                let tab = hit.tab_id.as_ref().and_then(|id| manifest.tabs.iter().find(|t| &t.id == id));
                json!({
                    "kind": hit.kind, "path": hit.path, "tab": tab.map(|t| t.title.clone()),
                    "tabId": hit.tab_id, "shape": hit.shape_id, "title": hit.title,
                    "text": snippet_markdown(&hit.snippet),
                })
            })
            .collect();
        Ok(json!({ "query": query, "hits": hits }))
    }
}
