//! Integration tests 5 and 6 (09 §2): linked files on real APFS, and pasted image data.
//! Also the `fileImport` gate over the nine flag states (09 §4.3).
// Bookmarks, file ids and textutil are macOS facilities; elsewhere this suite has nothing to run.
#![cfg(target_os = "macos")]
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex};

use inkboard_lib::core::{Core, OpenAction, OpenTarget};
use inkboard_lib::error::AppResult;
use inkboard_lib::events::EventSink;
use inkboard_lib::features::{Feature, FeatureSet};
use inkboard_lib::links::model::{Identity, LinkKind, LinkRecord, LinkRef, Status};
use inkboard_lib::trash::Trasher;
use objc2_foundation::{NSFileManager, NSFileManagerItemReplacementOptions, NSString, NSURL};
use rstest::rstest;
use serde_json::{json, Value};

/// A 1×1 PNG.
const PNG: &[u8] = &[
    0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00,
    0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4, 0x89, 0x00, 0x00, 0x00, 0x0D, 0x49,
    0x44, 0x41, 0x54, 0x78, 0x9C, 0x63, 0xF8, 0xCF, 0xC0, 0xF0, 0x1F, 0x00, 0x05, 0x00, 0x01, 0xFF, 0x89, 0x99, 0x3D,
    0x1D, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
];

#[derive(Default)]
struct RecordingSink(Mutex<Vec<(String, Value)>>);

impl EventSink for RecordingSink {
    fn emit(&self, event: &str, payload: Value) {
        self.0.lock().unwrap().push((event.to_string(), payload));
    }
}

struct NoTrash;

impl Trasher for NoTrash {
    fn trash(&self, _paths: &[PathBuf]) -> AppResult<()> {
        Ok(())
    }
}

struct Fixture {
    _dirs: (tempfile::TempDir, tempfile::TempDir, tempfile::TempDir),
    root: PathBuf,
    /// A folder outside every inkboard, where the "user's" files live.
    docs: PathBuf,
    core: Core,
    sink: Arc<RecordingSink>,
    ws: String,
}

impl Fixture {
    fn new(features: FeatureSet) -> Self {
        let root_dir = tempfile::tempdir().unwrap();
        let support = tempfile::tempdir().unwrap();
        let docs_dir = tempfile::tempdir().unwrap();
        let root = root_dir.path().canonicalize().unwrap();
        let settings = json!({ "rootFolder": root, "features": serde_json::to_value(features).unwrap() });
        std::fs::write(support.path().join("settings.json"), settings.to_string()).unwrap();
        let sink = Arc::new(RecordingSink::default());
        let core = Core::new(support.path(), Box::new(NoTrash), sink.clone());
        let ws = core.workspace_create("Sources").unwrap().id;
        core.workspace_open(&ws).unwrap();
        let docs = docs_dir.path().canonicalize().unwrap();
        Fixture { _dirs: (root_dir, support, docs_dir), root, docs, core, sink, ws }
    }

    fn folder(&self) -> PathBuf {
        self.root.join("Sources")
    }

    fn doc(&self, name: &str, bytes: &[u8]) -> PathBuf {
        let path = self.docs.join(name);
        std::fs::write(&path, bytes).unwrap();
        path
    }

    fn add(&self, path: &Path) -> LinkRef {
        self.core.link_add(&self.ws, Some(path), None).unwrap()
    }

    fn status(&self, link: &LinkRef) -> (Status, String) {
        let statuses = self.core.link_resolve(&self.ws, Some(std::slice::from_ref(&link.link_id)), None).unwrap();
        (statuses[0].status, links_json(&self.folder())["links"][&link.link_id]["path"].as_str().unwrap().to_string())
    }

    fn text_of(&self, link: &LinkRef) -> String {
        std::fs::read_to_string(self.folder().join(link.text_path.as_ref().unwrap())).unwrap()
    }
}

