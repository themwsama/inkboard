//! `inklink://localhost/<linkId>`: serves linked images and document pages (a PDF original, or a
//! Word document drawn as PDF) of the open inkboard to the webview (02 §7.5, spike F2). The URL
//! never carries a path; only ids in `links.json` are served.
use std::path::Path;

use tauri::http::header::{CACHE_CONTROL, CONTENT_TYPE};
use tauri::http::{Response, StatusCode};

pub const SCHEME: &str = "inklink";

/// The response for a request path (`/<linkId>`, query ignored) in the open inkboard `folder`.
pub fn respond(folder: Option<&Path>, uri_path: &str) -> Response<Vec<u8>> {
    let id = uri_path.trim_start_matches('/');
    let servable = folder.and_then(|f| {
        super::servable_image(f, id).or_else(|| super::servable_document(f, id).map(|p| (p, "application/pdf")))
    });
    let Some((path, mime)) = servable else {
        return status(StatusCode::NOT_FOUND);
    };
    match std::fs::read(&path) {
        Ok(bytes) => Response::builder()
            .header(CONTENT_TYPE, mime)
            .header(CACHE_CONTROL, "no-cache")
            .body(bytes)
            .unwrap_or_else(|_| status(StatusCode::INTERNAL_SERVER_ERROR)),
        Err(err) => {
            tracing::warn!(error = %err, "could not read a linked image");
            status(StatusCode::NOT_FOUND)
        }
    }
}

fn status(code: StatusCode) -> Response<Vec<u8>> {
    let mut response = Response::new(Vec::new());
    *response.status_mut() = code;
    response
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::links::locator::fake::FakeLocator;
    use crate::links::testdata::{minimal_pdf, PNG_1X1};

    fn board() -> (tempfile::TempDir, std::path::PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("board");
        std::fs::create_dir_all(&folder).unwrap();
        (dir, folder)
    }

    #[test]
    fn serves_a_linked_image_by_id() {
        let (dir, folder) = board();
        let png = dir.path().join("dot.png");
        std::fs::write(&png, PNG_1X1).unwrap();
        let link = super::super::add_path(&folder, &png, &FakeLocator::default()).unwrap();
        let response = respond(Some(&folder), &format!("/{}", link.link_id));
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()[CONTENT_TYPE], "image/png");
        assert_eq!(response.body(), PNG_1X1);
    }

    #[test]
    fn serves_a_linked_pdf_as_it_is() {
        let (dir, folder) = board();
        let pdf = dir.path().join("a.pdf");
        std::fs::write(&pdf, minimal_pdf("x")).unwrap();
        let link = super::super::add_path(&folder, &pdf, &FakeLocator::default()).unwrap();
        let response = respond(Some(&folder), &format!("/{}", link.link_id));
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()[CONTENT_TYPE], "application/pdf");
        assert_eq!(response.body(), &minimal_pdf("x"));
    }

    #[cfg_attr(not(target_os = "macos"), ignore = "uses the macOS sips and textutil tools")]
    #[test]
    fn serves_a_word_document_as_its_drawn_pages() {
        let (dir, folder) = board();
        let source = dir.path().join("essay.html");
        std::fs::write(&source, "<html><body><p>Carnot</p></body></html>").unwrap();
        let docx = dir.path().join("essay.docx");
        let made = std::process::Command::new("/usr/bin/textutil")
            .args(["-convert", "docx"])
            .arg(&source)
            .arg("-output")
            .arg(&docx)
            .status();
        assert!(made.unwrap().success());
        let link = super::super::add_path(&folder, &docx, &FakeLocator::default()).unwrap();
        let response = respond(Some(&folder), &format!("/{}", link.link_id));
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()[CONTENT_TYPE], "application/pdf");
        assert!(response.body().starts_with(b"%PDF"));
        // The original is untouched; the pages live inside the inkboard.
        assert!(folder.join(format!("assets/pages/{}.pdf", link.link_id)).is_file());
    }

    #[test]
    fn refuses_unknown_ids_paths_other_files_and_no_open_inkboard() {
        let (dir, folder) = board();
        let zip = dir.path().join("a.zip");
        std::fs::write(&zip, b"PK\x03\x04 not a document").unwrap();
        let link = super::super::add_path(&folder, &zip, &FakeLocator::default()).unwrap();
        for path in [format!("/{}", link.link_id), "/l_ffff".into(), "/../../etc/passwd".into(), "/".into()] {
            assert_eq!(respond(Some(&folder), &path).status(), StatusCode::NOT_FOUND, "{path}");
        }
        assert_eq!(respond(None, &format!("/{}", link.link_id)).status(), StatusCode::NOT_FOUND);
    }

    #[test]
    fn a_pdf_that_is_not_a_pdf_any_more_is_not_served() {
        let (dir, folder) = board();
        let pdf = dir.path().join("a.pdf");
        std::fs::write(&pdf, minimal_pdf("x")).unwrap();
        let link = super::super::add_path(&folder, &pdf, &FakeLocator::default()).unwrap();
        std::fs::write(&pdf, b"#!/bin/sh\necho hi\n").unwrap();
        assert_eq!(respond(Some(&folder), &format!("/{}", link.link_id)).status(), StatusCode::NOT_FOUND);
    }

    #[test]
    fn a_deleted_original_is_not_found() {
        let (dir, folder) = board();
        let png = dir.path().join("dot.png");
        std::fs::write(&png, PNG_1X1).unwrap();
        let link = super::super::add_path(&folder, &png, &FakeLocator::default()).unwrap();
        std::fs::remove_file(&png).unwrap();
        assert_eq!(respond(Some(&folder), &format!("/{}", link.link_id)).status(), StatusCode::NOT_FOUND);
    }
}
