//! Linked and generated files (07): the link and asset commands. Adding files needs the
//! `fileImport` feature; resolving, relocating and opening work without it, so items created
//! earlier still render, open and re-resolve.
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::json;

use super::Core;
use crate::assets;
use crate::error::{AppError, AppResult};
use crate::features::Feature;
use crate::links::model::{AssetRef, FileStatus, LinkKind, LinkRecord, LinkRef};
use crate::links::{self, protocol, store};

/// What `asset_open` opens: a linked original or a generated file.
#[derive(Debug, Clone, Deserialize)]
#[serde(untagged, rename_all = "camelCase")]
pub enum OpenTarget {
    Link {
        #[serde(rename = "linkId")]
        link_id: String,
    },
    Asset {
        #[serde(rename = "assetPath")]
        asset_path: String,
    },
}

/// Whether a file is opened in its default app or, when Inkboard does not open it, shown in Finder.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OpenAction {
    Open(PathBuf),
    Reveal(PathBuf),
}

/// A link record with the id it has in its own inkboard, for the clipboard.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipRecord {
    pub link_id: String,
    pub record: LinkRecord,
}

impl Core {
    pub fn link_add(
        &self,
        workspace_id: &str,
        source: Option<&Path>,
        record: Option<&LinkRecord>,
    ) -> AppResult<LinkRef> {
        self.features.require(Feature::FileImport)?;
        let (folder, _) = self.folder_of(workspace_id)?;
        let _guard = self.links_guard()?;
        match (source, record) {
            (Some(path), None) if path.is_absolute() => links::add_path(&folder, path, self.locator.as_ref()),
            (None, Some(record)) => links::add_record(&folder, record, self.locator.as_ref()),
            _ => Err(AppError::invalid("Give either an absolute file path or a link record")),
        }
    }

    /// Links a file picked with Locate… to replace an item of kind `replaces` (01 §12.2).
    pub fn link_add_replacement(&self, workspace_id: &str, source: &Path, replaces: LinkKind) -> AppResult<LinkRef> {
        self.features.require(Feature::FileImport)?;
        let (folder, _) = self.folder_of(workspace_id)?;
        if !source.is_absolute() {
            return Err(AppError::invalid("Pick a file on this Mac"));
        }
        let _guard = self.links_guard()?;
        links::add_replacement(&folder, source, replaces, self.locator.as_ref())
    }

    /// Re-resolves links and checks generated files. Status changes are saved, emitted as
    /// `link-status-changed`, and reflected in the mirrors.
    pub fn link_resolve(
        &self,
        workspace_id: &str,
        link_ids: Option<&[String]>,
        asset_paths: Option<&[String]>,
    ) -> AppResult<Vec<FileStatus>> {
        let (folder, _) = self.folder_of(workspace_id)?;
        let guard = self.links_guard()?;
        let before = store::load(&folder);
        let mut statuses = links::resolve_links(&folder, link_ids, self.locator.as_ref())?;
        drop(guard);
        let changed: Vec<&FileStatus> = statuses
            .iter()
            .filter(|s| s.link_id.as_ref().and_then(|id| before.links.get(id)).is_some_and(|e| e.status != s.status))
            .collect();
        if !changed.is_empty() {
            changed.iter().for_each(|status| self.emit_status(workspace_id, status));
            self.refresh_mirrors(workspace_id)?;
        }
        statuses.extend(asset_paths.unwrap_or_default().iter().map(|p| assets::status(&folder, p)));
        Ok(statuses)
    }

    pub fn link_relocate(&self, workspace_id: &str, link_id: &str, new_path: &Path) -> AppResult<FileStatus> {
        let (folder, _) = self.folder_of(workspace_id)?;
        if !new_path.is_absolute() {
            return Err(AppError::invalid("Pick a file on this Mac"));
        }
        let status = {
            let _guard = self.links_guard()?;
            links::relocate(&folder, link_id, new_path, self.locator.as_ref())?
        };
        self.emit_status(workspace_id, &status);
        self.refresh_mirrors(workspace_id)?;
        Ok(status)
    }