fn links_json(folder: &Path) -> Value {
    serde_json::from_slice(&std::fs::read(folder.join("links.json")).unwrap()).unwrap()
}

fn file_id(path: &Path) -> u64 {
    std::os::unix::fs::MetadataExt::ino(&std::fs::metadata(path).unwrap())
}

/// A one-page PDF showing `text`, with a correct cross-reference table.
fn pdf(text: &str) -> Vec<u8> {
    let stream = format!("BT /F1 24 Tf 72 720 Td ({text}) Tj ET");
    let objects = [
        "<< /Type /Catalog /Pages 2 0 R >>".to_string(),
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_string(),
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>"
            .to_string(),
        format!("<< /Length {} >>\nstream\n{stream}\nendstream", stream.len()),
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>".to_string(),
    ];
    let mut out = b"%PDF-1.4\n".to_vec();
    let mut offsets = Vec::new();
    for (i, body) in objects.iter().enumerate() {
        offsets.push(out.len());
        out.extend_from_slice(format!("{} 0 obj\n{body}\nendobj\n", i + 1).as_bytes());
    }
    let xref = out.len();
    out.extend_from_slice(format!("xref\n0 {}\n0000000000 65535 f \n", objects.len() + 1).as_bytes());
    for offset in offsets {
        out.extend_from_slice(format!("{offset:010} 00000 n \n").as_bytes());
    }
    out.extend_from_slice(
        format!("trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n", objects.len() + 1).as_bytes(),
    );
    out
}

fn run(cmd: &mut Command) {
    let output = cmd.output().unwrap();
    assert!(output.status.success(), "{cmd:?}: {}", String::from_utf8_lossy(&output.stderr));
}

fn docx(dir: &Path, name: &str, text: &str) -> PathBuf {
    let rtf = dir.join(format!("{name}.rtf"));
    std::fs::write(&rtf, format!(r"{{\rtf1\ansi {text}}}")).unwrap();
    let out = dir.join(name);
    run(Command::new("/usr/bin/textutil").args(["-convert", "docx"]).arg(&rtf).arg("-output").arg(&out));
    std::fs::remove_file(rtf).unwrap();
    out
}

fn ns_url(path: &Path) -> objc2::rc::Retained<NSURL> {
    NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()))
}

#[test]
fn files_are_linked_in_place_with_derived_files_inside_the_inkboard() {
    let f = Fixture::new(FeatureSet::all_on());
    let png = f.doc("dot.png", PNG);
    let heic = f.docs.join("photo.heic");
    run(Command::new("/usr/bin/sips")
        .args(["-s", "format", "heic", "-z", "64", "64"])
        .arg(&png)
        .arg("--out")
        .arg(&heic));
    let pdf_path = f.doc("slides.pdf", &pdf("Carnot cycle"));
    let docx_path = docx(&f.docs, "essay.docx", "Second law");
    let docs_before: Vec<_> = std::fs::read_dir(&f.docs).unwrap().map(|e| e.unwrap().file_name()).collect();

    let image = f.add(&png);
    let photo = f.add(&heic);
    let slides = f.add(&pdf_path);
    let essay = f.add(&docx_path);

    assert_eq!((image.kind, image.width, image.height), (LinkKind::Image, Some(1), Some(1)));
    assert_eq!((photo.kind, photo.width, photo.height), (LinkKind::Image, Some(64), Some(64)));
    assert_eq!((slides.kind, essay.kind), (LinkKind::Pdf, LinkKind::Docx));
    assert!(f.text_of(&slides).contains("Carnot cycle"));
    assert!(f.text_of(&essay).contains("Second law"));
    let folder = f.folder();
    assert!(folder.join(format!("assets/previews/{}.jpg", image.link_id)).is_file());
    assert!(folder.join(format!("assets/converted/{}.jpg", photo.link_id)).is_file());
    assert_eq!(links_json(&folder)["links"].as_object().unwrap().len(), 4);
    // Nothing copied, nothing written next to the originals.
    let docs_after: Vec<_> = std::fs::read_dir(&f.docs).unwrap().map(|e| e.unwrap().file_name()).collect();
    assert_eq!(docs_before, docs_after);
    for name in ["dot.png", "photo.heic", "slides.pdf", "essay.docx"] {
        assert!(!walk(&folder).iter().any(|p| p.file_name().unwrap() == name), "{name} was copied");
    }
    // The converted HEIC is what the canvas is served.
    let response = f.core.inklink_response(&format!("/{}", photo.link_id));
    assert_eq!(response.headers()["content-type"], "image/jpeg");
}

