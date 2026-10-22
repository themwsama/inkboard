//! Atomic writes: write `<file>.tmp`, fsync, rename over the target, fsync the folder.
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::Path;

use sha2::{Digest, Sha256};

use crate::error::{AppError, AppResult};

/// Writes `bytes` to `path` atomically and returns their sha256 (hex) for the self-write filter.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> AppResult<String> {
    let parent = path.parent().ok_or_else(|| AppError::invalid("A file needs a folder"))?;
    fs::create_dir_all(parent).map_err(|e| AppError::io("create a folder", &e))?;
    let tmp = path.with_extension(tmp_extension(path));
    write_and_sync(&tmp, bytes).inspect_err(|_| {
        let _ = fs::remove_file(&tmp);
    })?;
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        AppError::io("replace a file", &e)
    })?;
    if let Ok(dir) = File::open(parent) {
        // Persists the rename; a failure here does not lose the already-renamed data.
        if let Err(err) = dir.sync_all() {
            tracing::warn!(error = %err, "folder fsync failed");
        }
    }
    Ok(sha256_hex(bytes))
}

fn tmp_extension(path: &Path) -> String {
    match path.extension() {
        Some(ext) => format!("{}.tmp", ext.to_string_lossy()),
        None => "tmp".to_string(),
    }
}

fn write_and_sync(tmp: &Path, bytes: &[u8]) -> AppResult<()> {
    let mut file = OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .open(tmp)
        .map_err(|e| AppError::io("write a file", &e))?;
    file.write_all(bytes).map_err(|e| AppError::io("write a file", &e))?;
    file.sync_all().map_err(|e| AppError::io("flush a file", &e))
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn write_json<T: serde::Serialize>(path: &Path, value: &T) -> AppResult<String> {
    let mut bytes = serde_json::to_vec_pretty(value)?;
    bytes.push(b'\n');
    write_atomic(path, &bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_and_returns_the_hash() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.board.json");
        let hash = write_atomic(&path, b"hello").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"hello");
        assert_eq!(hash, "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824");
        assert!(!dir.path().join("a.board.json.tmp").exists());
    }

    #[test]
    fn a_crash_mid_write_leaves_the_old_file_intact() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.board.json");
        write_atomic(&path, b"old").unwrap();
        // Simulate a crash after the temporary file was partly written: the rename never happened.
        fs::write(dir.path().join("a.board.json.tmp"), b"ne").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"old");
        // The next save replaces the stale temporary file.
        write_atomic(&path, b"new").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"new");
    }
}
