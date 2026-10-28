//! Word documents drawn as PDF pages inside the inkboard (07 §1), so the board shows their pages.
//! macOS reads the file into an attributed string (the TextEdit importer), lays it out page by page
//! with one text container per page, and draws each page into a PDF context. Nothing leaves the Mac
//! and the original is only read.
use std::path::Path;

/// Which importer reads the file: a `.docx` is a zip, a Word 97 `.doc` an OLE compound file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WordFormat {
    Docx,
    Doc,
}

pub fn word_format(head: &[u8]) -> Option<WordFormat> {
    if head.starts_with(b"PK\x03\x04") {
        Some(WordFormat::Docx)
    } else if head.starts_with(&[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]) {
        Some(WordFormat::Doc)
    } else {
        None
    }
}

#[cfg(target_os = "macos")]
pub use mac::render;

/// Without the macOS text system a Word file has no pages; its card shows the file instead.
#[cfg(not(target_os = "macos"))]
pub fn render(_source: &Path, _format: WordFormat, _out: &Path) -> Option<usize> {
    None
}

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2::AnyThread;
    use objc2_app_kit::{
        NSAttributedStringDocumentAttributeKey, NSAttributedStringDocumentFormats,
        NSAttributedStringDocumentReadingOptionKey, NSBottomMarginDocumentAttribute, NSDocFormatTextDocumentType,
        NSDocumentTypeDocumentOption, NSGraphicsContext, NSLayoutManager, NSLeftMarginDocumentAttribute,
        NSOfficeOpenXMLTextDocumentType, NSPaperSizeDocumentAttribute, NSRightMarginDocumentAttribute, NSTextContainer,
        NSTextStorage, NSTopMarginDocumentAttribute,
    };
    use objc2_core_foundation::{CGPoint, CGRect, CGSize, CFURL};
    use objc2_core_graphics::{
        CGContext, CGPDFContextBeginPage, CGPDFContextClose, CGPDFContextCreateWithURL, CGPDFContextEndPage,
    };
    use objc2_foundation::{NSAttributedString, NSDictionary, NSNumber, NSPoint, NSString, NSValue, NSURL};

    /// US Letter in points, with 1 inch margins: the page when the document names none.
    const LETTER: CGSize = CGSize { width: 612.0, height: 792.0 };
    const DEFAULT_MARGIN: f64 = 72.0;
    /// A runaway layout (a huge or broken file) stops here.
    const MAX_PAGES: usize = 2000;
    /// Smallest text area a page may have, so odd page setups never produce zero-size containers.
    const MIN_TEXT_SIDE: f64 = 72.0;

    /// Page size and margins in points.
    #[derive(Debug, Clone, Copy, PartialEq)]
    struct PageSetup {
        size: CGSize,
        left: f64,
        right: f64,
        top: f64,
        bottom: f64,
    }

    impl PageSetup {
        fn text_size(&self) -> CGSize {
            CGSize {
                width: (self.size.width - self.left - self.right).max(MIN_TEXT_SIDE),
                height: (self.size.height - self.top - self.bottom).max(MIN_TEXT_SIDE),
            }
        }
    }

    /// Renders the Word file at `source` to a PDF at `out`, written to a temporary file first so a
    /// reader never sees half of it. Returns the number of pages, or None when the file can't be read.
    pub fn render(source: &Path, format: WordFormat, out: &Path) -> Option<usize> {
        let parent = out.parent()?;
        if let Err(err) = std::fs::create_dir_all(parent) {
            tracing::warn!(error = %err, "could not create an assets folder");
            return None;
        }
        let tmp = out.with_extension("tmp.pdf");
        let pages = objc2::rc::autoreleasepool(|_| draw_pdf(source, format, &tmp));
        match pages {
            Some(n) if std::fs::rename(&tmp, out).is_ok() => Some(n),
            _ => {
                let _ = std::fs::remove_file(&tmp);
                tracing::warn!(source = %source.display(), "word document could not be drawn as pages");
                None
            }
        }
    }

    fn draw_pdf(source: &Path, format: WordFormat, out: &Path) -> Option<usize> {
        let (text, setup) = read_document(source, format)?;
        let storage = NSTextStorage::new();
        storage.setAttributedString(&text);
        let layout = NSLayoutManager::new();
        storage.addLayoutManager(&layout);
        let pages = paginate(&layout, setup.text_size());
        let url = CFURL::from_file_path(out)?;
        let media = CGRect { origin: CGPoint { x: 0.0, y: 0.0 }, size: setup.size };
        // SAFETY: `media` outlives the call, and no auxiliary info is passed.
        let context = unsafe { CGPDFContextCreateWithURL(Some(&url), &media, None) }?;
        for range in &pages {
            draw_page(&context, &layout, *range, &setup);
        }
        CGPDFContextClose(Some(&context));
        Some(pages.len())
    }

    /// Lays the text out into one container per page and returns each page's glyph range.
    fn paginate(layout: &NSLayoutManager, text_size: CGSize) -> Vec<objc2_foundation::NSRange> {
        let total = layout.numberOfGlyphs();
        let mut pages = Vec::new();
        loop {
            let container = NSTextContainer::initWithSize(NSTextContainer::alloc(), text_size);
            layout.addTextContainer(&container);
            let range = layout.glyphRangeForTextContainer(&container);
            pages.push(range);
            let done = range.location + range.length >= total;
            if done || range.length == 0 || pages.len() >= MAX_PAGES {
                return pages;
            }
        }
    }

    fn draw_page(context: &CGContext, layout: &NSLayoutManager, range: objc2_foundation::NSRange, setup: &PageSetup) {
        // SAFETY: a page is begun on a live PDF context, without page info.
        unsafe { CGPDFContextBeginPage(Some(context), None) };
        CGContext::save_g_state(Some(context));
        // AppKit text draws top-down; PDF space is bottom-up.
        CGContext::translate_ctm(Some(context), 0.0, setup.size.height);
        CGContext::scale_ctm(Some(context), 1.0, -1.0);
        let graphics = NSGraphicsContext::graphicsContextWithCGContext_flipped(context, true);
        NSGraphicsContext::saveGraphicsState_class();
        NSGraphicsContext::setCurrentContext(Some(&graphics));
        let origin = NSPoint { x: setup.left, y: setup.top };
        layout.drawBackgroundForGlyphRange_atPoint(range, origin);
        layout.drawGlyphsForGlyphRange_atPoint(range, origin);
        NSGraphicsContext::restoreGraphicsState_class();
        CGContext::restore_g_state(Some(context));
        CGPDFContextEndPage(Some(context));
    }

    fn read_document(source: &Path, format: WordFormat) -> Option<(Retained<NSAttributedString>, PageSetup)> {
        let url = NSURL::fileURLWithPath(&NSString::from_str(&source.to_string_lossy()));
        // SAFETY: the extern statics are AppKit's constant keys and document types.
        let kind = unsafe {
            match format {
                WordFormat::Docx => NSOfficeOpenXMLTextDocumentType,
                WordFormat::Doc => NSDocFormatTextDocumentType,
            }
        };
        let key = unsafe { NSDocumentTypeDocumentOption };
        let options = NSDictionary::<NSAttributedStringDocumentReadingOptionKey, AnyObject>::from_slices(
            &[key],
            &[kind.as_ref()],
        );
        let mut attributes: Option<Retained<NSDictionary<NSAttributedStringDocumentAttributeKey, AnyObject>>> = None;
        // SAFETY: the options dictionary holds a document type string, as the importer expects.
        let text = unsafe {
            NSAttributedString::initWithURL_options_documentAttributes_error(
                NSAttributedString::alloc(),
                &url,
                &options,
                Some(&mut attributes),
            )
        }
        .inspect_err(|err| tracing::warn!(error = %err.localizedDescription(), "word document could not be read"))
        .ok()?;
        Some((text, page_setup(attributes.as_deref())))
    }

    fn page_setup(attributes: Option<&NSDictionary<NSAttributedStringDocumentAttributeKey, AnyObject>>) -> PageSetup {
        let number = |key: &NSAttributedStringDocumentAttributeKey| {
            attributes?.objectForKey(key)?.downcast::<NSNumber>().ok().map(|n| n.doubleValue()).filter(|v| *v >= 0.0)
        };
        // SAFETY: the extern statics are AppKit's constant attribute keys.
        let (size_key, left, right, top, bottom) = unsafe {
            (
                NSPaperSizeDocumentAttribute,
                number(NSLeftMarginDocumentAttribute),
                number(NSRightMarginDocumentAttribute),
                number(NSTopMarginDocumentAttribute),
                number(NSBottomMarginDocumentAttribute),
            )
        };
        let size = attributes
            .and_then(|a| a.objectForKey(size_key))
            .and_then(|v| v.downcast::<NSValue>().ok())
            // SAFETY: the paper size attribute is an NSValue holding an NSSize.
            .map(|v| unsafe { v.sizeValue() })
            .filter(|s| s.width >= 2.0 * MIN_TEXT_SIDE && s.height >= 2.0 * MIN_TEXT_SIDE)
            .unwrap_or(LETTER);
        PageSetup {
            size,
            left: left.unwrap_or(DEFAULT_MARGIN),
            right: right.unwrap_or(DEFAULT_MARGIN),
            top: top.unwrap_or(DEFAULT_MARGIN),
            bottom: bottom.unwrap_or(DEFAULT_MARGIN),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(target_os = "macos")]
    use std::process::Command;

    #[cfg(target_os = "macos")]
    /// A Word document made by macOS's own converter from HTML.
    pub fn make_docx(dir: &Path, name: &str, html: &str) -> std::path::PathBuf {
        let source = dir.join(format!("{name}.html"));
        std::fs::write(&source, html).unwrap();
        let docx = dir.join(format!("{name}.docx"));
        let made = Command::new("/usr/bin/textutil")
            .args(["-convert", "docx"])
            .arg(&source)
            .arg("-output")
            .arg(&docx)
            .status();
        assert!(made.unwrap().success());
        docx
    }

    #[cfg(target_os = "macos")]
    fn page_count(pdf: &Path) -> usize {
        let bytes = std::fs::read(pdf).unwrap();
        String::from_utf8_lossy(&bytes).matches("/Type /Page").count()
            - String::from_utf8_lossy(&bytes).matches("/Type /Pages").count()
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_long_word_document_becomes_several_letter_pages() {
        let dir = tempfile::tempdir().unwrap();
        let paragraphs: String = (0..150).map(|i| format!("<p>Paragraph {i} of the Carnot cycle notes.</p>")).collect();
        let docx = make_docx(dir.path(), "long", &format!("<html><body><h1>Notes</h1>{paragraphs}</body></html>"));
        let out = dir.path().join("board/assets/pages/l_aaaa.pdf");
        let pages = render(&docx, WordFormat::Docx, &out).unwrap();
        assert!(pages >= 3, "{pages} pages");
        assert!(std::fs::read(&out).unwrap().starts_with(b"%PDF"));
        assert_eq!(page_count(&out), pages);
        assert!(!out.with_extension("tmp.pdf").exists());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_short_document_is_one_page() {
        let dir = tempfile::tempdir().unwrap();
        let docx = make_docx(dir.path(), "short", "<html><body><p>Hello</p></body></html>");
        let out = dir.path().join("pages/l_bbbb.pdf");
        assert_eq!(render(&docx, WordFormat::Docx, &out), Some(1));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_broken_file_renders_nothing_and_leaves_no_file() {
        let dir = tempfile::tempdir().unwrap();
        let bad = dir.path().join("bad.docx");
        std::fs::write(&bad, b"PK\x03\x04 not a real zip").unwrap();
        let out = dir.path().join("pages/l_cccc.pdf");
        assert_eq!(render(&bad, WordFormat::Docx, &out), None);
        assert!(!out.exists());
        assert!(!out.with_extension("tmp.pdf").exists());
    }

    #[test]
    fn word_formats_by_magic_bytes() {
        assert_eq!(word_format(b"PK\x03\x04rest"), Some(WordFormat::Docx));
        assert_eq!(word_format(&[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1, 0]), Some(WordFormat::Doc));
        assert_eq!(word_format(b"%PDF-1.4"), None);
    }
}