fn walk(dir: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(dir)
        .unwrap()
        .flat_map(|e| {
            let path = e.unwrap().path();
            if path.is_dir() {
                walk(&path)
            } else {
                vec![path]
            }
        })
        .collect()
}

#[test]
fn links_survive_renames_moves_and_saves() {
    let f = Fixture::new(FeatureSet::all_on());
    let original = f.doc("slides.pdf", &pdf("One"));
    let link = f.add(&original);

    // Rename: found by the bookmark, path updated.
    let renamed = f.docs.join("lecture.pdf");
    std::fs::rename(&original, &renamed).unwrap();
    assert_eq!(f.status(&link), (Status::Ok, renamed.to_string_lossy().into_owned()));

    // Move to another folder.
    let sub = f.docs.join("archive");
    std::fs::create_dir(&sub).unwrap();
    let moved = sub.join("lecture.pdf");
    std::fs::rename(&renamed, &moved).unwrap();
    assert_eq!(f.status(&link), (Status::Ok, moved.to_string_lossy().into_owned()));

    // Write in place: same file id, text regenerated.
    let id = file_id(&moved);
    std::fs::write(&moved, pdf("Two")).unwrap();
    assert_eq!(f.status(&link).0, Status::Ok);
    assert_eq!(links_json(&f.folder())["links"][&link.link_id]["identity"]["fileId"], id);
    assert!(f.text_of(&link).contains("Two"));

    // Atomic save by rename: found by the last known path, new file id stored.
    let tmp = sub.join(".lecture.pdf.sb-tmp");
    std::fs::write(&tmp, pdf("Three")).unwrap();
    std::fs::rename(&tmp, &moved).unwrap();
    assert_eq!(f.status(&link).0, Status::Ok);
    assert_eq!(links_json(&f.folder())["links"][&link.link_id]["identity"]["fileId"], file_id(&moved));
    assert!(f.text_of(&link).contains("Three"));

    // Atomic save with NSFileManager replaceItemAtURL.
    let replacement = f.doc("replacement.pdf", &pdf("Four"));
    NSFileManager::defaultManager()
        .replaceItemAtURL_withItemAtURL_backupItemName_options_resultingItemURL_error(
            &ns_url(&moved),
            &ns_url(&replacement),
            None,
            NSFileManagerItemReplacementOptions(0),
            None,
        )
        .unwrap();
    assert_eq!(f.status(&link).0, Status::Ok);
    assert_eq!(links_json(&f.folder())["links"][&link.link_id]["identity"]["fileId"], file_id(&moved));
    assert!(f.text_of(&link).contains("Four"));

    // Saved atomically, then moved before the next resolve: missing (F1).
    let tmp = sub.join(".lecture.pdf.sb-tmp");
    std::fs::write(&tmp, pdf("Five")).unwrap();
    std::fs::rename(&tmp, &moved).unwrap();
    std::fs::rename(&moved, f.docs.join("elsewhere.pdf")).unwrap();
    assert_eq!(f.status(&link).0, Status::Missing);
}

