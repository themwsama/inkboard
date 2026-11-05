//! Tab files: load, save (with backups and the mirror), restore from backup, export.
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::Value;

use super::Core;
use crate::board::{history, load, save, BoardFile};
use crate::error::{AppError, AppResult};
use crate::features::Feature;
use crate::mirror;
use crate::watcher::BeforeMerge;
use crate::workspace::atomic;
use crate::workspace::manifest::slug_of;

pub const BACKUP_EVERY: Duration = Duration::from_secs(10 * 60);

#[derive(Default)]
pub struct TabSaveState {
    last_rev: u64,
    saved_at: String,
    last_backup: Option<Instant>,
    last_saved: Option<Arc<Vec<u8>>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveResult {
    pub rev: u64,
    pub saved_at: String,
}

struct TabPaths {
    folder: PathBuf,
    board: PathBuf,
    mirror: PathBuf,
    slug: String,
    title: String,
}

impl Core {
    fn tab_paths(&self, workspace_id: &str, tab_id: &str) -> AppResult<(TabPaths, String)> {
        let (folder, manifest) = self.folder_of(workspace_id)?;
        let tab = manifest.tab(tab_id)?;
        let slug = slug_of(&tab.file).to_string();
        let paths = TabPaths {
            board: folder.join(&tab.file),
            mirror: folder.join(format!("tabs/{slug}.md")),
            folder: folder.clone(),
            slug,
            title: tab.title.clone(),
        };
        Ok((paths, tab.id.clone()))
    }

    pub fn board_load(&self, workspace_id: &str, tab_id: &str) -> AppResult<BoardFile> {
        let (paths, _) = self.tab_paths(workspace_id, tab_id)?;
        let board = load::load(&paths.board)?;
        self.known.remember_file(&paths.board);
        Ok(board)
    }

    /// Saves a snapshot. A rev older than the last one written is ignored, so only the newest wins.
    pub fn board_save(&self, workspace_id: &str, tab_id: &str, snapshot: Value, rev: u64) -> AppResult<SaveResult> {
        let (paths, id) = self.tab_paths(workspace_id, tab_id)?;
        let mut states = self.tab_states.lock().map_err(|_| AppError::new("state", "Save state is unavailable"))?;
        let state = states.entry(paths.board.clone()).or_default();
        if rev <= state.last_rev && state.last_saved.is_some() {
            return Ok(SaveResult { rev: state.last_rev, saved_at: state.saved_at.clone() });
        }
        let due = state.last_backup.is_none_or(|at| at.elapsed() >= BACKUP_EVERY);
        if due {
            if let Err(err) = history::backup_file(&paths.folder, &paths.slug, &paths.board) {
                tracing::warn!(error = %err, "backup failed");
            }
            state.last_backup = Some(Instant::now());
        }
        let bytes = serde_json::to_vec(&BoardFile::with_snapshot(&id, rev, snapshot))?;
        self.known.remember(&paths.board, atomic::sha256_hex(&bytes));
        let saved = save::write_bytes(&paths.board, &bytes)?;
        state.last_rev = rev;
        state.saved_at = saved.saved_at.clone();
        // to_vec grows by doubling; the kept copy should cost the board's size, not up to twice it.
        let mut bytes = bytes;
        bytes.shrink_to_fit();
        state.last_saved = Some(Arc::new(bytes));
        drop(states);
        self.write_mirror(&paths, &saved);
        Ok(SaveResult { rev, saved_at: saved.saved_at })
    }

    fn write_mirror(&self, paths: &TabPaths, saved: &save::Saved) {
        write_mirror_file(&paths.folder, &paths.mirror, &paths.title, &saved.board);
    }

    /// Re-renders every tab's mirror, e.g. after a linked file went missing or came back.
    pub(super) fn refresh_mirrors(&self, workspace_id: &str) -> AppResult<()> {
        let (folder, manifest) = self.folder_of(workspace_id)?;
        for tab in &manifest.tabs {
            let mirror = folder.join(format!("tabs/{}.md", slug_of(&tab.file)));
            match load::load(&folder.join(&tab.file)) {
                Ok(board) => write_mirror_file(&folder, &mirror, &tab.title, &board),
                Err(err) => tracing::warn!(error = %err, tab = %tab.id, "mirror refresh skipped a tab"),
            }
        }
        Ok(())
    }

    pub fn board_backups(&self, workspace_id: &str, tab_id: &str) -> AppResult<Vec<history::BackupInfo>> {
        let (paths, _) = self.tab_paths(workspace_id, tab_id)?;
        history::list(&paths.folder, &paths.slug)
    }

    /// Writes a backup back as the tab file and returns it. What is being replaced is backed up
    /// first, so a restore can itself be undone; the mirror is re-rendered to match.
    pub fn board_restore(&self, workspace_id: &str, tab_id: &str, backup_id: &str) -> AppResult<BoardFile> {
        let (paths, _) = self.tab_paths(workspace_id, tab_id)?;
        let bytes = history::read(&paths.folder, &paths.slug, backup_id)?;
        let board = load::parse(&bytes)?;
        let mut states = self.tab_states.lock().map_err(|_| AppError::new("state", "Save state is unavailable"))?;
        history::backup_file(&paths.folder, &paths.slug, &paths.board)?;
        self.known.remember(&paths.board, atomic::sha256_hex(&bytes));
        atomic::write_atomic(&paths.board, &bytes)?;
        states.remove(&paths.board);
        drop(states);
        write_mirror_file(&paths.folder, &paths.mirror, &paths.title, &board);
        Ok(board)
    }

    /// Before an external change is merged, the last snapshot this core wrote becomes a backup.
    pub(super) fn before_merge(&self, folder: PathBuf) -> BeforeMerge {
        let states = self.tab_states.clone();
        Arc::new(move |slug: &str| {
            let board = folder.join(format!("tabs/{slug}.board.json"));
            let bytes = states.lock().ok().and_then(|s| s.get(&board).and_then(|st| st.last_saved.clone()));
            if let Some(bytes) = bytes {
                if let Err(err) = history::backup_bytes(&folder, slug, &bytes) {
                    tracing::warn!(error = %err, "pre-merge backup failed");
                }
            }
        })
    }

    /// Writes an exported PNG or PDF to the path the user picked in the save dialog.
    pub fn export_write(&self, path: &Path, bytes: &[u8]) -> AppResult<()> {
        self.features.require(Feature::Export)?;
        let ext = path.extension().and_then(|e| e.to_str()).map(str::to_lowercase);
        // Board exports are PNG or PDF; Export as Word writes a sheet chain as .docx (07 §7).
        if !matches!(ext.as_deref(), Some("png" | "pdf" | "docx")) || !path.is_absolute() {
            return Err(AppError::invalid("Exports are saved as .png, .pdf or .docx"));
        }
        atomic::write_atomic(path, bytes).map(|_| ())
    }
}

fn write_mirror_file(folder: &Path, mirror_path: &Path, title: &str, board: &BoardFile) {
    let links = crate::links::store::load_cached(folder);
    let files = mirror::FileContext { folder, links: &links };
    let text = mirror::render(&board.tab_id, title, board.rev, &board.tldraw, &files);
    if let Err(err) = atomic::write_atomic(mirror_path, text.as_bytes()) {
        tracing::error!(error = %err, "mirror write failed");
    }
}
