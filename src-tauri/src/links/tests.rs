use super::*;
use crate::links::locator::fake::FakeLocator;
use crate::links::testdata::{minimal_pdf, PNG_1X1};

struct Board {
    dir: tempfile::TempDir,
    folder: PathBuf,
}

impl Board {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("board");
        std::fs::create_dir_all(&folder).unwrap();
        Self { folder: folder.canonicalize().unwrap(), dir }
    }

    fn file(&self, name: &str, bytes: &[u8]) -> PathBuf {
        let path = self.dir.path().canonicalize().unwrap().join(name);
        std::fs::write(&path, bytes).unwrap();
        path
    }
}

fn locator() -> FakeLocator {
    FakeLocator { volume: Some("VOL".into()), ..Default::default() }
}

#[cfg_attr(not(target_os = "macos"), ignore = "uses the macOS sips and textutil tools")]
#[test]
fn an_image_is_linked_not_copied_with_a_preview() {
    let b = Board::new();
    let png = b.file("dot.png", PNG_1X1);
    let link = add_path(&b.folder, &png, &locator()).unwrap();
    assert_eq!((link.kind, link.width, link.height, link.status), (LinkKind::Image, Some(1), Some(1), Status::Ok));
    assert_eq!(link.size, PNG_1X1.len() as u64);
    let file = store::load(&b.folder);
    let entry = &file.links[&link.link_id];
    assert_eq!(entry.path, png.to_string_lossy());
    assert!(entry.bookmark.is_some());
    assert_eq!(entry.derived.preview.as_deref(), Some(derive::preview_rel(&link.link_id).as_str()));
    // Nothing but derived files and links.json inside the inkboard: the original is not copied.
    assert!(!b.folder.join("dot.png").exists());
}

#[test]
fn a_pdf_gets_its_text_path() {
    let b = Board::new();
    let pdf = b.file("slides.pdf", &minimal_pdf("Entropy"));
    let link = add_path(&b.folder, &pdf, &locator()).unwrap();
    assert_eq!(link.kind, LinkKind::Pdf);
    assert_eq!(link.text_path, Some(derive::text_rel(&link.link_id)));
    assert_eq!(link.width, None);
}

#[test]
fn the_same_file_twice_reuses_its_link() {
    let b = Board::new();
    let pdf = b.file("slides.pdf", &minimal_pdf("x"));
    let first = add_path(&b.folder, &pdf, &locator()).unwrap();
    let second = add_path(&b.folder, &pdf, &locator()).unwrap();
    assert_eq!(first.link_id, second.link_id);
    assert_eq!(store::load(&b.folder).links.len(), 1);
}

#[test]
fn a_missing_source_is_refused() {
    let b = Board::new();
    let err = add_path(&b.folder, &b.dir.path().join("nope.pdf"), &locator()).unwrap_err();
    assert_eq!(err.code, "not_found");
    let err = add_path(&b.folder, b.dir.path(), &locator()).unwrap_err();
    assert_eq!(err.code, "not_found");
}

#[test]
fn a_record_from_another_inkboard_gets_a_new_id_and_its_own_derived_files() {
    let b = Board::new();
    let pdf = b.file("slides.pdf", &minimal_pdf("x"));
    let other = b.dir.path().join("other");
    std::fs::create_dir_all(&other).unwrap();
    let source = add_path(&other, &pdf, &locator()).unwrap();
    let record = records(&other, std::slice::from_ref(&source.link_id)).remove(0).1;
    let pasted = add_record(&b.folder, &record, &locator()).unwrap();
    assert_eq!(pasted.status, Status::Ok);
    assert!(b.folder.join(pasted.text_path.unwrap()).is_file());
    // Pasting again finds the same file and reuses the target's link.
    assert_eq!(add_record(&b.folder, &record, &locator()).unwrap().link_id, pasted.link_id);
}

