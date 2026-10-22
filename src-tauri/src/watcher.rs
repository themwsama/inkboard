//! Watches the open inkboard folder. Self-writes are filtered by hash; external changes to a tab
//! file emit `board-changed` once after a 150 ms debounce (02 §7.2).
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use notify_debouncer_full::notify::{RecommendedWatcher, RecursiveMode};
use notify_debouncer_full::{new_debouncer, DebounceEventResult, Debouncer, RecommendedCache};
use serde_json::json;

use crate::error::{AppError, AppResult};
use crate::events::EventSink;
use crate::workspace::atomic::sha256_hex;
use crate::workspace::manifest::{self, MANIFEST_FILE};

pub const DEBOUNCE: Duration = Duration::from_millis(150);

/// The last content hash the core wrote or saw for each file, so unchanged content never re-emits.
#[derive(Default)]
pub struct KnownHashes(Mutex<HashMap<PathBuf, String>>);

impl KnownHashes {
    pub fn remember(&self, path: &Path, hash: String) {
        if let Ok(mut map) = self.0.lock() {
            map.insert(normalize(path), hash);
        }
    }

    pub fn remember_file(&self, path: &Path) {
        if let Ok(bytes) = std::fs::read(path) {
            self.remember(path, sha256_hex(&bytes));
        }
    }

    /// True if `hash` is new for `path`; it is then remembered.
    fn is_new(&self, path: &Path, hash: &str) -> bool {
        let Ok(mut map) = self.0.lock() else { return true };
        let key = normalize(path);
        if map.get(&key).is_some_and(|known| known == hash) {
            return false;
        }
        map.insert(key, hash.to_string());
        true
    }
}

/// FSEvents reports `/private/var/...` for `/var/...`; compare canonical paths.
fn normalize(path: &Path) -> PathBuf {
    match (path.parent().and_then(|p| p.canonicalize().ok()), path.file_name()) {
        (Some(parent), Some(name)) => parent.join(name),
        _ => path.to_path_buf(),
    }
}

pub struct WatchHandle {
    _debouncer: Debouncer<RecommendedWatcher, RecommendedCache>,
}

/// Called before a `board-changed` is emitted, with the tab's slug, so the core can back up first.
pub type BeforeMerge = Arc<dyn Fn(&str) + Send + Sync>;

pub fn watch(
    workspace_id: String,
    folder: PathBuf,
    known: Arc<KnownHashes>,
    sink: Arc<dyn EventSink>,
    before_merge: BeforeMerge,
) -> AppResult<WatchHandle> {
    let ctx = Arc::new(Context { workspace_id, folder: folder.clone(), known, sink, before_merge });
    let handler = move |result: DebounceEventResult| match result {
        Ok(events) => {
            let mut paths: Vec<PathBuf> = events.into_iter().flat_map(|e| e.event.paths).collect();
            paths.sort();
            paths.dedup();
            for path in paths {
                ctx.handle(&path);
            }
        }
        Err(errors) => tracing::warn!(?errors, "watcher errors"),
    };
    let mut debouncer = new_debouncer(DEBOUNCE, None, handler)
        .map_err(|e| AppError::new("watch", "Could not watch the inkboard folder").with_detail(e.to_string()))?;
    debouncer
        .watch(&folder, RecursiveMode::Recursive)
        .map_err(|e| AppError::new("watch", "Could not watch the inkboard folder").with_detail(e.to_string()))?;
    Ok(WatchHandle { _debouncer: debouncer })
}

struct Context {
    workspace_id: String,
    folder: PathBuf,
    known: Arc<KnownHashes>,
    sink: Arc<dyn EventSink>,
    before_merge: BeforeMerge,
}

impl Context {
    fn handle(&self, path: &Path) {
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else { return };
        let in_tabs = path.parent().and_then(|p| p.file_name()).is_some_and(|p| p == "tabs");
        if name == MANIFEST_FILE && !in_tabs {
            self.on_manifest(path);
        } else if in_tabs && name.ends_with(".board.json") {
            self.on_tab_file(path, name);
        }
    }

    fn on_manifest(&self, path: &Path) {
        let Ok(bytes) = std::fs::read(path) else { return };
        if self.known.is_new(path, &sha256_hex(&bytes)) {
            self.sink.emit("workspace-changed", json!({ "workspaceId": self.workspace_id }));
        }
    }

    fn on_tab_file(&self, path: &Path, name: &str) {
        let Ok(bytes) = std::fs::read(path) else {
            // Removed: the tab list may have changed too.
            self.sink.emit("workspace-changed", json!({ "workspaceId": self.workspace_id }));
            return;
        };
        if !self.known.is_new(path, &sha256_hex(&bytes)) {
            return;
        }
        let file = format!("tabs/{name}");
        let Some(tab) = manifest::read(&self.folder).ok().and_then(|m| m.tabs.into_iter().find(|t| t.file == file))
        else {
            return;
        };
        let rev = serde_json::from_slice::<serde_json::Value>(&bytes).ok().and_then(|v| v["rev"].as_u64()).unwrap_or(0);
        (self.before_merge)(manifest::slug_of(&file));
        self.sink.emit("board-changed", json!({ "workspaceId": self.workspace_id, "tabId": tab.id, "rev": rev }));
    }
}
