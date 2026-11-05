//! Concurrent tab edits from several threads (the UI and the MCP server both write `workspace.json`):
//! every created tab must stay in the manifest, and the per-call root check must not fail spuriously.
use std::path::PathBuf;
use std::sync::Arc;

use inkboard_lib::core::Core;
use inkboard_lib::error::AppResult;
use inkboard_lib::events::EventSink;
use inkboard_lib::trash::Trasher;
use inkboard_lib::workspace::manifest;
use serde_json::{json, Value};

struct Silent;

impl EventSink for Silent {
    fn emit(&self, _event: &str, _payload: Value) {}
}

struct NoTrash;

impl Trasher for NoTrash {
    fn trash(&self, _paths: &[PathBuf]) -> AppResult<()> {
        Ok(())
    }
}

#[test]
fn concurrent_tab_creates_renames_and_duplicates_all_reach_the_manifest() {
    let root_dir = tempfile::tempdir().unwrap();
    let support = tempfile::tempdir().unwrap();
    let root = root_dir.path().canonicalize().unwrap();
    std::fs::write(support.path().join("settings.json"), json!({ "rootFolder": root }).to_string()).unwrap();
    let core = Arc::new(Core::new(support.path(), Box::new(NoTrash), Arc::new(Silent)));
    let ws = core.workspace_create("Physics").unwrap().id;
    let first = core.workspace_open(&ws).unwrap().tabs[0].id.clone();

    let threads = 6;
    let per_thread = 5;
    std::thread::scope(|scope| {
        for t in 0..threads {
            let (core, ws, first) = (&core, &ws, &first);
            scope.spawn(move || {
                for i in 0..per_thread {
                    let tab = core.tab_create(ws, Some(&format!("Tab {t}-{i}"))).unwrap();
                    core.tab_rename(ws, &tab.id, &format!("Renamed {t}-{i}")).unwrap();
                    if i == 0 {
                        core.tab_duplicate(ws, first).unwrap();
                    }
                }
            });
        }
    });

    let manifest = manifest::read(&root.join("Physics")).unwrap();
    // The first tab, one per create, and one duplicate per thread.
    assert_eq!(manifest.tabs.len(), 1 + threads * per_thread + threads);
    for tab in &manifest.tabs {
        assert!(root.join("Physics").join(&tab.file).exists(), "{} has no file", tab.title);
    }
    for t in 0..threads {
        for i in 0..per_thread {
            let title = format!("Renamed {t}-{i}");
            assert_eq!(manifest.tabs.iter().filter(|tab| tab.title == title).count(), 1, "{title}");
        }
    }
    let files: std::collections::HashSet<_> = manifest.tabs.iter().map(|t| &t.file).collect();
    assert_eq!(files.len(), manifest.tabs.len(), "two tabs share a file");
    let on_disk = std::fs::read_dir(root.join("Physics/tabs")).unwrap().count();
    assert_eq!(on_disk, manifest.tabs.len(), "a tab file is not in the manifest");
}
