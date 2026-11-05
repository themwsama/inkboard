use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};

use super::*;
use crate::events::EventSink;
use crate::features::FeatureSet;
use crate::links::model::{Derived, LinksFile};
use crate::trash::Trasher;

struct NullSink;

impl EventSink for NullSink {
    fn emit(&self, _event: &str, _payload: Value) {}
}

/// Records what it is given and deletes the files, like the Trash would.
#[derive(Clone, Default)]
struct Recording(Arc<Mutex<Vec<PathBuf>>>);

impl Trasher for Recording {
    fn trash(&self, paths: &[PathBuf]) -> AppResult<()> {
        for path in paths {
            std::fs::remove_file(path).map_err(|e| AppError::io("trash", &e))?;
        }
        self.0.lock().unwrap().extend(paths.iter().cloned());
        Ok(())
    }
}

struct Fixture {
    _dirs: (tempfile::TempDir, tempfile::TempDir),
    core: Core,
    trashed: Recording,
    folder: PathBuf,
    ws: String,
}

fn fixture(features: FeatureSet) -> Fixture {
    let root = tempfile::tempdir().unwrap();
    let support = tempfile::tempdir().unwrap();
    let settings = json!({ "rootFolder": root.path().canonicalize().unwrap(), "features": features });
    std::fs::write(support.path().join("settings.json"), settings.to_string()).unwrap();
    let trashed = Recording::default();
    let core = Core::new(support.path(), Box::new(trashed.clone()), Arc::new(NullSink));
    let ws = core.workspace_create("Clean").unwrap().id;
    core.workspace_open(&ws).unwrap();
    let folder = core.folder_of(&ws).unwrap().0;
    Fixture { _dirs: (root, support), core, trashed, folder, ws }
}

impl Fixture {
    fn write(&self, rel: &str, bytes: &[u8]) {
        let path = self.folder.join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, bytes).unwrap();
    }

    /// One used link `l_aaaa` and one unused link `l_bbbb`, each with a text file.
    fn with_links(&self) {
        let mut file = LinksFile::default();
        for id in ["l_aaaa", "l_bbbb"] {
            let derived = Derived { text: Some(format!("assets/text/{id}.txt")), ..Default::default() };
            file.links.insert(id.into(), crate::links::cleanup::tests::entry(derived, "/Users/me/a.pdf"));
            self.write(&format!("assets/text/{id}.txt"), b"text");
        }
        store::save(&self.folder, &file).unwrap();
        let (_, manifest) = self.core.folder_of(&self.ws).unwrap();
        let tab = &manifest.tabs[0];
        let shape = json!({"id": "shape:1", "typeName": "shape", "type": "filecard",
            "props": {"ref": {"type": "link", "linkId": "l_aaaa"}}});
        let snapshot = json!({"schema": {}, "store": {"shape:1": shape}});
        let board = crate::board::BoardFile::with_snapshot(&tab.id, 1, snapshot);
        std::fs::write(self.folder.join(&tab.file), serde_json::to_vec(&board).unwrap()).unwrap();
    }
}

#[test]
fn apply_trashes_the_files_and_forgets_the_links() {
    let f = fixture(FeatureSet::all_on());
    f.with_links();
    let scan = f.core.assets_cleanup_scan(&f.ws).unwrap();
    assert_eq!(
        (scan.unused_links, scan.files.as_slice(), scan.bytes),
        (1, ["assets/text/l_bbbb.txt".to_string()].as_slice(), 4)
    );
    let done = f.core.assets_cleanup_apply(&f.ws, &scan).unwrap();
    assert_eq!(done, scan);
    assert_eq!(*f.trashed.0.lock().unwrap(), [f.folder.join("assets/text/l_bbbb.txt")]);
    let links = store::load(&f.folder);
    assert_eq!(links.links.keys().collect::<Vec<_>>(), ["l_aaaa"]);
    assert!(f.folder.join("assets/text/l_aaaa.txt").exists());
    assert!(f.core.assets_cleanup_scan(&f.ws).unwrap().is_empty());
}

#[test]
fn apply_refuses_when_the_scan_changed() {
    let f = fixture(FeatureSet::all_on());
    f.with_links();
    let scan = f.core.assets_cleanup_scan(&f.ws).unwrap();
    f.write("assets/pasted/new.png", b"png");
    let err = f.core.assets_cleanup_apply(&f.ws, &scan).unwrap_err();
    assert_eq!(err.code, "conflict");
    assert!(f.trashed.0.lock().unwrap().is_empty());
    assert!(store::load(&f.folder).links.contains_key("l_bbbb"));
}

#[test]
fn an_unreadable_links_file_is_an_error_and_nothing_is_touched() {
    let f = fixture(FeatureSet::all_on());
    f.write("assets/pasted/old.png", b"png");
    std::fs::create_dir(f.folder.join("links.json")).unwrap();
    assert!(f.core.assets_cleanup_scan(&f.ws).is_err());
    let expected = CleanupScan { unused_links: 0, files: vec!["assets/pasted/old.png".into()], bytes: 3 };
    assert!(f.core.assets_cleanup_apply(&f.ws, &expected).is_err());
    assert!(f.folder.join("links.json").is_dir());
    assert!(f.folder.join("assets/pasted/old.png").exists());
    assert!(f.trashed.0.lock().unwrap().is_empty());
}

#[test]
fn both_commands_need_file_import() {
    let f = fixture(FeatureSet::test_states().into_iter().find(|(n, _)| n == "fileImport-off").unwrap().1);
    let empty = CleanupScan { unused_links: 0, files: vec![], bytes: 0 };
    assert_eq!(f.core.assets_cleanup_scan(&f.ws).unwrap_err().code, "feature_disabled");
    assert_eq!(f.core.assets_cleanup_apply(&f.ws, &empty).unwrap_err().code, "feature_disabled");
}
