//! Generated files made from a linked original, all inside the inkboard's `assets/` (07 §1):
//! document text, Word pages drawn as PDF, image previews and HEIC conversions. The original is only read.
use std::panic::AssertUnwindSafe;
use std::path::{Path, PathBuf};
use std::process::Command;

use super::docpdf::{self, word_format};
use super::model::{Derived, LinkKind};
use super::sniff::ImageFormat;
use crate::workspace::atomic;

/// Files over this size get no extraction and are not served through `inklink://`.
pub const MAX_LINKED_BYTES: u64 = 200_000_000;
const MAX_TEXT_BYTES: usize = 2_000_000;
const PREVIEW_LONGEST_SIDE: u32 = 1024;
const SIPS: &str = "/usr/bin/sips";
const TEXTUTIL: &str = "/usr/bin/textutil";

pub fn text_rel(link_id: &str) -> String {
    format!("assets/text/{link_id}.txt")
}

pub fn preview_rel(link_id: &str) -> String {
    format!("assets/previews/{link_id}.jpg")
}

pub fn converted_rel(link_id: &str) -> String {
    format!("assets/converted/{link_id}.jpg")
}

pub fn pages_rel(link_id: &str) -> String {
    format!("assets/pages/{link_id}.pdf")
}

/// Generates the derived files for a link. Each step that fails is logged and left out.
pub fn generate(folder: &Path, link_id: &str, kind: LinkKind, image: Option<ImageFormat>, source: &Path) -> Derived {
    match kind {
        LinkKind::Pdf => Derived { text: write_text(folder, link_id, pdf_text(source)), ..Default::default() },
        LinkKind::Docx => {
            let pages = word_pages(folder, link_id, source);
            Derived {
                text: write_text(folder, link_id, textutil_text(source)),
                pages_failed: pages.is_none(),
                pages,
                ..Default::default()
            }
        }
        LinkKind::Image => image_derived(folder, link_id, image, source),
        LinkKind::Other => Derived::default(),
    }
}

fn word_pages(folder: &Path, link_id: &str, source: &Path) -> Option<String> {
    let format = word_format(&read_head(source)?)?;
    let rel = pages_rel(link_id);
    docpdf::render(source, format, &folder.join(&rel)).map(|_| rel)
}

/// The first bytes of a file, for its magic number.
pub fn read_head(path: &Path) -> Option<Vec<u8>> {
    use std::io::Read;
    let mut head = Vec::with_capacity(8);
    std::fs::File::open(path).ok()?.take(8).read_to_end(&mut head).ok()?;
    Some(head)
}

fn image_derived(folder: &Path, link_id: &str, image: Option<ImageFormat>, source: &Path) -> Derived {
    let converted = (image == Some(ImageFormat::Heic))
        .then(|| sips_jpeg(source, &folder.join(converted_rel(link_id)), None).then(|| converted_rel(link_id)))
        .flatten();
    let displayable = converted.as_ref().map_or_else(|| source.to_path_buf(), |rel| folder.join(rel));
    let preview = make_preview(&displayable, &folder.join(preview_rel(link_id))).then(|| preview_rel(link_id));
    Derived { preview, converted, ..Default::default() }
}

/// The image the canvas shows for a link: the converted JPEG for HEIC, otherwise the original.
pub fn display_path(folder: &Path, derived: &Derived, original: &Path) -> PathBuf {
    derived.converted.as_ref().map_or_else(|| original.to_path_buf(), |rel| folder.join(rel))
}

pub fn image_size(path: &Path) -> Option<(u32, u32)> {
    let size = imagesize::size(path).ok()?;
    Some((u32::try_from(size.width).ok()?, u32::try_from(size.height).ok()?))
}

fn make_preview(source: &Path, out: &Path) -> bool {
    let longest = image_size(source).map(|(w, h)| w.max(h));
    // Never upscale a small image; sips -Z would.
    let resize = longest.is_none_or(|l| l > PREVIEW_LONGEST_SIDE).then_some(PREVIEW_LONGEST_SIDE);
    sips_jpeg(source, out, resize)
}

/// Converts to JPEG with `sips`, writing a temporary file first so a reader never sees half of it.
fn sips_jpeg(source: &Path, out: &Path, longest_side: Option<u32>) -> bool {
    let Some(parent) = out.parent() else { return false };
    if let Err(err) = std::fs::create_dir_all(parent) {
        tracing::warn!(error = %err, "could not create an assets folder");
        return false;
    }
    let tmp = out.with_extension("tmp.jpg");
    let mut cmd = Command::new(SIPS);
    cmd.args(["-s", "format", "jpeg"]);
    if let Some(side) = longest_side {
        cmd.args(["-Z", &side.to_string()]);
    }
    let ok = cmd.arg(source).arg("--out").arg(&tmp).output().map(|o| o.status.success()).unwrap_or_else(|err| {
        tracing::warn!(error = %err, "sips could not run");
        false
    });
    if !ok || std::fs::rename(&tmp, out).is_err() {
        let _ = std::fs::remove_file(&tmp);
        tracing::warn!(source = %source.display(), "sips conversion failed");
        return false;
    }
    true
}

fn pdf_text(source: &Path) -> Option<String> {
    // pdf-extract panics on some malformed files; a bad PDF must not take the core down.
    match std::panic::catch_unwind(AssertUnwindSafe(|| pdf_extract::extract_text(source))) {
        Ok(Ok(text)) => Some(text),
        Ok(Err(err)) => {
            tracing::warn!(error = %err, "pdf text extraction failed");
            None
        }
        Err(_) => {
            tracing::warn!("pdf text extraction panicked");
            None
        }
    }
}

