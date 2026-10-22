//! File type by magic bytes, not only by extension (07 §1).
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use super::model::LinkKind;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImageFormat {
    Png,
    Jpeg,
    Gif,
    Webp,
    Heic,
}

impl ImageFormat {
    pub fn mime(self) -> &'static str {
        match self {
            ImageFormat::Png => "image/png",
            ImageFormat::Jpeg => "image/jpeg",
            ImageFormat::Gif => "image/gif",
            ImageFormat::Webp => "image/webp",
            ImageFormat::Heic => "image/heic",
        }
    }

    pub fn extension(self) -> &'static str {
        match self {
            ImageFormat::Png => "png",
            ImageFormat::Jpeg => "jpg",
            ImageFormat::Gif => "gif",
            ImageFormat::Webp => "webp",
            ImageFormat::Heic => "heic",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Sniffed {
    pub kind: LinkKind,
    pub image: Option<ImageFormat>,
}

const HEAD_BYTES: usize = 64;
/// A DOCX is a zip whose central directory, at the end of the file, names `word/document.xml`.
const ZIP_TAIL_BYTES: u64 = 64 * 1024;
const HEIF_BRANDS: [&[u8]; 8] = [b"heic", b"heix", b"hevc", b"hevx", b"mif1", b"msf1", b"heim", b"heis"];

pub fn image_format(head: &[u8]) -> Option<ImageFormat> {
    if head.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some(ImageFormat::Png)
    } else if head.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some(ImageFormat::Jpeg)
    } else if head.starts_with(b"GIF87a") || head.starts_with(b"GIF89a") {
        Some(ImageFormat::Gif)
    } else if head.len() >= 12 && &head[..4] == b"RIFF" && &head[8..12] == b"WEBP" {
        Some(ImageFormat::Webp)
    } else if head.len() >= 12 && &head[4..8] == b"ftyp" && HEIF_BRANDS.contains(&&head[8..12]) {
        Some(ImageFormat::Heic)
    } else {
        None
    }
}

/// Sniffs the file at `path`. `.doc`/`.docx` names only decide between candidates the bytes allow.
pub fn sniff(path: &Path) -> std::io::Result<Sniffed> {
    let mut file = File::open(path)?;
    let mut head = [0u8; HEAD_BYTES];
    let n = read_up_to(&mut file, &mut head)?;
    let head = &head[..n];
    let ext = path.extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase);
    if let Some(format) = image_format(head) {
        return Ok(Sniffed { kind: LinkKind::Image, image: Some(format) });
    }
    let mut is_zip_docx = || -> std::io::Result<bool> {
        Ok(head.starts_with(b"PK\x03\x04") && (ext.as_deref() == Some("docx") || zip_names_word(&mut file)?))
    };
    let is_word_97 =
        head.starts_with(&[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]) && ext.as_deref() == Some("doc");
    let kind = if head.starts_with(b"%PDF-") {
        LinkKind::Pdf
    } else if is_word_97 || is_zip_docx()? {
        LinkKind::Docx
    } else {
        LinkKind::Other
    };
    Ok(Sniffed { kind, image: None })
}

fn read_up_to(file: &mut File, buf: &mut [u8]) -> std::io::Result<usize> {
    let mut filled = 0;
    while filled < buf.len() {
        match file.read(&mut buf[filled..])? {
            0 => break,
            n => filled += n,
        }
    }
    Ok(filled)
}

fn zip_names_word(file: &mut File) -> std::io::Result<bool> {
    let len = file.metadata()?.len();
    file.seek(SeekFrom::Start(len.saturating_sub(ZIP_TAIL_BYTES)))?;
    let mut tail = Vec::new();
    file.take(ZIP_TAIL_BYTES).read_to_end(&mut tail)?;
    Ok(tail.windows(17).any(|w| w == b"word/document.xml"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use rstest::rstest;

    fn write(dir: &Path, name: &str, bytes: &[u8]) -> std::path::PathBuf {
        let path = dir.join(name);
        std::fs::write(&path, bytes).unwrap();
        path
    }

    #[rstest]
    #[case("a.png", b"\x89PNG\r\n\x1a\n0000".as_slice(), LinkKind::Image, Some(ImageFormat::Png))]
    #[case("a.jpeg", &[0xFF, 0xD8, 0xFF, 0xE0], LinkKind::Image, Some(ImageFormat::Jpeg))]
    #[case("a.gif", b"GIF89a....", LinkKind::Image, Some(ImageFormat::Gif))]
    #[case("a.webp", b"RIFF0000WEBPVP8 ", LinkKind::Image, Some(ImageFormat::Webp))]
    #[case("a.heic", b"\0\0\0\x18ftypheic\0\0\0\0", LinkKind::Image, Some(ImageFormat::Heic))]
    #[case("a.pdf", b"%PDF-1.7\n", LinkKind::Pdf, None)]
    #[case("a.docx", b"PK\x03\x04rest", LinkKind::Docx, None)]
    #[case("a.zip", b"PK\x03\x04rest", LinkKind::Other, None)]
    #[case("a.doc", &[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1], LinkKind::Docx, None)]
    #[case("a.xls", &[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1], LinkKind::Other, None)]
    #[case("a.txt", b"hello", LinkKind::Other, None)]
    #[case("empty.png", b"", LinkKind::Other, None)]
    fn sniffs(#[case] name: &str, #[case] bytes: &[u8], #[case] kind: LinkKind, #[case] image: Option<ImageFormat>) {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(sniff(&write(dir.path(), name, bytes)).unwrap(), Sniffed { kind, image });
    }

    #[test]
    fn the_bytes_win_over_the_extension() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(sniff(&write(dir.path(), "slides.png", b"%PDF-1.4")).unwrap().kind, LinkKind::Pdf);
        assert_eq!(sniff(&write(dir.path(), "photo.pdf", b"\x89PNG\r\n\x1a\n")).unwrap().kind, LinkKind::Image);
    }

    #[test]
    fn a_renamed_docx_is_found_by_its_zip_directory() {
        let dir = tempfile::tempdir().unwrap();
        let path = write(dir.path(), "essay", b"PK\x03\x04....word/document.xml....");
        assert_eq!(sniff(&path).unwrap().kind, LinkKind::Docx);
    }
}
