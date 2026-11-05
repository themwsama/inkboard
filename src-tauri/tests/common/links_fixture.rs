//! An inkboard with 500 linked files, half of them deleted, for the link resolution perf smoke.
use std::path::PathBuf;
use std::sync::Arc;

use inkboard_lib::core::Core;
use inkboard_lib::error::AppResult;
use inkboard_lib::events::EventSink;
use inkboard_lib::links::locator::{identity_of, MacLocator};
use inkboard_lib::links::model::{LinkEntry, LinkKind, LinksFile, Status};
use inkboard_lib::links::{resolve, store};
use inkboard_lib::trash::Trasher;
use serde_json::{json, Value};

pub const LINKS: usize = 500;

struct NullSink;

impl EventSink for NullSink {
    fn emit(&self, _event: &str, _payload: Value) {}
}

struct NoTrash;

impl Trasher for NoTrash {
    fn trash(&self, _paths: &[PathBuf]) -> AppResult<()> {
        Ok(())
    }
}

pub struct LinksFixture {
    _dirs: (tempfile::TempDir, tempfile::TempDir, tempfile::TempDir),
    pub core: Core,
    pub ws: String,
}

/// Writes `links.json` in one go (adding 500 links one by one would dominate the test), then
/// resolves once so the statuses have settled before anything is measured.
pub fn links_fixture() -> LinksFixture {
    let root_dir = tempfile::tempdir().unwrap();
    let support = tempfile::tempdir().unwrap();
    let docs = tempfile::tempdir().unwrap();
    let root = root_dir.path().canonicalize().unwrap();
    std::fs::write(support.path().join("settings.json"), json!({ "rootFolder": root }).to_string()).unwrap();
    let core = Core::new(support.path(), Box::new(NoTrash), Arc::new(NullSink));
    let ws = core.workspace_create("Perf").unwrap().id;
    core.workspace_open(&ws).unwrap();
    let locator = MacLocator::default();
    let docs_path = docs.path().canonicalize().unwrap();
    let mut file = LinksFile::default();
    for i in 0..LINKS {
        let path = docs_path.join(format!("f{i}.txt"));
        std::fs::write(&path, b"notes").unwrap();
        let entry = LinkEntry {
            name: format!("f{i}.txt"),
            kind: LinkKind::Other,
            path: path.to_string_lossy().into_owned(),
            rel_path: None,
            bookmark: resolve::encode_bookmark(&path, &locator),
            identity: identity_of(&path, &locator).unwrap(),
            derived: Default::default(),
            status: Status::Ok,
            added_at: resolve::now_iso(),
            resolved_at: resolve::now_iso(),
        };
        file.links.insert(format!("l_{i:08x}"), entry);
        if i % 2 == 0 {
            std::fs::remove_file(&path).unwrap();
        }
    }
    store::save(&root.join("Perf"), &file).unwrap();
    core.link_resolve(&ws, None, None).unwrap();
    LinksFixture { _dirs: (root_dir, support, docs), core, ws }
}