#[test]
fn an_unresolved_record_is_stored_as_is_with_its_last_known_size() {
    let b = Board::new();
    let record = LinkRecord {
        name: "scan.png".into(),
        kind: LinkKind::Image,
        path: "/Volumes/USB/scan.png".into(),
        bookmark: None,
        identity: model::Identity { volume_uuid: Some("USB".into()), file_id: 4, size: 5120, mtime: String::new() },
    };
    let link = add_record(&b.folder, &record, &FakeLocator { offline: true, ..locator() }).unwrap();
    assert_eq!((link.status, link.size, link.kind), (Status::Offline, 5120, LinkKind::Image));
    let entry = &store::load(&b.folder).links[&link.link_id];
    assert_eq!(entry.path, record.path);
    assert_eq!(entry.derived, Derived::default());
}

#[test]
fn resolve_reports_deleted_files_and_recovers_restored_ones() {
    let b = Board::new();
    let pdf = b.file("slides.pdf", &minimal_pdf("x"));
    let link = add_path(&b.folder, &pdf, &locator()).unwrap();
    let saved = std::fs::read(&pdf).unwrap();
    std::fs::remove_file(&pdf).unwrap();
    let statuses = resolve_links(&b.folder, None, &locator()).unwrap();
    assert_eq!(statuses[0].status, Status::Missing);
    assert_eq!(statuses[0].link_id.as_deref(), Some(link.link_id.as_str()));
    assert_eq!(store::load(&b.folder).links[&link.link_id].status, Status::Missing);
    std::fs::write(&pdf, saved).unwrap();
    assert_eq!(resolve_links(&b.folder, Some(&[link.link_id]), &locator()).unwrap()[0].status, Status::Ok);
}

#[test]
fn resolve_skips_unknown_ids() {
    let b = Board::new();
    assert!(resolve_links(&b.folder, Some(&["l_ffff".into()]), &locator()).unwrap().is_empty());
}

#[test]
fn a_changed_file_gets_new_derived_text() {
    let b = Board::new();
    let pdf = b.file("slides.pdf", &minimal_pdf("Before"));
    let link = add_path(&b.folder, &pdf, &locator()).unwrap();
    std::fs::write(&pdf, minimal_pdf("After the edit")).unwrap();
    resolve_links(&b.folder, None, &locator()).unwrap();
    let text = std::fs::read_to_string(b.folder.join(link.text_path.unwrap())).unwrap();
    assert!(text.contains("After the edit"), "{text}");
}

#[test]
fn relocate_accepts_the_same_kind_only() {
    let b = Board::new();
    let pdf = b.file("slides.pdf", &minimal_pdf("x"));
    let link = add_path(&b.folder, &pdf, &locator()).unwrap();
    std::fs::remove_file(&pdf).unwrap();
    let png = b.file("dot.png", PNG_1X1);
    let err = relocate(&b.folder, &link.link_id, &png, &locator()).unwrap_err();
    assert_eq!((err.code.as_str(), err.message.as_str()), ("invalid_input", "Pick a document to replace this item"));
    let replacement = b.file("slides-v2.pdf", &minimal_pdf("y"));
    let status = relocate(&b.folder, &link.link_id, &replacement, &locator()).unwrap();
    assert_eq!(status.status, Status::Ok);
    assert_eq!(status.name.as_deref(), Some("slides-v2.pdf"));
    assert_eq!(original_path(&b.folder, &link.link_id).unwrap().0, replacement);
}

#[test]
fn a_relocated_image_reports_its_natural_size() {
    let b = Board::new();
    let png = b.file("dot.png", PNG_1X1);
    let link = add_path(&b.folder, &png, &locator()).unwrap();
    std::fs::remove_file(&png).unwrap();
    let status = relocate(&b.folder, &link.link_id, &b.file("dot-2.png", PNG_1X1), &locator()).unwrap();
    assert_eq!((status.kind, status.width, status.height), (Some(LinkKind::Image), Some(1), Some(1)));
}

