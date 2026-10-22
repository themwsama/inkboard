//! Saving a tab file atomically. Ordering by `rev` is enforced by the caller (`core`).
use std::path::Path;

use crate::board::{load, BoardFile};
use crate::error::AppResult;
use crate::workspace::atomic;

pub struct Saved {
    pub board: BoardFile,
    pub saved_at: String,
}

/// Writes already-serialized board bytes and returns the parsed board.
pub fn write_bytes(path: &Path, bytes: &[u8]) -> AppResult<Saved> {
    let board = load::parse(bytes)?;
    atomic::write_atomic(path, bytes)?;
    Ok(Saved { saved_at: board.saved_at.clone(), board })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn save_writes_rev_and_snapshot() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("tabs/a.board.json");
        let snapshot = json!({ "schema": {}, "store": {} });
        let board = BoardFile::with_snapshot("t_1", 7, snapshot.clone());
        write_bytes(&path, &serde_json::to_vec(&board).unwrap()).unwrap();
        let loaded = load::load(&path).unwrap();
        assert_eq!(loaded.rev, 7);
        assert_eq!(loaded.tldraw, snapshot);
    }

    #[test]
    fn malformed_bytes_are_never_written() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.board.json");
        assert!(write_bytes(&path, b"{").is_err());
        assert!(!path.exists());
    }
}
