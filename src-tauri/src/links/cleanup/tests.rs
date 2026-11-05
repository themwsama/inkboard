use std::path::PathBuf;

use serde_json::{json, Value};

use super::*;
use crate::board::BoardFile;
use crate::links::model::{Derived, Identity, LinkKind, Status};

pub struct Inkboard {
    _root: tempfile::TempDir,
    pub folder: PathBuf,
    pub manifest: WorkspaceManifest,
}

impl Inkboard {
    pub fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        let (folder, manifest) = crate::workspace::create(root.path(), "Clean").unwrap();
        Self { _root: root, folder, manifest }
    }

    pub fn write(&self, rel: &str, bytes: &[u8]) {
        let path = self.folder.join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, bytes).unwrap();
    }

    /// Replaces a tab's board with these tldraw records.
    pub fn board(&self, tab: usize, records: Vec<Value>) {
        let store: serde_json::Map<String, Value> =
            records.into_iter().map(|r| (r["id"].as_str().unwrap().to_string(), r)).collect();
        let snapshot = json!({ "schema": {}, "store": store });
        let tab = &self.manifest.tabs[tab];
        let board = BoardFile::with_snapshot(&tab.id, 1, snapshot);
        std::fs::write(self.folder.join(&tab.file), serde_json::to_vec(&board).unwrap()).unwrap();
    }

    pub fn links(&self, entries: &[(&str, Derived)]) {
        let mut file = LinksFile::default();
        for (id, derived) in entries {
            file.links.insert((*id).to_string(), entry(derived.clone(), "/Users/me/a.pdf"));
        }
        store::save(&self.folder, &file).unwrap();
    }

    pub fn run(&self) -> Plan {
        scan(&self.folder, &self.manifest).unwrap()
    }
}

pub fn entry(derived: Derived, path: &str) -> LinkEntry {
    LinkEntry {
        name: "a.pdf".into(),
        kind: LinkKind::Pdf,
        path: path.into(),
        rel_path: None,
        bookmark: None,
        identity: Identity::default(),
        derived,
        status: Status::Ok,
        added_at: String::new(),
        resolved_at: String::new(),
    }
}

pub fn text_of(id: &str) -> Derived {
    Derived {
        text: Some(format!("assets/text/{id}.txt")),
        preview: Some(format!("assets/previews/{id}.jpg")),
        ..Default::default()
    }
}

pub fn card(shape: &str, link: &str) -> Value {
    json!({"id": shape, "typeName": "shape", "type": "filecard", "props": {"ref": {"type": "link", "linkId": link}}})
}

pub fn put_derived(b: &Inkboard, id: &str, size: usize) {
    b.write(&format!("assets/text/{id}.txt"), &vec![b'x'; size]);
    b.write(&format!("assets/previews/{id}.jpg"), &vec![b'y'; size]);
}

#[test]
fn an_unreferenced_link_and_its_derived_files_are_found() {
    let b = Inkboard::new();
    b.links(&[("l_aaaa", text_of("l_aaaa")), ("l_bbbb", text_of("l_bbbb"))]);
    put_derived(&b, "l_aaaa", 10);
    put_derived(&b, "l_bbbb", 5);
    b.board(0, vec![card("shape:1", "l_aaaa")]);
    let plan = b.run();
    assert_eq!(plan.link_ids, ["l_bbbb"]);
    assert_eq!(plan.scan.unused_links, 1);
    assert_eq!(plan.scan.files, ["assets/previews/l_bbbb.jpg", "assets/text/l_bbbb.txt"]);
    assert_eq!(plan.scan.bytes, 10);
}

#[test]
fn referenced_links_and_files_are_kept() {
    let b = Inkboard::new();
    b.links(&[("l_aaaa", text_of("l_aaaa")), ("l_cccc", Derived::default())]);
    put_derived(&b, "l_aaaa", 3);
    b.write("assets/pasted/img-1.png", b"png");
    b.write("assets/pasted/img-2.png", b"png");
    b.write("assets/pasted/img-3.png", b"png");
    let image = |shape: &str, asset: &str| json!({"id": shape, "typeName": "shape", "type": "image", "props": {"assetId": asset}});
    let asset = |id: &str, src: &str, meta: Value| json!({"id": id, "typeName": "asset", "type": "image", "props": {"src": src}, "meta": meta});
    b.board(
        0,
        vec![
            card("shape:1", "l_aaaa"),
            image("shape:2", "asset:a"),
            asset("asset:a", "asset://assets/pasted/img-1.png", json!({})),
            image("shape:3", "asset:b"),
            asset("asset:b", "asset://link/l_cccc", json!({})),
            // An asset record no item uses does not keep its file.
            asset("asset:orphan", "asset://assets/pasted/img-3.png", json!({})),
            json!({"id": "shape:4", "typeName": "shape", "type": "filecard",
                "props": {"ref": {"type": "asset", "path": "assets/pasted/img-2.png"}}}),
        ],
    );
    let plan = b.run();
    assert_eq!(plan.scan.files, ["assets/pasted/img-3.png"]);
    assert!(plan.link_ids.is_empty());
}

#[test]
fn every_tab_counts_not_only_the_first() {
    let mut b = Inkboard::new();
    let second = crate::workspace::manifest::TabMeta {
        id: "t_second".into(),
        title: "Second".into(),
        file: "tabs/second.board.json".into(),
    };
    b.manifest.tabs.push(second);
    b.links(&[("l_aaaa", Derived::default())]);
    b.board(0, vec![]);
    b.board(1, vec![card("shape:1", "l_aaaa")]);
    assert!(b.run().scan.is_empty());
}

#[test]
fn only_files_under_assets_are_ever_listed() {
    let b = Inkboard::new();
    b.write("assets/pasted/old.png", b"x");
    b.write("assets/.DS_Store", b"x");
    b.write("videos/dQw4w9WgXcQ/frames/00-00-01.jpg", b"x");
    b.write("notes.md", b"x");
    b.write(".inkboard/state.json", b"x");
    b.board(0, vec![]);
    let plan = b.run();
    assert_eq!(plan.scan.files, ["assets/pasted/old.png"]);
}

#[test]
fn a_linked_original_inside_assets_is_never_listed() {
    let b = Inkboard::new();
    let original = b.folder.join("assets/mine/paper.pdf");
    b.write("assets/mine/paper.pdf", b"pdf");
    let mut file = LinksFile::default();
    file.links.insert("l_aaaa".into(), entry(Derived::default(), &original.to_string_lossy()));
    store::save(&b.folder, &file).unwrap();
    b.board(0, vec![]);
    let plan = b.run();
    assert_eq!(plan.link_ids, ["l_aaaa"]);
    assert!(plan.scan.files.is_empty());
}

#[test]
fn an_unreadable_tab_fails_the_scan() {
    let b = Inkboard::new();
    b.write(&b.manifest.tabs[0].file, b"{nope");
    assert_eq!(scan(&b.folder, &b.manifest).err().unwrap().code, "corrupt");
    assert!(b.folder.join(&b.manifest.tabs[0].file).exists());
}
