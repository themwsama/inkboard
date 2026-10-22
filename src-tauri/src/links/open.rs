//! Which files `asset_open` hands to their default macOS app (07 §1). Only an importable type
//! whose bytes, extension and item kind agree is opened; anything else is shown in Finder.
use std::os::unix::fs::PermissionsExt;
use std::path::Path;

use super::model::LinkKind;
use super::sniff::sniff;

const IMAGE_EXTENSIONS: [&str; 6] = ["png", "jpg", "jpeg", "gif", "webp", "heic"];
const DOCUMENT_EXTENSIONS: [&str; 2] = ["docx", "doc"];
const ANY_EXECUTE: u32 = 0o111;

/// True when `path` is a plain, non-executable file whose sniffed type is an accepted type, whose
/// extension names that type, and which matches `kind` when the item has one.
pub fn is_openable(path: &Path, kind: Option<LinkKind>) -> bool {
    let Ok(meta) = std::fs::symlink_metadata(path) else {
        return false;
    };
    if !meta.is_file() || meta.permissions().mode() & ANY_EXECUTE != 0 {
        return false;
    }
    let Some(ext) = path.extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase) else {
        return false;
    };
    let Ok(sniffed) = sniff(path) else {
        return false;
    };
    let extension_fits = match sniffed.kind {
        LinkKind::Image => IMAGE_EXTENSIONS.contains(&ext.as_str()),
        LinkKind::Pdf => ext == "pdf",
        LinkKind::Docx => DOCUMENT_EXTENSIONS.contains(&ext.as_str()),
        LinkKind::Other => false,
    };
    extension_fits && kind.is_none_or(|k| k == sniffed.kind)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::links::testdata::{minimal_pdf, PNG_1X1};

    fn write(dir: &Path, name: &str, bytes: &[u8], mode: u32) -> std::path::PathBuf {
        let path = dir.join(name);
        std::fs::write(&path, bytes).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(mode)).unwrap();
        path
    }

    #[test]
    fn an_accepted_file_of_the_item_kind_opens() {
        let dir = tempfile::tempdir().unwrap();
        let pdf = write(dir.path(), "slides.PDF", &minimal_pdf("x"), 0o644);
        let png = write(dir.path(), "dot.png", PNG_1X1, 0o644);
        assert!(is_openable(&pdf, Some(LinkKind::Pdf)));
        assert!(is_openable(&png, Some(LinkKind::Image)));
        assert!(is_openable(&png, None));
    }

    #[test]
    fn scripts_executables_and_bundles_never_open() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let script = write(d, "payload.command", b"#!/bin/sh\necho hi\n", 0o644);
        let shell = write(d, "run.sh", b"echo hi\n", 0o644);
        let mach_o = write(d, "tool", &[0xCF, 0xFA, 0xED, 0xFE, 7, 0, 0, 1], 0o755);
        let pdf_named_command = write(d, "notes.command", &minimal_pdf("x"), 0o644);
        let executable_pdf = write(d, "slides.pdf", &minimal_pdf("x"), 0o755);
        let app = d.join("Lecture.app");
        std::fs::create_dir_all(&app).unwrap();
        for path in [&script, &shell, &mach_o, &pdf_named_command, &executable_pdf, &app] {
            assert!(!is_openable(path, Some(LinkKind::Pdf)), "{path:?}");
            assert!(!is_openable(path, None), "{path:?}");
        }
    }

    #[test]
    fn a_file_that_is_not_the_item_kind_does_not_open() {
        let dir = tempfile::tempdir().unwrap();
        let png = write(dir.path(), "slides.png", PNG_1X1, 0o644);
        let other = write(dir.path(), "notes.key", b"keynote", 0o644);
        assert!(!is_openable(&png, Some(LinkKind::Pdf)));
        assert!(!is_openable(&other, Some(LinkKind::Other)));
    }

    #[test]
    fn a_symlink_does_not_open() {
        let dir = tempfile::tempdir().unwrap();
        let pdf = write(dir.path(), "slides.pdf", &minimal_pdf("x"), 0o644);
        let link = dir.path().join("alias.pdf");
        std::os::unix::fs::symlink(&pdf, &link).unwrap();
        assert!(!is_openable(&link, Some(LinkKind::Pdf)));
    }
}