fn textutil_text(source: &Path) -> Option<String> {
    let output = Command::new(TEXTUTIL)
        .args(["-convert", "txt", "-stdout"])
        .arg(source)
        .output()
        .inspect_err(|err| tracing::warn!(error = %err, "textutil could not run"))
        .ok()?;
    if !output.status.success() {
        tracing::warn!(status = ?output.status, "textutil failed");
        return None;
    }
    Some(String::from_utf8_lossy(&output.stdout).into_owned())
}

/// A Word 97 `.doc` converted to `.docx` bytes with `textutil`, through a temporary file that is
/// removed afterwards.
pub fn doc_as_docx(source: &Path) -> crate::error::AppResult<Vec<u8>> {
    use crate::error::AppError;
    let tmp = std::env::temp_dir().join(format!("inkboard-{}.docx", uuid::Uuid::new_v4().simple()));
    let status = Command::new(TEXTUTIL)
        .args(["-convert", "docx"])
        .arg(source)
        .arg("-output")
        .arg(&tmp)
        .status()
        .map_err(|e| AppError::io("convert the document", &e))?;
    let bytes = status.success().then(|| std::fs::read(&tmp).ok()).flatten();
    let _ = std::fs::remove_file(&tmp);
    bytes.ok_or_else(|| AppError::new("convert", "This Word document can't be read"))
}

fn write_text(folder: &Path, link_id: &str, text: Option<String>) -> Option<String> {
    let text = truncate_at_char(&text?, MAX_TEXT_BYTES).to_string();
    let rel = text_rel(link_id);
    match atomic::write_atomic(&folder.join(&rel), text.as_bytes()) {
        Ok(_) => Some(rel),
        Err(err) => {
            tracing::warn!(error = %err, "could not write extracted text");
            None
        }
    }
}

fn truncate_at_char(text: &str, max: usize) -> &str {
    if text.len() <= max {
        return text;
    }
    let mut end = max;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

#[cfg(test)]
mod tests {
    use super::*;

    use crate::links::testdata::{minimal_pdf, PNG_1X1};

    #[test]
    fn a_pdf_gets_its_text_capped_inside_the_inkboard() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("slides.pdf");
        std::fs::write(&source, minimal_pdf("Carnot efficiency")).unwrap();
        let folder = dir.path().join("board");
        let derived = generate(&folder, "l_eeee", LinkKind::Pdf, None, &source);
        assert_eq!(derived.text.as_deref(), Some("assets/text/l_eeee.txt"));
        let text = std::fs::read_to_string(folder.join("assets/text/l_eeee.txt")).unwrap();
        assert!(text.contains("Carnot efficiency"), "{text}");
    }

    #[test]
    fn truncates_on_a_char_boundary() {
        assert_eq!(truncate_at_char("abc", 10), "abc");
        assert_eq!(truncate_at_char("aéb", 2), "a");
        assert_eq!(truncate_at_char("aéb", 3), "aé");
    }

    #[cfg_attr(not(target_os = "macos"), ignore = "uses the macOS sips and textutil tools")]
    #[test]
    fn an_image_gets_a_jpeg_preview_inside_the_inkboard() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("dot.png");
        std::fs::write(&source, PNG_1X1).unwrap();
        let folder = dir.path().join("board");
        let derived = generate(&folder, "l_aaaa", LinkKind::Image, Some(ImageFormat::Png), &source);
        assert_eq!(derived.preview.as_deref(), Some("assets/previews/l_aaaa.jpg"));
        let preview = std::fs::read(folder.join("assets/previews/l_aaaa.jpg")).unwrap();
        assert!(preview.starts_with(&[0xFF, 0xD8, 0xFF]));
        assert_eq!(image_size(&folder.join("assets/previews/l_aaaa.jpg")), Some((1, 1)));
        assert_eq!(derived.converted, None);
    }

    #[cfg_attr(not(target_os = "macos"), ignore = "uses the macOS sips and textutil tools")]
    #[test]
    fn a_word_document_gets_its_text() {
        let dir = tempfile::tempdir().unwrap();
        let rtf = dir.path().join("essay.rtf");
        std::fs::write(&rtf, r"{\rtf1\ansi Carnot cycle notes}").unwrap();
        let docx = dir.path().join("essay.docx");
        let made = Command::new(TEXTUTIL).args(["-convert", "docx"]).arg(&rtf).arg("-output").arg(&docx).status();
        assert!(made.unwrap().success());
        let folder = dir.path().join("board");
        let derived = generate(&folder, "l_bbbb", LinkKind::Docx, None, &docx);
        assert_eq!(derived.text.as_deref(), Some("assets/text/l_bbbb.txt"));
        assert_eq!(derived.pages.as_deref(), Some("assets/pages/l_bbbb.pdf"));
        assert!(std::fs::read(folder.join("assets/pages/l_bbbb.pdf")).unwrap().starts_with(b"%PDF"));
        let text = std::fs::read_to_string(folder.join("assets/text/l_bbbb.txt")).unwrap();
        assert!(text.contains("Carnot cycle notes"));
    }

    #[test]
    fn a_broken_pdf_gets_no_text_and_does_not_panic() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("bad.pdf");
        std::fs::write(&source, b"%PDF-1.4\nnot really").unwrap();
        let derived = generate(&dir.path().join("board"), "l_cccc", LinkKind::Pdf, None, &source);
        assert_eq!(derived, Derived::default());
    }

    #[test]
    fn other_files_get_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("a.zip");
        std::fs::write(&source, b"PK\x03\x04").unwrap();
        assert_eq!(generate(dir.path(), "l_dddd", LinkKind::Other, None, &source), Derived::default());
    }
}
