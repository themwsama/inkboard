//! Root resolution, name validation, slugs and safe joins (no traversal out of a folder).
use std::collections::HashSet;
use std::path::{Component, Path, PathBuf};

use crate::error::{AppError, AppResult};

const MAX_NAME_CHARS: usize = 120;
const FALLBACK_SLUG: &str = "untitled";

/// The notes root: `INKBOARD_ROOT` wins, then the saved setting, then `~/Notes`.
pub fn default_root() -> PathBuf {
    if let Some(root) = std::env::var_os("INKBOARD_ROOT").filter(|v| !v.is_empty()) {
        return PathBuf::from(root);
    }
    home_dir().join("Notes")
}

pub fn home_dir() -> PathBuf {
    std::env::var_os("HOME").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/"))
}

/// Inkboard names: any characters except `/` and `:`, not empty, not hidden. An inkboard name is a
/// folder name, and Finder shows `:` as `/`.
pub fn validate_name(raw: &str) -> AppResult<String> {
    let name = validate_tab_title(raw)?;
    if name.contains(':') {
        return Err(AppError::invalid("A name can't contain / or :"));
    }
    Ok(name)
}

/// Tab titles: like inkboard names, but `:` is allowed, since a tab's file is named by its slug
/// (`Video: <title>`, 06 §3).
pub fn validate_tab_title(raw: &str) -> AppResult<String> {
    let name = raw.trim();
    if name.is_empty() {
        return Err(AppError::invalid("A name can't be empty"));
    }
    if name.contains('/') {
        return Err(AppError::invalid("A name can't contain / or :"));
    }
    if name.starts_with('.') {
        return Err(AppError::invalid("A name can't start with a dot"));
    }
    if name.chars().count() > MAX_NAME_CHARS {
        return Err(AppError::invalid("That name is too long"));
    }
    Ok(name.to_string())
}

/// Lowercase ASCII with `-`. Accented Latin letters lose their accent; other characters split words.
pub fn slugify(name: &str) -> String {
    let mut slug = String::with_capacity(name.len());
    for ch in name.chars().flat_map(fold_char) {
        if ch.is_ascii_alphanumeric() {
            slug.push(ch.to_ascii_lowercase());
        } else if !slug.ends_with('-') && !slug.is_empty() {
            slug.push('-');
        }
    }
    let trimmed = slug.trim_end_matches('-');
    if trimmed.is_empty() {
        FALLBACK_SLUG.to_string()
    } else {
        trimmed.to_string()
    }
}

fn fold_char(ch: char) -> Vec<char> {
    let folded = match ch {
        'à'..='å' | 'À'..='Å' => "a",
        'æ' | 'Æ' => "ae",
        'ç' | 'Ç' => "c",
        'è'..='ë' | 'È'..='Ë' => "e",
        'ì'..='ï' | 'Ì'..='Ï' => "i",
        'ñ' | 'Ñ' => "n",
        'ò'..='ö' | 'ø' | 'Ò'..='Ö' | 'Ø' => "o",
        'ù'..='ü' | 'Ù'..='Ü' => "u",
        'ý' | 'ÿ' | 'Ý' => "y",
        'ß' => "ss",
        _ => return vec![ch],
    };
    folded.chars().collect()
}

/// `base`, or `base-2`, `base-3`, … whichever is not taken.
pub fn unique_slug(base: &str, taken: &HashSet<String>) -> String {
    if !taken.contains(base) {
        return base.to_string();
    }
    (2..).map(|n| format!("{base}-{n}")).find(|candidate| !taken.contains(candidate)).expect("an unused suffix exists")
}

/// Joins a relative path under `root`, rejecting absolute paths, `..`, and symlinks that leave `root`.
pub fn safe_join(root: &Path, rel: &str) -> AppResult<PathBuf> {
    let rel_path = Path::new(rel);
    if rel.is_empty() || rel_path.is_absolute() {
        return Err(AppError::invalid("Path must be relative to the inkboard"));
    }
    if rel_path.components().any(|c| !matches!(c, Component::Normal(_) | Component::CurDir)) {
        return Err(AppError::invalid("Path leaves the inkboard"));
    }
    let joined = root.join(rel_path);
    let canonical_root = root.canonicalize().map_err(|e| AppError::io("open the inkboard folder", &e))?;
    let existing = deepest_existing(&joined);
    let canonical = existing.canonicalize().map_err(|e| AppError::io("resolve a path", &e))?;
    if !canonical.starts_with(&canonical_root) {
        return Err(AppError::invalid("Path leaves the inkboard"));
    }
    Ok(joined)
}