#[test]
fn a_replacement_of_the_other_kind_is_refused_before_it_is_linked() {
    let b = Board::new();
    let png = b.file("dot.png", PNG_1X1);
    let err = add_replacement(&b.folder, &png, LinkKind::Pdf, &locator()).unwrap_err();
    assert_eq!(err.message, "Pick a document to replace this item");
    assert!(store::load(&b.folder).links.is_empty());
    let link = add_replacement(&b.folder, &png, LinkKind::Image, &locator()).unwrap();
    assert_eq!(link.kind, LinkKind::Image);
}

#[test]
fn unreferenced_entries_are_never_pruned() {
    let b = Board::new();
    let first = add_path(&b.folder, &b.file("a.pdf", &minimal_pdf("a")), &locator()).unwrap();
    add_path(&b.folder, &b.file("b.pdf", &minimal_pdf("b")), &locator()).unwrap();
    resolve_links(&b.folder, Some(&[first.link_id]), &locator()).unwrap();
    assert_eq!(store::load(&b.folder).links.len(), 2);
}

#[test]
fn files_over_200_mb_get_no_derived_files_and_are_not_served() {
    let b = Board::new();
    let png = b.file("huge.png", PNG_1X1);
    std::fs::OpenOptions::new().write(true).open(&png).unwrap().set_len(derive::MAX_LINKED_BYTES + 1).unwrap();
    let link = add_path(&b.folder, &png, &locator()).unwrap();
    assert_eq!((link.kind, link.width, link.size), (LinkKind::Image, None, derive::MAX_LINKED_BYTES + 1));
    assert_eq!(store::load(&b.folder).links[&link.link_id].derived, Derived::default());
    assert_eq!(servable_image(&b.folder, &link.link_id), None);
}

#[test]
fn edited_entries_that_are_relative_or_folders_are_not_served() {
    let b = Board::new();
    let png = b.file("dot.png", PNG_1X1);
    let link = add_path(&b.folder, &png, &locator()).unwrap();
    for forged in ["dot.png", b.dir.path().to_str().unwrap()] {
        let mut file = store::load(&b.folder);
        let entry = file.links.get_mut(&link.link_id).unwrap();
        entry.path = forged.into();
        entry.derived = Derived::default();
        store::save(&b.folder, &file).unwrap();
        assert_eq!(servable_image(&b.folder, &link.link_id), None, "{forged}");
    }
}

fn word_file(b: &Board, name: &str, format: &str) -> PathBuf {
    let html = b.file(&format!("{name}.html"), b"<html><body><h1>Carnot</h1><p>Heat engines</p></body></html>");
    let out = html.with_extension(format);
    let made = std::process::Command::new("/usr/bin/textutil")
        .args(["-convert", format])
        .arg(&html)
        .arg("-output")
        .arg(&out)
        .status();
    assert!(made.unwrap().success());
    out
}

#[cfg_attr(not(target_os = "macos"), ignore = "uses the macOS sips and textutil tools")]
#[test]
fn a_word_document_source_is_its_own_bytes_and_is_never_changed() {
    let b = Board::new();
    let docx = word_file(&b, "essay", "docx");
    let before = std::fs::read(&docx).unwrap();
    let link = add_path(&b.folder, &docx, &locator()).unwrap();
    assert_eq!(word_source(&b.folder, &link.link_id).unwrap(), before);
    assert_eq!(std::fs::read(&docx).unwrap(), before);
    let entry = &store::load(&b.folder).links[&link.link_id];
    assert_eq!(entry.derived.pages.as_deref(), Some(derive::pages_rel(&link.link_id).as_str()));
}

#[cfg_attr(not(target_os = "macos"), ignore = "uses the macOS sips and textutil tools")]
#[test]
fn a_word_link_from_before_pages_gets_its_pages_drawn() {
    let b = Board::new();
    let docx = word_file(&b, "older", "docx");
    let link = add_path(&b.folder, &docx, &locator()).unwrap();
    let mut file = store::load(&b.folder);
    let pages = file.links.get_mut(&link.link_id).unwrap().derived.pages.take().unwrap();
    std::fs::remove_file(b.folder.join(pages)).unwrap();
    store::save(&b.folder, &file).unwrap();
    assert_eq!(servable_document(&b.folder, &link.link_id), None);
    resolve_links(&b.folder, None, &locator()).unwrap();
    assert!(servable_document(&b.folder, &link.link_id).is_some());
}

