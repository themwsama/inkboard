//! "Clean up unused files…" (07 §8): a scan the user confirms, then an apply that only runs when a
//! fresh scan still matches what was confirmed. Needs the `fileImport` feature.
use super::Core;
use crate::error::{AppError, AppResult};
use crate::features::Feature;
use crate::links::cleanup::{self, CleanupScan};
use crate::links::store;

const MSG_CHANGED: &str = "The unused files changed. Check again.";

impl Core {
    /// What a cleanup would remove from the inkboard. Callers flush unsaved boards first.
    pub fn assets_cleanup_scan(&self, workspace_id: &str) -> AppResult<CleanupScan> {
        self.features.require(Feature::FileImport)?;
        let (folder, manifest) = self.folder_of(workspace_id)?;
        let _guard = self.links_guard()?;
        Ok(cleanup::scan(&folder, &manifest)?.scan)
    }

    /// Moves the unused files to the Trash and forgets the unused links, but only if a new scan
    /// equals `expected`; otherwise returns `conflict` so the UI can scan again. Returns what was removed.
    pub fn assets_cleanup_apply(&self, workspace_id: &str, expected: &CleanupScan) -> AppResult<CleanupScan> {
        self.features.require(Feature::FileImport)?;
        let (folder, manifest) = self.folder_of(workspace_id)?;
        let guard = self.links_guard()?;
        let plan = cleanup::scan(&folder, &manifest)?;
        if plan.scan != *expected {
            return Err(AppError::conflict(MSG_CHANGED));
        }
        let paths: Vec<_> = plan.scan.files.iter().map(|rel| folder.join(rel)).collect();
        if !paths.is_empty() {
            self.trasher.trash(&paths)?;
        }
        if !plan.link_ids.is_empty() {
            // `try_load` errors on an unreadable file, so it is never written over.
            let mut file = store::try_load(&folder)?;
            plan.link_ids.iter().for_each(|id| drop(file.links.remove(id)));
            store::save(&folder, &file)?;
        }
        drop(guard);
        self.refresh_mirrors(workspace_id)?;
        Ok(plan.scan)
    }
}

#[cfg(test)]
mod tests;