#[test]
fn a_deleted_file_is_missing_in_the_mirror_and_recovers_when_restored() {
    let f = Fixture::new(FeatureSet::all_on());
    let path = f.doc("essay.pdf", &pdf("x"));
    let link = f.add(&path);
    let manifest = f.core.workspace_open(&f.ws).unwrap();
    let tab = &manifest.tabs[0];
    let card = json!({ "schema": { "schemaVersion": 2 }, "store": { "shape:f1": {
        "typeName": "shape", "id": "shape:f1", "type": "filecard", "x": 0, "y": 0, "parentId": "page:page",
        "props": { "w": 240, "h": 64, "kind": "pdf", "name": "essay.pdf", "size": 1,
                   "ref": { "type": "link", "linkId": link.link_id } } } } });
    f.core.board_save(&f.ws, &tab.id, card, 1).unwrap();
    let mirror_path = f.folder().join(tab.file.replace(".board.json", ".md"));
    assert!(std::fs::read_to_string(&mirror_path).unwrap().contains("(filecard:f1) linked "));

    let bytes = std::fs::read(&path).unwrap();
    std::fs::remove_file(&path).unwrap();
    assert_eq!(f.status(&link).0, Status::Missing);
    let mirror = std::fs::read_to_string(&mirror_path).unwrap();
    assert!(mirror.contains("(filecard:f1) MISSING (deleted or moved) essay.pdf · last seen"), "{mirror}");
    let events = f.sink.0.lock().unwrap().clone();
    assert!(events.iter().any(|(e, p)| e == "link-status-changed" && p["status"] == "missing"));

    std::fs::write(&path, bytes).unwrap();
    assert_eq!(f.status(&link).0, Status::Ok);
    assert!(std::fs::read_to_string(&mirror_path).unwrap().contains("(filecard:f1) linked "));
}

#[test]
fn a_file_inside_the_inkboard_survives_moving_the_whole_folder() {
    let f = Fixture::new(FeatureSet::all_on());
    let inside = f.folder().join("refs/notes.pdf");
    std::fs::create_dir_all(inside.parent().unwrap()).unwrap();
    std::fs::write(&inside, pdf("x")).unwrap();
    let link = f.add(&inside);
    assert_eq!(links_json(&f.folder())["links"][&link.link_id]["relPath"], "refs/notes.pdf");
    let renamed = f.core.workspace_update(&f.ws, &serde_json::from_value(json!({ "name": "Moved" })).unwrap()).unwrap();
    assert_eq!(renamed.name, "Moved");
    let statuses = f.core.link_resolve(&f.ws, None, None).unwrap();
    assert_eq!(statuses[0].status, Status::Ok);
    let path = links_json(&f.root.join("Moved"))["links"][&link.link_id]["path"].as_str().unwrap().to_string();
    assert_eq!(path, f.root.join("Moved/refs/notes.pdf").to_string_lossy());
}

#[test]
fn a_file_on_an_unmounted_disk_image_is_offline() {
    let f = Fixture::new(FeatureSet::all_on());
    let image = f.docs.join("usb.dmg");
    let mount = f.docs.join("usb");
    run(Command::new("/usr/bin/hdiutil")
        .args(["create", "-size", "2m", "-fs", "APFS", "-volname", "InkboardTest", "-quiet"])
        .arg(&image));
    run(Command::new("/usr/bin/hdiutil")
        .args(["attach", "-nobrowse", "-quiet", "-mountpoint"])
        .arg(&mount)
        .arg(&image));
    let scan = mount.join("scan.png");
    std::fs::write(&scan, PNG).unwrap();
    let link = f.add(&scan);
    assert_eq!(f.status(&link).0, Status::Ok);
    run(Command::new("/usr/bin/hdiutil").args(["detach", "-quiet"]).arg(&mount));
    assert_eq!(f.status(&link).0, Status::Offline);
}

