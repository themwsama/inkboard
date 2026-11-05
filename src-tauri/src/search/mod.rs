//! The search index (02 §3, 03 §1): SQLite FTS5 in the caches folder, rebuildable at any time.
//! It is brought up to date before each query from file signatures, so saves never wait for it.
pub mod extract;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use serde_json::Value;

use crate::error::{AppError, AppResult};
use crate::workspace::manifest::WorkspaceManifest;
use extract::Row;

/// Marks around a match in a snippet. Private-use characters, so no text in a note contains them.
pub const MARK_START: char = '\u{E000}';
pub const MARK_END: char = '\u{E001}';
const MAX_HITS: usize = 50;
const MAX_QUERY_CHARS: usize = 200;
const SNIPPET_TOKENS: i32 = 14;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    /// `shape`, `document`, `tab` or `video`.
    pub kind: String,
    pub path: String,
    pub tab_id: Option<String>,
    pub shape_id: Option<String>,
    pub title: String,
    /// Text around the match, the matched words between `MARK_START` and `MARK_END`.
    pub snippet: String,
}

pub struct Index {
    conn: Connection,
}

fn db_error(error: rusqlite::Error) -> AppError {
    AppError::new("search", format!("The search index failed: {error}"))
}

/// `mtime:size` of a file, or empty when it is missing.
fn signature(path: &Path) -> String {
    std::fs::metadata(path)
        .ok()
        .map(|m| {
            let at =
                m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_nanos()).unwrap_or(0);
            format!("{at}:{}", m.len())
        })
        .unwrap_or_default()
}

/// An FTS5 query from the user's words: every word must appear, each as a prefix.
pub fn fts_query(text: &str) -> AppResult<String> {
    if text.chars().count() > MAX_QUERY_CHARS {
        return Err(AppError::invalid("Search for 1 to 200 characters"));
    }
    let words: Vec<String> = text
        .split(|c: char| !c.is_alphanumeric() && c != '\'' && c != '-')
        .map(|w| w.trim_matches(|c| c == '\'' || c == '-'))
        .filter(|w| !w.is_empty())
        .map(|w| format!("\"{}\"*", w.replace('"', "")))
        .collect();
    if words.is_empty() {
        return Err(AppError::invalid("Search for 1 to 200 characters"));
    }
    Ok(words.join(" "))
}

