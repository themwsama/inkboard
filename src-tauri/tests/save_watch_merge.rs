//! Integration test 1 (09 §2): save through the core, edit the file externally, and expect a single
//! `board-changed` event, the external content on load, and a pre-merge backup.
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use inkboard_lib::core::Core;
use inkboard_lib::error::AppResult;
use inkboard_lib::events::EventSink;
use inkboard_lib::trash::Trasher;
use serde_json::{json, Value};

#[derive(Default)]
struct RecordingSink(Mutex<Vec<(String, Value)>>);

impl EventSink for RecordingSink {
    fn emit(&self, event: &str, payload: Value) {
        self.0.lock().unwrap().push((event.to_string(), payload));
    }
}

impl RecordingSink {
    fn count(&self, event: &str) -> usize {
        self.0.lock().unwrap().iter().filter(|(e, _)| e == event).count()
    }
}

struct NoTrash;

impl Trasher for NoTrash {
    fn trash(&self, _paths: &[PathBuf]) -> AppResult<()> {
        Ok(())
    }
}

struct Fixture {
    _dirs: (tempfile::TempDir, tempfile::TempDir),
    root: PathBuf,
    core: Core,
    sink: Arc<RecordingSink>,
}

fn fixture() -> Fixture {
    let root_dir = tempfile::tempdir().unwrap();
    let support = tempfile::tempdir().unwrap();
    let root = root_dir.path().canonicalize().unwrap();
    std::fs::write(support.path().join("settings.json"), json!({ "rootFolder": root }).to_string()).unwrap();
    let sink = Arc::new(RecordingSink::default());
    let core = Core::new(support.path(), Box::new(NoTrash), sink.clone());
    Fixture { _dirs: (root_dir, support), root, core, sink }
}

fn snapshot(text: &str) -> Value {
    json!({ "schema": { "schemaVersion": 2 }, "store": { "shape:t1": {
        "typeName": "shape", "id": "shape:t1", "type": "text", "x": 0, "y": 0, "parentId": "page:page",
        "props": { "richText": { "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": text }] }] } }
    } } })
}