#[cfg_attr(not(target_os = "macos"), ignore = "uses the macOS sips and textutil tools")]
#[test]
fn an_undrawable_word_document_is_drawn_again_only_when_it_changes() {
    let b = Board::new();
    let broken = b.file("broken.docx", b"PK\x03\x04 not really a zip");
    let link = add_path(&b.folder, &broken, &locator()).unwrap();
    assert_eq!(link.kind, LinkKind::Docx);
    let entry = store::load(&b.folder).links[&link.link_id].clone();
    assert!(entry.derived.pages_failed);
    assert!(!missing_derived(&b.folder, &entry));
    assert_eq!(servable_document(&b.folder, &link.link_id), None);

    let drawable = word_file(&b, "fixed", "docx");
    std::fs::copy(&drawable, &broken).unwrap();
    resolve_links(&b.folder, None, &locator()).unwrap();
    let entry = &store::load(&b.folder).links[&link.link_id];
    assert!(!entry.derived.pages_failed);
    assert!(servable_document(&b.folder, &link.link_id).is_some());
}

#[cfg_attr(not(target_os = "macos"), ignore = "uses the macOS sips and textutil tools")]
#[test]
fn a_word_97_document_source_is_converted_to_docx() {
    let b = Board::new();
    let doc = word_file(&b, "old", "doc");
    let link = add_path(&b.folder, &doc, &locator()).unwrap();
    assert_eq!(link.kind, LinkKind::Docx);
    assert!(word_source(&b.folder, &link.link_id).unwrap().starts_with(b"PK\x03\x04"));
    assert!(servable_document(&b.folder, &link.link_id).is_some());
}

#[test]
fn only_a_word_document_has_a_source() {
    let b = Board::new();
    let pdf = b.file("a.pdf", &minimal_pdf("x"));
    let link = add_path(&b.folder, &pdf, &locator()).unwrap();
    assert_eq!(word_source(&b.folder, &link.link_id).unwrap_err().code, "invalid_input");
    assert_eq!(word_source(&b.folder, "l_ffff").unwrap_err().code, "not_found");
}

#[cfg_attr(not(target_os = "macos"), ignore = "uses the macOS sips and textutil tools")]
#[test]
fn a_deleted_word_document_has_no_source_but_keeps_its_pages() {
    let b = Board::new();
    let docx = word_file(&b, "gone", "docx");
    let link = add_path(&b.folder, &docx, &locator()).unwrap();
    std::fs::remove_file(&docx).unwrap();
    assert_eq!(word_source(&b.folder, &link.link_id).unwrap_err().code, "not_found");
}

#[test]
fn an_unreadable_links_file_is_never_overwritten_by_a_mutator() {
    let b = Board::new();
    let pdf = b.file("slides.pdf", &minimal_pdf("x"));
    // A directory where links.json should be: reading fails with something other than NotFound.
    std::fs::create_dir(b.folder.join(store::LINKS_FILE)).unwrap();
    assert!(add_path(&b.folder, &pdf, &locator()).is_err());
    assert!(resolve_links(&b.folder, None, &locator()).is_err());
    assert!(b.folder.join(store::LINKS_FILE).is_dir());
}

#[test]
fn a_corrupt_links_file_is_kept_aside_when_a_mutator_runs() {
    let b = Board::new();
    let pdf = b.file("slides.pdf", &minimal_pdf("x"));
    std::fs::write(b.folder.join(store::LINKS_FILE), b"{nope").unwrap();
    add_path(&b.folder, &pdf, &locator()).unwrap();
    let kept: Vec<_> = std::fs::read_dir(&b.folder)
        .unwrap()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_name().to_string_lossy().starts_with("links.corrupt-"))
        .collect();
    assert_eq!(kept.len(), 1);
    assert_eq!(std::fs::read(kept[0].path()).unwrap(), b"{nope");
}
