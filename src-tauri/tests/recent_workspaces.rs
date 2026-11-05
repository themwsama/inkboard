//! File → Open Recent (01 §14): the core keeps the last opened inkboards in settings.
use std::path::PathBuf;
use std::sync::Arc;

use inkboard_lib::core::Core;
use inkboard_lib::error::AppResult;
use inkboard_lib::events::EventSink;
use inkboard_lib::trash::Trasher;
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

fn core_at(support: &std::path::Path) -> Core {
    Core::new(support, Box::new(NoTrash), Arc::new(Silent))
}

fn names(core: &Core) -> Vec<String> {
    core.recent_workspaces().into_iter().map(|w| w.name).collect()
}

#[test]
fn recent_list_follows_opens_survives_restart_and_clears() {
    let root_dir = tempfile::tempdir().unwrap();
    let support = tempfile::tempdir().unwrap();
    let root = root_dir.path().canonicalize().unwrap();
    std::fs::write(support.path().join("settings.json"), json!({ "rootFolder": root }).to_string()).unwrap();
    let core = core_at(support.path());
    let a = core.workspace_create("Alpha").unwrap().id;
    let b = core.workspace_create("Beta").unwrap().id;
    assert!(names(&core).is_empty(), "creating alone is not opening");

    core.workspace_open(&a).unwrap();
    core.workspace_open(&b).unwrap();
    core.workspace_open(&a).unwrap();
    assert_eq!(names(&core), ["Alpha", "Beta"]);
    assert_eq!(core.settings_get().settings.recent_workspaces, [a.clone(), b.clone()]);

    let again = core_at(support.path());
    assert_eq!(names(&again), ["Alpha", "Beta"]);

    core.recent_clear().unwrap();
    assert!(names(&core).is_empty());
}

#[test]
fn deleted_inkboards_drop_out_and_the_list_is_capped() {
    let root_dir = tempfile::tempdir().unwrap();
    let support = tempfile::tempdir().unwrap();
    let root = root_dir.path().canonicalize().unwrap();
    std::fs::write(support.path().join("settings.json"), json!({ "rootFolder": root }).to_string()).unwrap();
    let core = core_at(support.path());
    for n in 0..10 {
        let id = core.workspace_create(&format!("Board {n}")).unwrap().id;
        core.workspace_open(&id).unwrap();
    }
    let listed = names(&core);
    assert_eq!(listed.len(), 8);
    assert_eq!(listed[0], "Board 9");

    std::fs::remove_dir_all(root.join("Board 9")).unwrap();
    let listed = names(&core);
    assert_eq!(listed.len(), 7);
    assert_eq!(listed[0], "Board 8");
}
