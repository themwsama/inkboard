//! Moving files to the macOS Trash, behind a trait so tests never touch the real Trash.
use std::path::PathBuf;

use crate::error::{AppError, AppResult};

pub trait Trasher: Send + Sync {
    fn trash(&self, paths: &[PathBuf]) -> AppResult<()>;
}

pub struct SystemTrash;

impl Trasher for SystemTrash {
    fn trash(&self, paths: &[PathBuf]) -> AppResult<()> {
        let existing: Vec<&PathBuf> = paths.iter().filter(|p| p.exists()).collect();
        if existing.is_empty() {
            return Ok(());
        }
        trash::delete_all(existing)
            .map_err(|e| AppError::new("trash", "Could not move the file to the Trash").with_detail(e.to_string()))
    }
}

#[cfg(test)]
pub mod fake {
    use super::*;
    use std::sync::Mutex;

    /// Moves files into a temporary "Trash" folder and records them.
    pub struct FakeTrash {
        pub dir: tempfile::TempDir,
        pub trashed: Mutex<Vec<PathBuf>>,
    }

    impl Default for FakeTrash {
        fn default() -> Self {
            Self { dir: tempfile::tempdir().unwrap(), trashed: Mutex::new(Vec::new()) }
        }
    }

    impl Trasher for FakeTrash {
        fn trash(&self, paths: &[PathBuf]) -> AppResult<()> {
            for path in paths.iter().filter(|p| p.exists()) {
                let target = self.dir.path().join(path.file_name().unwrap());
                std::fs::rename(path, &target).map_err(|e| AppError::io("trash", &e))?;
                self.trashed.lock().unwrap().push(path.clone());
            }
            Ok(())
        }
    }
}