fn wait_for(deadline: Duration, check: impl Fn() -> bool) -> bool {
    let start = Instant::now();
    while start.elapsed() < deadline {
        if check() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    check()
}

fn history_count(folder: &Path) -> usize {
    std::fs::read_dir(folder.join(".inkboard/history/tab-1")).map(|d| d.count()).unwrap_or(0)
}

#[test]
fn save_watch_merge() {
    let f = fixture();
    let summary = f.core.workspace_create("Physics").unwrap();
    let manifest = f.core.workspace_open(&summary.id).unwrap();
    let tab = manifest.tabs[0].clone();
    let folder = f.root.join("Physics");

    let saved = f.core.board_save(&summary.id, &tab.id, snapshot("mine"), 1).unwrap();
    assert_eq!(saved.rev, 1);
    assert_eq!(history_count(&folder), 1, "first save after open backs up the previous file");
    let mirror = std::fs::read_to_string(folder.join("tabs/tab-1.md")).unwrap();
    assert!(mirror.contains("(text:t1) \"mine\""), "{mirror}");

    // Our own write is filtered by hash.
    std::thread::sleep(Duration::from_millis(800));
    assert_eq!(f.sink.count("board-changed"), 0);

    // An external editor rewrites the file.
    let external = json!({ "version": 1, "tabId": tab.id, "rev": 5, "savedAt": "2026-10-21T10:00:00Z", "tldraw": snapshot("theirs") });
    std::fs::write(folder.join(&tab.file), serde_json::to_vec(&external).unwrap()).unwrap();

    assert!(wait_for(Duration::from_secs(5), || f.sink.count("board-changed") >= 1), "board-changed was emitted");
    std::thread::sleep(Duration::from_millis(600));
    let events = f.sink.0.lock().unwrap().clone();
    let changed: Vec<&Value> = events.iter().filter(|(e, _)| e == "board-changed").map(|(_, p)| p).collect();
    assert_eq!(changed.len(), 1, "exactly one event: {events:?}");
    assert_eq!(changed[0]["tabId"], json!(tab.id));
    assert_eq!(changed[0]["rev"], json!(5));

    let loaded = f.core.board_load(&summary.id, &tab.id).unwrap();
    assert_eq!(loaded.rev, 5);
    assert_eq!(loaded.tldraw, snapshot("theirs"));
    assert_eq!(history_count(&folder), 2, "the last own snapshot is backed up before the merge");
}

#[test]
fn stale_revs_never_overwrite_newer_saves() {
    let f = fixture();
    let summary = f.core.workspace_create("P").unwrap();
    let tab = f.core.workspace_open(&summary.id).unwrap().tabs[0].clone();
    f.core.board_save(&summary.id, &tab.id, snapshot("new"), 3).unwrap();
    let result = f.core.board_save(&summary.id, &tab.id, snapshot("old"), 2).unwrap();
    assert_eq!(result.rev, 3);
    assert_eq!(f.core.board_load(&summary.id, &tab.id).unwrap().tldraw, snapshot("new"));
}

#[test]
fn corrupt_tab_offers_a_backup_and_restores_it() {
    let f = fixture();
    let summary = f.core.workspace_create("P").unwrap();
    let tab = f.core.workspace_open(&summary.id).unwrap().tabs[0].clone();
    f.core.board_save(&summary.id, &tab.id, snapshot("v1"), 1).unwrap();
    // A second session: its first save backs up v1.
    f.core.workspace_open(&summary.id).unwrap();
    f.core.board_save(&summary.id, &tab.id, snapshot("v2"), 2).unwrap();
    std::fs::write(f.root.join("P").join(&tab.file), b"{ broken").unwrap();

    assert_eq!(f.core.board_load(&summary.id, &tab.id).unwrap_err().code, "corrupt");
    let backups = f.core.board_backups(&summary.id, &tab.id).unwrap();
    assert!(!backups.is_empty());
    let restored = f.core.board_restore(&summary.id, &tab.id, &backups[0].id).unwrap();
    assert_eq!(restored.tldraw, snapshot("v1"));
    assert_eq!(f.core.board_load(&summary.id, &tab.id).unwrap().tldraw, snapshot("v1"));
}

#[test]
fn restoring_backs_up_the_current_tab_and_refreshes_the_mirror() {
    let f = fixture();
    let summary = f.core.workspace_create("P").unwrap();
    let tab = f.core.workspace_open(&summary.id).unwrap().tabs[0].clone();
    let folder = f.root.join("P");
    let mirror =
        folder.join(format!("tabs/{}.md", tab.file.trim_start_matches("tabs/").trim_end_matches(".board.json")));
    f.core.board_save(&summary.id, &tab.id, snapshot("first"), 1).unwrap();
    f.core.workspace_open(&summary.id).unwrap();
    // The second session's first save backs up "first"; "latest" is then saved with no backup yet.
    f.core.board_save(&summary.id, &tab.id, snapshot("second"), 2).unwrap();
    f.core.board_save(&summary.id, &tab.id, snapshot("latest"), 3).unwrap();
    let before = f.core.board_backups(&summary.id, &tab.id).unwrap();
    assert!(!std::fs::read_to_string(&mirror).unwrap().contains("first"));

    f.core.board_restore(&summary.id, &tab.id, &before[0].id).unwrap();
    let mirror_text = std::fs::read_to_string(&mirror).unwrap();
    assert!(mirror_text.contains("first") && !mirror_text.contains("latest"));

    // "latest" was backed up by the restore, so it can be brought back.
    let after = f.core.board_backups(&summary.id, &tab.id).unwrap();
    assert_eq!(after.len(), before.len() + 1);
    let newest = after.iter().find(|b| !before.contains(b)).unwrap();
    let back = f.core.board_restore(&summary.id, &tab.id, &newest.id).unwrap();
    assert_eq!(back.tldraw, snapshot("latest"));
    assert!(std::fs::read_to_string(&mirror).unwrap().contains("latest"));
}

#[test]
fn changing_the_root_rescans_and_creates_welcome_in_an_empty_root() {
    let f = fixture();
    f.core.workspace_create("Old root inkboard").unwrap();
    let new_root = tempfile::tempdir().unwrap();
    let mut next = f.core.settings_get().settings;
    next.root_folder = new_root.path().to_path_buf();
    f.core.settings_set(next).unwrap();
    let names: Vec<String> = f.core.workspace_list().unwrap().into_iter().map(|w| w.name).collect();
    assert_eq!(names, vec!["Welcome"]);
}

#[test]
fn choosing_the_same_root_again_after_it_comes_back_creates_welcome() {
    let f = fixture();
    let notes = f.root.join("Notes");
    std::fs::create_dir_all(&notes).unwrap();
    let mut next = f.core.settings_get().settings;
    next.root_folder = notes.clone();
    f.core.settings_set(next.clone()).unwrap();
    std::fs::remove_dir_all(&notes).unwrap();
    assert!(!f.core.settings_get().root_ok);

    std::fs::create_dir_all(&notes).unwrap();
    let view = f.core.settings_set(next).unwrap();
    assert!(view.root_ok);
    let names: Vec<String> = f.core.workspace_list().unwrap().into_iter().map(|w| w.name).collect();
    assert_eq!(names, vec!["Welcome"]);
}

#[test]
fn first_launch_creates_the_welcome_inkboard_and_settings() {
    let root = tempfile::tempdir().unwrap();
    let support = tempfile::tempdir().unwrap();
    // No settings file: first launch. The root comes from INKBOARD_ROOT only in this process-isolated test.
    std::env::set_var("INKBOARD_ROOT", root.path());
    let core = Core::new(support.path(), Box::new(NoTrash), Arc::new(RecordingSink::default()));
    std::env::remove_var("INKBOARD_ROOT");
    assert!(root.path().join("Welcome/tabs/getting-started.board.json").is_file());
    assert!(support.path().join("settings.json").is_file());
    assert_eq!(core.workspace_list().unwrap()[0].name, "Welcome");
}

#[test]
fn a_settings_save_from_the_ui_keeps_the_last_inkboard() {
    let f = fixture();
    let stale = f.core.settings_get().settings;
    assert_eq!(stale.last_workspace, None);
    let summary = f.core.workspace_create("Physics").unwrap();
    f.core.workspace_open(&summary.id).unwrap();
    let view = f.core.settings_set(inkboard_lib::settings::Settings { tour_seen: true, ..stale }).unwrap();
    assert!(view.settings.tour_seen);
    assert_eq!(view.settings.last_workspace.as_deref(), Some("Physics"));
    let reloaded = Core::new(f._dirs.1.path(), Box::new(NoTrash), f.sink.clone());
    assert_eq!(reloaded.settings_get().settings.last_workspace.as_deref(), Some("Physics"));
}