fn deepest_existing(path: &Path) -> &Path {
    let mut current = path;
    while !current.exists() {
        match current.parent() {
            Some(parent) => current = parent,
            None => break,
        }
    }
    current
}

/// Paths under the home folder are written with `~` (mirror, UI).
pub fn tilde(path: &Path) -> String {
    let home = home_dir();
    match path.strip_prefix(&home) {
        Ok(rest) if rest.as_os_str().is_empty() => "~".to_string(),
        Ok(rest) => format!("~/{}", rest.display()),
        Err(_) => path.display().to_string(),
    }
}

/// An existing, writable directory.
pub fn check_writable_dir(path: &Path) -> AppResult<()> {
    if !path.is_dir() {
        return Err(AppError::new("root_invalid", "That folder doesn't exist"));
    }
    // Unique per call: threads probing the same folder must not remove each other's file.
    let probe = path.join(format!(".inkboard-write-test-{}", uuid::Uuid::new_v4().simple()));
    std::fs::write(&probe, b"")
        .and_then(|_| match std::fs::remove_file(&probe) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            other => other,
        })
        .map_err(|e| AppError::new("root_invalid", "Inkboard can't write to that folder").with_detail(e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use rstest::rstest;

    #[rstest]
    #[case("Lecture 1", "lecture-1")]
    #[case("  Física: déjà vu  ", "fisica-deja-vu")]
    #[case("日本語", "untitled")]
    #[case("Video: Entropy explained!", "video-entropy-explained")]
    #[case("a--b__c", "a-b-c")]
    #[case("---", "untitled")]
    fn slugs(#[case] name: &str, #[case] slug: &str) {
        assert_eq!(slugify(name), slug);
    }

    #[test]
    fn unique_slug_adds_suffixes() {
        let taken: HashSet<String> = ["tab-1", "tab-1-2"].iter().map(|s| s.to_string()).collect();
        assert_eq!(unique_slug("tab-1", &taken), "tab-1-3");
        assert_eq!(unique_slug("other", &taken), "other");
    }

    #[rstest]
    #[case("")]
    #[case("   ")]
    #[case("a/b")]
    #[case("a:b")]
    #[case(".hidden")]
    fn invalid_names(#[case] name: &str) {
        assert_eq!(validate_name(name).unwrap_err().code, "invalid_input");
    }

    #[test]
    fn tab_titles_may_hold_a_colon_but_inkboard_names_may_not() {
        assert_eq!(validate_tab_title(" Video: Entropy ").unwrap(), "Video: Entropy");
        assert!(validate_tab_title("a/b").is_err() && validate_tab_title(".x").is_err());
        assert!(validate_name("Video: Entropy").is_err());
    }

    #[test]
    fn valid_names_are_trimmed() {
        assert_eq!(validate_name("  Physics 101 ").unwrap(), "Physics 101");
    }

    #[test]
    fn safe_join_rejects_traversal_and_absolute_paths() {
        let dir = tempfile::tempdir().unwrap();
        assert!(safe_join(dir.path(), "../x").is_err());
        assert!(safe_join(dir.path(), "tabs/../../x").is_err());
        assert!(safe_join(dir.path(), "/etc/passwd").is_err());
        assert!(safe_join(dir.path(), "tabs/new.board.json").is_ok());
    }

    #[test]
    fn safe_join_rejects_symlinks_leaving_the_root() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(outside.path(), dir.path().join("link")).unwrap();
        assert!(safe_join(dir.path(), "link/file.txt").is_err());
    }

    #[test]
    fn tilde_shortens_home_paths() {
        let p = home_dir().join("Notes/Welcome");
        assert_eq!(tilde(&p), "~/Notes/Welcome");
        assert_eq!(tilde(Path::new("/Volumes/USB/x")), "/Volumes/USB/x");
    }

    #[test]
    fn writable_dir_check() {
        let dir = tempfile::tempdir().unwrap();
        assert!(check_writable_dir(dir.path()).is_ok());
        assert_eq!(check_writable_dir(&dir.path().join("nope")).unwrap_err().code, "root_invalid");
    }

    #[test]
    fn concurrent_probes_of_one_folder_all_pass_and_leave_nothing() {
        let dir = tempfile::tempdir().unwrap();
        std::thread::scope(|scope| {
            for _ in 0..8 {
                scope.spawn(|| {
                    for _ in 0..50 {
                        check_writable_dir(dir.path()).unwrap();
                    }
                });
            }
        });
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
    }
}