    /// The link records of copied items, so another inkboard can paste them (07 §4).
    pub fn link_records(&self, workspace_id: &str, link_ids: &[String]) -> AppResult<Vec<ClipRecord>> {
        let (folder, _) = self.folder_of(workspace_id)?;
        Ok(links::records(&folder, link_ids)
            .into_iter()
            .map(|(link_id, record)| ClipRecord { link_id, record })
            .collect())
    }

    /// A linked Word document as `.docx` bytes, for "Edit as sheets" (07 §7). Needs `fileImport`,
    /// since it brings a file's content into the inkboard. The original is only read.
    pub fn link_source(&self, workspace_id: &str, link_id: &str) -> AppResult<Vec<u8>> {
        self.features.require(Feature::FileImport)?;
        let (folder, _) = self.folder_of(workspace_id)?;
        links::word_source(&folder, link_id)
    }

    pub fn asset_save(&self, workspace_id: &str, bytes: &[u8], name: &str) -> AppResult<AssetRef> {
        self.features.require(Feature::FileImport)?;
        let (folder, _) = self.folder_of(workspace_id)?;
        assets::save_image(&folder, bytes, name)
    }

    pub fn asset_copy(&self, workspace_id: &str, from_workspace_id: &str, path: &str) -> AppResult<AssetRef> {
        self.features.require(Feature::FileImport)?;
        let (folder, _) = self.folder_of(workspace_id)?;
        let (from, _) = self.folder_of(from_workspace_id)?;
        assets::copy_from(&from, path, &folder)
    }

    /// The absolute path of a generated file, for the webview's asset protocol.
    pub fn asset_path(&self, workspace_id: &str, path: &str) -> AppResult<PathBuf> {
        let (folder, _) = self.folder_of(workspace_id)?;
        assets::resolve_path(&folder, path)
    }

    /// What `asset_open` does with a file: opens it in its default app only when it is an accepted
    /// type matching its item (07 §1), and otherwise shows it in Finder. Originals are never changed.
    pub fn open_target(&self, workspace_id: &str, target: &OpenTarget) -> AppResult<OpenAction> {
        let (folder, _) = self.folder_of(workspace_id)?;
        let (path, kind) = match target {
            OpenTarget::Link { link_id } => {
                let (path, kind) = links::original_path(&folder, link_id)?;
                (path, Some(kind))
            }
            OpenTarget::Asset { asset_path } => (assets::resolve_path(&folder, asset_path)?, None),
        };
        if !path.exists() {
            return Err(AppError::not_found("That file can't be found"));
        }
        Ok(if links::open::is_openable(&path, kind) { OpenAction::Open(path) } else { OpenAction::Reveal(path) })
    }

    /// The paths of files copied in Finder, for a file paste.
    pub fn clipboard_files(&self) -> AppResult<Vec<String>> {
        self.features.require(Feature::FileImport)?;
        Ok(crate::pasteboard::file_paths())
    }

    /// Answers an `inklink://localhost/<linkId>` request for the open inkboard.
    pub fn inklink_response(&self, uri_path: &str) -> tauri::http::Response<Vec<u8>> {
        let folder = self.open_workspace_id().and_then(|id| self.folder_of(&id).ok()).map(|(f, _)| f);
        protocol::respond(folder.as_deref(), uri_path)
    }

    fn emit_status(&self, workspace_id: &str, status: &FileStatus) {
        let mut payload = json!({ "workspaceId": workspace_id, "status": status.status });
        if let Some(id) = &status.link_id {
            payload["linkId"] = json!(id);
        }
        if let Some(path) = &status.asset_path {
            payload["assetPath"] = json!(path);
        }
        if let Some(location) = &status.location {
            payload["location"] = json!(location);
        }
        self.sink.emit("link-status-changed", payload);
    }

    pub(super) fn links_guard(&self) -> AppResult<std::sync::MutexGuard<'_, ()>> {
        self.links_lock.lock().map_err(|_| AppError::new("state", "Link state is unavailable"))
    }
}
