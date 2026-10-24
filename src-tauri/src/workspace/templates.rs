//! Files written when an inkboard is created: `AGENTS.md`, `CLAUDE.md`, and the Welcome inkboard.
use std::path::Path;

use crate::error::{AppError, AppResult};
use crate::workspace::atomic::{self, sha256_hex};

const AGENTS_TEMPLATE: &str = include_str!("../../resources/templates/AGENTS.md");
const DIAGRAM_GUIDANCE: &str = include_str!("../../resources/templates/diagram-guidance.md");

pub const CLAUDE_MD: &str = "@AGENTS.md\n";
pub const FIRST_TAB_TITLE: &str = "Tab 1";
pub const NEW_TAB_TITLE: &str = "Untitled";
pub const WELCOME_NAME: &str = "Welcome";
pub const WELCOME_TAB_TITLE: &str = "Getting started";
pub const TEMPLATE_BLANK: &str = "blank";
pub const TEMPLATE_WELCOME: &str = "welcome";

/// The hash of the `AGENTS.md` Inkboard last wrote, so a copy the user edited is never replaced.
const TEMPLATE_HASH_FILE: &str = ".inkboard/agents-md.sha256";

pub fn agents_md(name: &str) -> String {
    AGENTS_TEMPLATE.replace("{{name}}", name).replace("{{diagram_guidance}}", DIAGRAM_GUIDANCE.trim_end())
}

/// Writes `AGENTS.md` and `CLAUDE.md` when they are missing (05 §8). An `AGENTS.md` that still
/// matches what Inkboard last wrote is brought up to date (a renamed inkboard, a newer template);
/// one the user edited is left alone.
pub fn ensure_agent_files(folder: &Path, name: &str) -> AppResult<()> {
    let wanted = agents_md(name);
    let wanted_hash = sha256_hex(wanted.as_bytes());
    let agents = folder.join("AGENTS.md");
    let stored = std::fs::read_to_string(folder.join(TEMPLATE_HASH_FILE)).ok().map(|s| s.trim().to_string());
    let write = match std::fs::read(&agents) {
        Ok(current) => {
            let current_hash = sha256_hex(&current);
            current_hash != wanted_hash && stored.as_deref() == Some(current_hash.as_str())
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => true,
        Err(err) => return Err(AppError::io("read AGENTS.md", &err)),
    };
    if write {
        atomic::write_atomic(&agents, wanted.as_bytes())?;
    }
    let current_hash = std::fs::read(&agents).map(|b| sha256_hex(&b)).ok();
    if current_hash.as_deref() == Some(wanted_hash.as_str()) && stored.as_deref() != Some(wanted_hash.as_str()) {
        atomic::write_atomic(&folder.join(TEMPLATE_HASH_FILE), wanted_hash.as_bytes())?;
    }
    let claude = folder.join("CLAUDE.md");
    if !claude.exists() {
        atomic::write_atomic(&claude, CLAUDE_MD.as_bytes())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn agents_md_fills_placeholders() {
        let md = agents_md("Physics 101");
        assert!(md.starts_with("# Inkboard: Physics 101\n"));
        assert!(md.contains("Prefer add_diagram"));
        assert!(!md.contains("{{"));
    }

    #[test]
    fn missing_files_are_written() {
        let dir = tempfile::tempdir().unwrap();
        ensure_agent_files(dir.path(), "Physics").unwrap();
        assert_eq!(std::fs::read_to_string(dir.path().join("AGENTS.md")).unwrap(), agents_md("Physics"));
        assert_eq!(std::fs::read_to_string(dir.path().join("CLAUDE.md")).unwrap(), "@AGENTS.md\n");
    }

    #[test]
    fn an_unmodified_copy_follows_a_rename() {
        let dir = tempfile::tempdir().unwrap();
        ensure_agent_files(dir.path(), "Physics").unwrap();
        ensure_agent_files(dir.path(), "Physics 101").unwrap();
        assert!(std::fs::read_to_string(dir.path().join("AGENTS.md")).unwrap().starts_with("# Inkboard: Physics 101"));
    }

    #[test]
    fn an_edited_copy_is_never_overwritten() {
        let dir = tempfile::tempdir().unwrap();
        ensure_agent_files(dir.path(), "Physics").unwrap();
        std::fs::write(dir.path().join("AGENTS.md"), "my own rules").unwrap();
        std::fs::write(dir.path().join("CLAUDE.md"), "@AGENTS.md\nmore").unwrap();
        ensure_agent_files(dir.path(), "Physics 101").unwrap();
        assert_eq!(std::fs::read_to_string(dir.path().join("AGENTS.md")).unwrap(), "my own rules");
        assert_eq!(std::fs::read_to_string(dir.path().join("CLAUDE.md")).unwrap(), "@AGENTS.md\nmore");
    }

    #[test]
    fn a_copy_written_before_hashes_existed_is_kept_when_it_differs() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("AGENTS.md"), agents_md("Old name")).unwrap();
        ensure_agent_files(dir.path(), "New name").unwrap();
        assert!(std::fs::read_to_string(dir.path().join("AGENTS.md")).unwrap().starts_with("# Inkboard: Old name"));
    }
}
