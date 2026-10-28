//! Generated files: Inkboard assets and imported video frames inside the inkboard (03 §2, 07 §1).
//! They need no link; they are found by their path.
use std::path::{Path, PathBuf};

use crate::error::{AppError, AppResult};
use crate::links::derive::{image_size, MAX_LINKED_BYTES};
use crate::links::model::{AssetRef, FileStatus, Status};
use crate::links::sniff::image_format;
use crate::paths;
use crate::workspace::atomic;

pub const ASSETS_DIR: &str = "assets";
const PASTED_DIR: &str = "assets/pasted";

/// The absolute path of an asset or imported frame, refusing paths outside the inkboard.
pub fn resolve_path(folder: &Path, rel: &str) -> AppResult<PathBuf> {
    let parts: Vec<_> = rel.split('/').collect();
    let video_frame = parts.len() == 4 && parts[0] == "videos" && parts[2] == "frames";
    if !Path::new(rel).starts_with(ASSETS_DIR) && !video_frame {
        return Err(AppError::invalid("Path is not a generated file"));
    }
    paths::safe_join(folder, rel)
}

/// Saves pasted image data as `assets/pasted/img-<date>-<rand>.<ext>` (07 §1).
pub fn save_image(folder: &Path, bytes: &[u8], name: &str) -> AppResult<AssetRef> {
    let format = image_format(bytes).ok_or_else(|| AppError::invalid("Only image data can be pasted as a picture"))?;
    if bytes.len() as u64 > MAX_LINKED_BYTES {
        return Err(AppError::invalid("That image is too large to paste"));
    }
    let date = chrono::Local::now().format("%Y-%m-%d");
    let rel = unique_rel(folder, &format!("img-{date}"), format.extension());
    atomic::write_atomic(&folder.join(&rel), bytes)?;
    let dims = image_size(&folder.join(&rel));
    Ok(AssetRef {
        path: rel,
        name: if name.trim().is_empty() { "image".into() } else { name.chars().take(255).collect() },
        size: bytes.len() as u64,
        mime_type: format.mime().into(),
        width: dims.map(|d| d.0),
        height: dims.map(|d| d.1),
    })
}

/// Copies a generated file of another inkboard into this one's `assets/pasted/` (07 §4).
pub fn copy_from(from_folder: &Path, rel: &str, to_folder: &Path) -> AppResult<AssetRef> {
    let source = resolve_path(from_folder, rel)?;
    let bytes = std::fs::read(&source).map_err(|_| AppError::not_found("That file can't be found"))?;
    let name = source.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    if image_format(&bytes).is_some() {
        return save_image(to_folder, &bytes, &name);
    }
    let stem = source.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "file".into());
    let ext = source.extension().map(|e| e.to_string_lossy().into_owned()).unwrap_or_default();
    let target = unique_rel(to_folder, &paths::slugify(&stem), &ext);
    atomic::write_atomic(&to_folder.join(&target), &bytes)?;
    Ok(AssetRef {
        path: target,
        name,
        size: bytes.len() as u64,
        mime_type: "application/octet-stream".into(),
        width: None,
        height: None,
    })
}

pub fn status(folder: &Path, rel: &str) -> FileStatus {
    let size = resolve_path(folder, rel).ok().and_then(|p| p.metadata().ok()).filter(|m| m.is_file()).map(|m| m.len());
    FileStatus {
        link_id: None,
        asset_path: Some(rel.to_string()),
        status: if size.is_some() { Status::Ok } else { Status::Missing },
        location: None,
        name: Path::new(rel).file_name().map(|n| n.to_string_lossy().into_owned()),
        kind: None,
        size,
        width: None,
        height: None,
    }
}

fn unique_rel(folder: &Path, stem: &str, ext: &str) -> String {
    let dot_ext = if ext.is_empty() { String::new() } else { format!(".{ext}") };
    loop {
        let rand = &uuid::Uuid::new_v4().simple().to_string()[..4];
        let rel = format!("{PASTED_DIR}/{stem}-{rand}{dot_ext}");
        if !folder.join(&rel).exists() {
            return rel;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::links::testdata::PNG_1X1;

    fn board() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("board");
        std::fs::create_dir_all(&folder).unwrap();
        (dir, folder)
    }

    #[test]
    fn pasted_image_data_is_saved_inside_the_inkboard() {
        let (_dir, folder) = board();
        let asset = save_image(&folder, PNG_1X1, "Screenshot.png").unwrap();
        assert!(asset.path.starts_with("assets/pasted/img-"), "{}", asset.path);
        assert!(asset.path.ends_with(".png"));
        assert_eq!((asset.width, asset.height, asset.mime_type.as_str()), (Some(1), Some(1), "image/png"));
        assert_eq!(std::fs::read(folder.join(&asset.path)).unwrap(), PNG_1X1);
        assert_eq!(status(&folder, &asset.path).status, Status::Ok);
        assert_eq!(status(&folder, &asset.path).size, Some(PNG_1X1.len() as u64));
    }

    #[test]
    fn non_image_data_is_refused() {
        let (_dir, folder) = board();
        assert_eq!(save_image(&folder, b"hello", "a.txt").unwrap_err().code, "invalid_input");
    }

    #[test]
    fn a_deleted_generated_file_is_missing() {
        let (_dir, folder) = board();
        let asset = save_image(&folder, PNG_1X1, "a.png").unwrap();
        std::fs::remove_file(folder.join(&asset.path)).unwrap();
        assert_eq!(status(&folder, &asset.path).status, Status::Missing);
    }

    #[test]
    fn paths_outside_assets_are_refused() {
        let (_dir, folder) = board();
        for rel in ["workspace.json", "../x.png", "/etc/passwd", "assets/../workspace.json"] {
            assert!(resolve_path(&folder, rel).is_err(), "{rel}");
            assert_eq!(status(&folder, rel).status, Status::Missing);
        }
    }

    #[test]
    fn a_generated_file_is_copied_into_another_inkboard() {
        let (dir, folder) = board();
        let asset = save_image(&folder, PNG_1X1, "a.png").unwrap();
        let other = dir.path().join("other");
        std::fs::create_dir_all(&other).unwrap();
        let copied = copy_from(&folder, &asset.path, &other).unwrap();
        assert_eq!(std::fs::read(other.join(&copied.path)).unwrap(), PNG_1X1);
        assert!(copy_from(&folder, "assets/pasted/nope.png", &other).is_err());
    }
}
