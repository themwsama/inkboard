//! Loading a tab file. A file that fails to parse is renamed `*.corrupt-<ts>.json` (03 §9).
use std::path::{Path, PathBuf};

use serde_json::Value;

use crate::board::BoardFile;
use crate::error::{AppError, AppResult};

pub fn parse(bytes: &[u8]) -> AppResult<BoardFile> {
    let board: BoardFile = serde_json::from_slice(bytes)?;
    let valid_snapshot = match &board.tldraw {
        Value::Null => true,
        Value::Object(map) => map.get("store").is_some_and(Value::is_object) && map.contains_key("schema"),
        _ => false,
    };
    if !valid_snapshot {
        return Err(AppError::corrupt("The tab's canvas data is malformed"));
    }
    Ok(board)
}

/// Reads and parses a tab file. On a parse failure the file is moved aside and `corrupt` is returned.
pub fn load(path: &Path) -> AppResult<BoardFile> {
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            return Err(AppError::corrupt("This tab's file is missing"));
        }
        Err(err) => return Err(AppError::io("read the tab", &err)),
    };
    parse(&bytes).map_err(|err| {
        let moved = move_aside(path);
        tracing::error!(path = %path.display(), error = %err, moved = ?moved, "corrupt tab file");
        AppError::corrupt("This tab couldn't be read").with_detail(err.message)
    })
}

fn move_aside(path: &Path) -> Option<PathBuf> {
    let stamp = chrono::Utc::now().format("%Y%m%dT%H%M%S");
    let name = path.file_name()?.to_string_lossy().trim_end_matches(".json").to_string();
    let target = path.with_file_name(format!("{name}.corrupt-{stamp}.json"));
    std::fs::rename(path, &target).ok().map(|_| target)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_a_blank_tab() {
        let bytes = serde_json::to_vec(&BoardFile::blank("t_1", "blank")).unwrap();
        assert_eq!(parse(&bytes).unwrap().template.as_deref(), Some("blank"));
    }

    #[test]
    fn corrupt_file_is_moved_aside() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.board.json");
        std::fs::write(&path, b"{ not json").unwrap();
        let err = load(&path).unwrap_err();
        assert_eq!(err.code, "corrupt");
        assert!(!path.exists());
        let moved: Vec<_> = std::fs::read_dir(dir.path()).unwrap().map(|e| e.unwrap().file_name()).collect();
        assert_eq!(moved.len(), 1);
        assert!(moved[0].to_string_lossy().starts_with("a.board.corrupt-"));
    }

    #[test]
    fn malformed_snapshot_is_corrupt() {
        let json = br#"{"version":1,"tabId":"t","rev":1,"savedAt":"x","tldraw":{"store":3}}"#;
        assert_eq!(parse(json).unwrap_err().code, "corrupt");
    }

    #[test]
    fn missing_file_is_reported_as_corrupt_without_moving_anything() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(load(&dir.path().join("x.board.json")).unwrap_err().code, "corrupt");
    }
}
