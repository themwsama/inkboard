//! Backups in `.inkboard/history/<slug>/` (03 §9). The newest 20 per tab are kept.
use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::error::{AppError, AppResult};

pub const KEEP_BACKUPS: usize = 20;
const SUFFIX: &str = ".board.json";

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    pub id: String,
    pub saved_at: String,
}

fn history_dir(workspace: &Path, slug: &str) -> PathBuf {
    workspace.join(".inkboard/history").join(slug)
}

/// Copies `bytes` into a new backup and prunes old ones.
pub fn backup_bytes(workspace: &Path, slug: &str, bytes: &[u8]) -> AppResult<PathBuf> {
    let dir = history_dir(workspace, slug);
    fs::create_dir_all(&dir).map_err(|e| AppError::io("create the history folder", &e))?;
    let stamp = chrono::Utc::now().format("%Y-%m-%dT%H-%M-%S").to_string();
    let target = free_name(&dir, &stamp);
    fs::write(&target, bytes).map_err(|e| AppError::io("write a backup", &e))?;
    prune(&dir)?;
    Ok(target)
}

/// Backs up the current file at `source`, if there is one.
pub fn backup_file(workspace: &Path, slug: &str, source: &Path) -> AppResult<Option<PathBuf>> {
    match fs::read(source) {
        Ok(bytes) => backup_bytes(workspace, slug, &bytes).map(Some),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(AppError::io("read the tab for a backup", &err)),
    }
}

/// `stamp`, or `stamp-N` with N above every backup already taken in that second, so names never
/// repeat after pruning and always sort by age.
fn free_name(dir: &Path, stamp: &str) -> PathBuf {
    let ids = sorted_ids(dir).unwrap_or_default();
    let highest = ids.iter().map(|id| sort_key(id)).filter(|(s, _)| s == stamp).map(|(_, n)| n).max();
    match highest {
        None => dir.join(format!("{stamp}{SUFFIX}")),
        Some(n) => dir.join(format!("{stamp}-{}{SUFFIX}", n + 1)),
    }
}

fn sorted_ids(dir: &Path) -> AppResult<Vec<String>> {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(err) => return Err(AppError::io("list backups", &err)),
    };
    let mut ids: Vec<String> = entries
        .filter_map(|e| e.ok())
        .map(|e| e.file_name().to_string_lossy().to_string())
        .filter(|name| is_backup_name(name))
        .collect();
    ids.sort_by_key(|id| sort_key(id));
    Ok(ids)
}

/// A name this module wrote: `YYYY-MM-DDTHH-MM-SS` (ASCII), optionally `-N`, then the suffix.
/// Anything else in the folder (Finder files, odd names) is not a backup and is left alone.
fn is_backup_name(name: &str) -> bool {
    const SHAPE: &[u8; 19] = b"dddd-dd-ddTdd-dd-dd";
    let Some(base) = name.strip_suffix(SUFFIX) else { return false };
    let bytes = base.as_bytes();
    if bytes.len() < SHAPE.len() {
        return false;
    }
    let stamp_ok =
        bytes.iter().zip(SHAPE).all(|(b, shape)| if *shape == b'd' { b.is_ascii_digit() } else { b == shape });
    let rest = &bytes[SHAPE.len()..];
    stamp_ok && (rest.is_empty() || (rest[0] == b'-' && rest.len() > 1 && rest[1..].iter().all(u8::is_ascii_digit)))
}

/// Orders `stamp.board.json` before `stamp-2.board.json` before `stamp-10.board.json`. Never
/// panics: a name that is not a backup name sorts by what it has.
fn sort_key(id: &str) -> (String, u32) {
    let base = id.strip_suffix(SUFFIX).unwrap_or(id);
    let stamp_len = if base.is_char_boundary(19) { 19 } else { base.len() };
    let (stamp, rest) = base.split_at(stamp_len.min(base.len()));
    let n = rest.trim_start_matches('-').parse().unwrap_or(1);
    (stamp.to_string(), n)
}

fn prune(dir: &Path) -> AppResult<()> {
    let ids = sorted_ids(dir)?;
    let excess = ids.len().saturating_sub(KEEP_BACKUPS);
    for id in &ids[..excess] {
        fs::remove_file(dir.join(id)).map_err(|e| AppError::io("remove an old backup", &e))?;
    }
    Ok(())
}

/// Newest first.
pub fn list(workspace: &Path, slug: &str) -> AppResult<Vec<BackupInfo>> {
    let ids = sorted_ids(&history_dir(workspace, slug))?;
    Ok(ids.into_iter().rev().map(|id| BackupInfo { saved_at: saved_at_of(&id), id }).collect())
}

fn saved_at_of(id: &str) -> String {
    let (stamp, _) = sort_key(id);
    match stamp.split_once('T') {
        Some((date, time)) => format!("{date}T{}Z", time.replace('-', ":")),
        None => stamp,
    }
}

pub fn read(workspace: &Path, slug: &str, id: &str) -> AppResult<Vec<u8>> {
    let plain = !id.contains('/') && !id.contains("..") && id.ends_with(SUFFIX);
    if !plain {
        return Err(AppError::invalid("Unknown backup"));
    }
    fs::read(history_dir(workspace, slug).join(id)).map_err(|e| AppError::io("read the backup", &e))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_newest_twenty() {
        let dir = tempfile::tempdir().unwrap();
        for i in 0..25 {
            backup_bytes(dir.path(), "a", format!("{i}").as_bytes()).unwrap();
        }
        let backups = list(dir.path(), "a").unwrap();
        assert_eq!(backups.len(), KEEP_BACKUPS);
        let newest = read(dir.path(), "a", &backups[0].id).unwrap();
        assert_eq!(newest, b"24");
        let oldest = read(dir.path(), "a", &backups[KEEP_BACKUPS - 1].id).unwrap();
        assert_eq!(oldest, b"5");
    }

    #[test]
    fn backup_of_a_missing_file_is_a_no_op() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(backup_file(dir.path(), "a", &dir.path().join("none")).unwrap(), None);
    }

    #[test]
    fn saved_at_is_iso() {
        assert_eq!(saved_at_of("2026-10-21T10-00-00-3.board.json"), "2026-10-21T10:00:00Z");
    }

    #[test]
    fn path_like_ids_are_refused() {
        let dir = tempfile::tempdir().unwrap();
        assert!(read(dir.path(), "a", "../x.board.json").is_err());
    }

    #[test]
    fn odd_names_in_the_folder_are_ignored() {
        let dir = tempfile::tempdir().unwrap();
        for i in 0..22 {
            backup_bytes(dir.path(), "a", format!("{i}").as_bytes()).unwrap();
        }
        let folder = dir.path().join(".inkboard/history/a");
        for odd in
            ["é日本語日本語日本語日本語日本語.board.json", "short.board.json", "ééééééééééé.board.json", "x.board.json"]
        {
            fs::write(folder.join(odd), b"odd").unwrap();
        }
        backup_bytes(dir.path(), "a", b"new").unwrap();
        let backups = list(dir.path(), "a").unwrap();
        assert_eq!(backups.len(), KEEP_BACKUPS);
        assert!(backups.iter().all(|b| b.id.is_ascii()));
        assert!(folder.join("short.board.json").exists());
    }

    #[test]
    fn sort_key_never_panics_on_a_char_boundary() {
        let _ = sort_key("ééééééééééé.board.json");
        let _ = sort_key("日本語日本語日本語日本語日本語日本語.board.json");
    }
}