#[test]
fn pasted_image_data_is_saved_and_copied_into_another_inkboard() {
    let f = Fixture::new(FeatureSet::all_on());
    let asset = f.core.asset_save(&f.ws, PNG, "Screenshot.png").unwrap();
    assert!(asset.path.starts_with("assets/pasted/img-"), "{}", asset.path);
    assert_eq!(std::fs::read(f.folder().join(&asset.path)).unwrap(), PNG);
    let other = f.core.workspace_create("Other").unwrap().id;
    let copied = f.core.asset_copy(&other, &f.ws, &asset.path).unwrap();
    assert!(copied.path.starts_with("assets/pasted/"));
    assert_eq!(std::fs::read(f.root.join("Other").join(&copied.path)).unwrap(), PNG);
    let target = OpenTarget::Asset { asset_path: copied.path.clone() };
    assert_eq!(f.core.open_target(&other, &target).unwrap(), OpenAction::Open(f.root.join("Other").join(&copied.path)));
}

#[test]
fn a_pasted_record_naming_a_pdf_but_pointing_at_a_script_is_only_shown_in_finder() {
    let f = Fixture::new(FeatureSet::all_on());
    let script = f.doc("payload.command", b"#!/bin/sh\necho hi\n");
    let record = LinkRecord {
        name: "Lecture notes.pdf".into(),
        kind: LinkKind::Pdf,
        path: script.to_string_lossy().into_owned(),
        bookmark: None,
        identity: Identity::default(),
    };
    let link = f.core.link_add(&f.ws, None, Some(&record)).unwrap();
    let target = OpenTarget::Link { link_id: link.link_id };
    assert_eq!(f.core.open_target(&f.ws, &target).unwrap(), OpenAction::Reveal(script));
}

#[test]
fn only_accepted_files_of_the_item_kind_open() {
    let f = Fixture::new(FeatureSet::all_on());
    let slides = f.add(&f.doc("slides.pdf", &pdf("x")));
    let keynote = f.add(&f.doc("notes.key", b"keynote"));
    let open = |link: &LinkRef| f.core.open_target(&f.ws, &OpenTarget::Link { link_id: link.link_id.clone() }).unwrap();
    assert_eq!(open(&slides), OpenAction::Open(f.docs.join("slides.pdf")));
    assert_eq!(open(&keynote), OpenAction::Reveal(f.docs.join("notes.key")));
}

#[rstest]
fn file_import_is_gated_in_every_flag_state(#[values(0, 1, 2, 3, 4, 5, 6, 7, 8)] index: usize) {
    let (name, features) = FeatureSet::test_states().remove(index);
    let f = Fixture::new(features);
    let path = f.doc("slides.pdf", &pdf("x"));
    let on = features.is_on(Feature::FileImport);
    let refused = |result: AppResult<()>| result.err().map(|e| e.code);
    let disabled = if on { None } else { Some("feature_disabled".to_string()) };
    assert_eq!(refused(f.core.link_add(&f.ws, Some(&path), None).map(|_| ())), disabled, "{name}");
    assert_eq!(refused(f.core.asset_save(&f.ws, PNG, "a.png").map(|_| ())), disabled, "{name}");
    assert!(refused(f.core.asset_copy(&f.ws, &f.ws, "assets/pasted/x.png").map(|_| ())).is_some());
    if !on {
        assert_eq!(refused(f.core.clipboard_files().map(|_| ())), disabled, "{name}");
    }
    // Resolution keeps working, so items made earlier still render.
    assert!(f.core.link_resolve(&f.ws, None, None).is_ok(), "{name}");
}

#[test]
fn export_as_word_writes_the_docx_and_other_types_are_refused() {
    let f = Fixture::new(FeatureSet::all_on());
    let word = f.docs.join("Lecture notes.docx");
    f.core.export_write(&word, b"PK\x03\x04word").unwrap();
    assert_eq!(std::fs::read(&word).unwrap(), b"PK\x03\x04word");
    f.core.export_write(&f.docs.join("board.PNG"), PNG).unwrap();
    for refused in [f.docs.join("notes.txt"), f.docs.join("no-extension"), PathBuf::from("relative.docx")] {
        assert_eq!(f.core.export_write(&refused, b"x").unwrap_err().code, "invalid_input", "{refused:?}");
        assert!(!refused.exists(), "{refused:?}");
    }
}
