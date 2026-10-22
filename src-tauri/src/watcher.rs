//! Watches the open inkboard folder. Self-writes are filtered by hash; external changes to a tab
//! file emit `board-changed` once after a 150 ms debounce (02 §7.2).
use std::collections::{HashMap, VecDeque};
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

/// How many of the core's own writes per file are recognised when the watcher reads them late.
const RECENT_WRITES: usize = 8;

/// The recent content hashes the core wrote for each file, or the last one it saw, so its own writes
/// and unchanged content never emit.
#[derive(Default)]
pub struct KnownHashes(Mutex<HashMap<PathBuf, VecDeque<String>>>);

impl KnownHashes {
    pub fn remember(&self, path: &Path, hash: String) {
        if let Ok(mut map) = self.0.lock() {
            let recent = map.entry(normalize(path)).or_default();
            recent.retain(|known| *known != hash);
            recent.push_back(hash);
            if recent.len() > RECENT_WRITES {
                recent.pop_front();
            }
        }
    }

    pub fn remember_file(&self, path: &Path) {
        if let Ok(bytes) = std::fs::read(path) {
            self.remember(path, sha256_hex(&bytes));
        }
    }

    /// True if `hash` is none of the recent ones for `path`; it then replaces them, since an
    /// external change supersedes everything the core wrote before.
    fn is_new(&self, path: &Path, hash: &str) -> bool {
        let Ok(mut map) = self.0.lock() else { return true };
        let key = normalize(path);
        if map.get(&key).is_some_and(|recent| recent.iter().any(|known| known == hash)) {
            return false;
        }
        map.insert(key, VecDeque::from([hash.to_string()]));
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
        } else if !name.contains(".tmp") {
            self.on_asset(path);
        }
    }

    /// A generated file under `assets/` was created or deleted (02 §7.5).
    fn on_asset(&self, path: &Path) {
        let Ok(rel) = path.strip_prefix(&self.folder) else { return };
        if !rel.starts_with(crate::assets::ASSETS_DIR) || path.is_dir() {
            return;
        }
        let status = if path.is_file() { "ok" } else { "missing" };
        let asset_path = rel.to_string_lossy();
        self.sink.emit(
            "link-status-changed",
            json!({ "workspaceId": self.workspace_id, "assetPath": asset_path, "status": status }),
        );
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_older_own_write_read_late_is_not_external() {
        let known = KnownHashes::default();
        let path = Path::new("/tmp/tabs/tab-1.board.json");
        known.remember(path, "first".into());
        known.remember(path, "second".into());
        assert!(!known.is_new(path, "first"));
        assert!(!known.is_new(path, "second"));
        assert!(known.is_new(path, "theirs"));
        assert!(!known.is_new(path, "theirs"));
    }

    #[test]
    fn an_external_change_supersedes_older_own_writes() {
        let known = KnownHashes::default();
        let path = Path::new("/tmp/tabs/tab-1.board.json");
        known.remember(path, "mine".into());
        assert!(known.is_new(path, "theirs"));
        assert!(known.is_new(path, "mine"));
    }
}