impl Index {
    /// Opens the index at `path`. A file that is not a usable index is deleted and rebuilt.
    pub fn open(path: &Path) -> AppResult<Index> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| AppError::io("create the search folder", &e))?;
        }
        match Self::open_at(path) {
            Ok(index) => Ok(index),
            Err(error) => {
                tracing::warn!(%error, "rebuilding the search index");
                let _ = std::fs::remove_file(path);
                Self::open_at(path).map_err(db_error)
            }
        }
    }

    fn open_at(path: &Path) -> rusqlite::Result<Index> {
        let conn = Connection::open(path)?;
        conn.execute_batch(
            "PRAGMA journal_mode=WAL;
             PRAGMA synchronous=NORMAL;
             CREATE TABLE IF NOT EXISTS sources(workspace TEXT NOT NULL, source TEXT NOT NULL, sig TEXT NOT NULL,
                 PRIMARY KEY(workspace, source));
             CREATE VIRTUAL TABLE IF NOT EXISTS entries USING fts5(
                 workspace UNINDEXED, source UNINDEXED, kind UNINDEXED, path UNINDEXED, tab UNINDEXED,
                 shape UNINDEXED, title, body, tokenize = 'unicode61 remove_diacritics 2');",
        )?;
        conn.query_row("SELECT count(*) FROM entries", [], |r| r.get::<_, i64>(0))?;
        Ok(Index { conn })
    }

    /// Brings one inkboard up to date: every tab (its file, its title, links and their
    /// text) and every video's `context.md`. Only sources whose signature changed are read again.
    pub fn sync(&mut self, workspace_id: &str, folder: &Path, manifest: &WorkspaceManifest) -> AppResult<()> {
        // Not the manifest: a tab switch rewrites it (last_tab_id), and each tab's title is part of
        // its own signature instead. Linked documents' text comes through links.json and assets/text.
        let shared = ["links.json", "assets/text"].map(|p| signature(&folder.join(p))).join("|");
        let mut wanted: HashMap<String, String> = HashMap::new();
        for tab in &manifest.tabs {
            let file = crate::paths::safe_join(folder, &tab.file).map(|p| signature(&p)).unwrap_or_default();
            wanted.insert(format!("tab:{}", tab.id), format!("{file}|{}|{shared}", tab.title));
        }
        // A video row is placed on its notes tab only while that tab exists.
        let tab_ids = manifest.tabs.iter().map(|t| t.id.as_str()).collect::<Vec<_>>().join(",");
        let videos = folder.join("videos");
        for entry in std::fs::read_dir(&videos).into_iter().flatten().flatten() {
            let Some(id) = entry.file_name().to_str().map(str::to_string) else { continue };
            if !entry.file_type().is_ok_and(|t| t.is_dir()) || !crate::video::url::is_video_id(&id) {
                continue;
            }
            let sig = [videos.join(&id).join("context.md"), videos.join(&id).join("meta.json")].map(|p| signature(&p));
            wanted.insert(format!("video:{id}"), format!("{}|{}|{tab_ids}", sig[0], sig[1]));
        }
        let known: HashMap<String, String> = {
            let mut statement =
                self.conn.prepare("SELECT source, sig FROM sources WHERE workspace = ?1").map_err(db_error)?;
            let rows = statement
                .query_map(params![workspace_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
                .map_err(db_error)?;
            rows.collect::<Result<_, _>>().map_err(db_error)?
        };
        let changed: Vec<&String> = wanted.keys().filter(|k| known.get(*k) != wanted.get(*k)).collect();
        let removed: Vec<&String> = known.keys().filter(|k| !wanted.contains_key(*k)).collect();
        if changed.is_empty() && removed.is_empty() {
            return Ok(());
        }
        let tx = self.conn.transaction().map_err(db_error)?;
        for source in removed.iter().chain(changed.iter()) {
            tx.execute("DELETE FROM entries WHERE workspace = ?1 AND source = ?2", params![workspace_id, source])
                .map_err(db_error)?;
            tx.execute("DELETE FROM sources WHERE workspace = ?1 AND source = ?2", params![workspace_id, source])
                .map_err(db_error)?;
        }
        for source in changed {
            for row in rows_of(folder, manifest, source) {
                tx.execute(
                    "INSERT INTO entries(workspace, source, kind, path, tab, shape, title, body)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                    params![workspace_id, source, row.kind, row.path, row.tab, row.shape, row.title, row.body],
                )
                .map_err(db_error)?;
            }
            tx.execute(
                "INSERT INTO sources(workspace, source, sig) VALUES (?1, ?2, ?3)",
                params![workspace_id, source, wanted[source]],
            )
            .map_err(db_error)?;
        }
        tx.commit().map_err(db_error)
    }

    /// The best hits for `text` in one inkboard, titles weighted above bodies.
    pub fn query(&self, workspace_id: &str, text: &str) -> AppResult<Vec<SearchHit>> {
        let fts = fts_query(text)?;
        let mut statement = self
            .conn
            .prepare(
                "SELECT kind, path, tab, shape, title, snippet(entries, 7, ?3, ?4, '…', ?5)
                 FROM entries WHERE entries MATCH ?1 AND workspace = ?2
                 ORDER BY bm25(entries, 0, 0, 0, 0, 0, 0, 2.0, 1.0) LIMIT ?6",
            )
            .map_err(db_error)?;
        let rows = statement
            .query_map(
                params![
                    fts,
                    workspace_id,
                    MARK_START.to_string(),
                    MARK_END.to_string(),
                    SNIPPET_TOKENS,
                    MAX_HITS as i64
                ],
                |r| {
                    Ok(SearchHit {
                        kind: r.get(0)?,
                        path: r.get(1)?,
                        tab_id: r.get(2)?,
                        shape_id: r.get(3)?,
                        title: r.get(4)?,
                        snippet: r.get(5)?,
                    })
                },
            )
            .map_err(db_error)?;
        rows.collect::<Result<_, _>>().map_err(db_error)
    }

    /// Whether anything of this inkboard is indexed (tests and diagnostics).
    pub fn has(&self, workspace_id: &str) -> AppResult<bool> {
        self.conn
            .query_row("SELECT 1 FROM sources WHERE workspace = ?1 LIMIT 1", params![workspace_id], |_| Ok(()))
            .optional()
            .map(|r| r.is_some())
            .map_err(db_error)
    }
}

fn rows_of(folder: &Path, manifest: &WorkspaceManifest, source: &str) -> Vec<Row> {
    if let Some(tab_id) = source.strip_prefix("tab:") {
        let Some(tab) = manifest.tabs.iter().find(|t| t.id == tab_id) else { return Vec::new() };
        let board = crate::paths::safe_join(folder, &tab.file)
            .ok()
            .and_then(|p| std::fs::read(p).ok())
            .and_then(|bytes| crate::board::load::parse(&bytes).ok())
            .map(|b| b.tldraw)
            .unwrap_or(Value::Null);
        return extract::tab_rows(folder, tab, &board);
    }
    source.strip_prefix("video:").and_then(|id| extract::video_row(folder, id, manifest)).into_iter().collect()
}

/// The index file: `~/Library/Caches/Inkboard/search.sqlite` (03 §1).
pub fn default_path() -> PathBuf {
    crate::paths::home_dir().join("Library/Caches/Inkboard/search.sqlite")
}

/// A snippet with its match marks as Markdown bold, for agents.
pub fn snippet_markdown(snippet: &str) -> String {
    snippet.replace([MARK_START, MARK_END], "**")
}

#[cfg(test)]
mod tests;
