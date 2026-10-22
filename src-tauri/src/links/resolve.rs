//! Re-resolving a link (07 §2): inside the inkboard, bookmark, last known path, file identity.
use std::path::{Path, PathBuf};

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;

use super::locator::{identity_of, Locator, Lookup};
use super::model::{LinkEntry, Status};
use crate::paths;

/// The entry after resolution, and whether the file's content changed (derived files are stale).
#[derive(Debug, Clone, PartialEq)]
pub struct Resolution {
    pub entry: LinkEntry,
    pub content_changed: bool,
}

pub fn now_iso() -> String {
    chrono::Utc::now().format("%Y-%m-%dT%H:%M:%SZ").to_string()
}

/// A path the core may read: absolute and a regular file.
pub fn is_servable(path: &Path) -> bool {
    path.is_absolute() && std::fs::metadata(path).is_ok_and(|m| m.is_file())
}

pub fn resolve(folder: &Path, entry: &LinkEntry, locator: &dyn Locator) -> Resolution {
    if let Some(path) = inside_inkboard(folder, entry) {
        return found(folder, entry, &path, false, locator);
    }
    if let Some((path, stale)) = by_bookmark(entry, locator) {
        return found(folder, entry, &path, stale, locator);
    }
    let last = PathBuf::from(&entry.path);
    if is_servable(&last) {
        return found(folder, entry, &last, false, locator);
    }
    let status = match entry.identity.volume_uuid.as_deref() {
        Some(uuid) => match locator.find_by_id(uuid, entry.identity.file_id) {
            Lookup::Found(path) if is_servable(&path) => return found(folder, entry, &path, false, locator),
            Lookup::Offline => Status::Offline,
            _ => Status::Missing,
        },
        None => Status::Missing,
    };
    Resolution { entry: LinkEntry { status, resolved_at: now_iso(), ..entry.clone() }, content_changed: false }
}

fn inside_inkboard(folder: &Path, entry: &LinkEntry) -> Option<PathBuf> {
    let path = paths::safe_join(folder, entry.rel_path.as_deref()?).ok()?;
    is_servable(&path).then_some(path)
}

fn by_bookmark(entry: &LinkEntry, locator: &dyn Locator) -> Option<(PathBuf, bool)> {
    let data = BASE64.decode(entry.bookmark.as_deref()?).ok()?;
    let (path, stale) = locator.resolve_bookmark(&data)?;
    is_servable(&path).then_some((path, stale))
}

/// The relative path of a file inside the inkboard folder, so the link survives moving the folder.
pub fn rel_path_in(folder: &Path, path: &Path) -> Option<String> {
    let folder = folder.canonicalize().ok()?;
    let path = path.canonicalize().ok()?;
    Some(path.strip_prefix(&folder).ok()?.to_string_lossy().into_owned())
}

pub fn encode_bookmark(path: &Path, locator: &dyn Locator) -> Option<String> {
    locator.bookmark(path).map(|data| BASE64.encode(data))
}

fn found(folder: &Path, entry: &LinkEntry, path: &Path, stale: bool, locator: &dyn Locator) -> Resolution {
    let Ok(identity) = identity_of(path, locator) else {
        return Resolution {
            entry: LinkEntry { status: Status::Missing, resolved_at: now_iso(), ..entry.clone() },
            content_changed: false,
        };
    };
    let path_text = path.to_string_lossy().into_owned();
    let moved = path_text != entry.path || identity.file_id != entry.identity.file_id;
    let bookmark = if stale || moved || entry.bookmark.is_none() {
        encode_bookmark(path, locator).or_else(|| entry.bookmark.clone())
    } else {
        entry.bookmark.clone()
    };
    let content_changed = !identity.same_content(&entry.identity);
    Resolution {
        entry: LinkEntry {
            path: path_text,
            rel_path: rel_path_in(folder, path),
            bookmark,
            identity,
            status: Status::Ok,
            resolved_at: now_iso(),
            ..entry.clone()
        },
        content_changed,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::links::locator::fake::FakeLocator;
    use crate::links::model::{Identity, LinkKind};

    struct Setup {
        _dir: tempfile::TempDir,
        folder: PathBuf,
        outside: PathBuf,
    }

    fn setup() -> Setup {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("board");
        let outside = dir.path().join("docs");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        Setup { folder: folder.canonicalize().unwrap(), outside: outside.canonicalize().unwrap(), _dir: dir }
    }

    fn locator() -> FakeLocator {
        FakeLocator { volume: Some("VOL".into()), ..Default::default() }
    }

    fn linked(path: &Path, locator: &FakeLocator) -> LinkEntry {
        LinkEntry {
            name: path.file_name().unwrap().to_string_lossy().into_owned(),
            kind: LinkKind::Pdf,
            path: path.to_string_lossy().into_owned(),
            rel_path: None,
            bookmark: encode_bookmark(path, locator),
            identity: identity_of(path, locator).unwrap(),
            derived: Default::default(),
            status: Status::Ok,
            added_at: now_iso(),
            resolved_at: String::new(),
        }
    }

    #[test]
    fn an_untouched_file_resolves_without_a_new_bookmark() {
        let s = setup();
        let loc = locator();
        let file = s.outside.join("a.pdf");
        std::fs::write(&file, b"%PDF-1").unwrap();
        let entry = linked(&file, &loc);
        let calls = *loc.bookmark_calls.lock().unwrap();
        let r = resolve(&s.folder, &entry, &loc);
        assert_eq!(r.entry.status, Status::Ok);
        assert!(!r.content_changed);
        assert_eq!(*loc.bookmark_calls.lock().unwrap(), calls);
    }

    #[test]
    fn a_moved_file_is_followed_by_its_bookmark_and_the_path_updated() {
        let s = setup();
        let loc = locator();
        let file = s.outside.join("a.pdf");
        std::fs::write(&file, b"%PDF-1").unwrap();
        let entry = linked(&file, &loc);
        let moved = s.outside.join("renamed.pdf");
        std::fs::rename(&file, &moved).unwrap();
        loc.moves.lock().unwrap().insert(file.clone(), moved.clone());
        let r = resolve(&s.folder, &entry, &loc);
        assert_eq!(r.entry.status, Status::Ok);
        assert_eq!(r.entry.path, moved.to_string_lossy());
        assert_ne!(r.entry.bookmark, entry.bookmark, "a stale bookmark is re-created");
    }

    #[test]
    fn a_file_replaced_in_place_is_accepted_with_its_new_identity() {
        let s = setup();
        let loc = locator();
        let file = s.outside.join("a.pdf");
        std::fs::write(&file, b"%PDF-1").unwrap();
        let entry = LinkEntry { bookmark: None, ..linked(&file, &loc) };
        // An atomic save: a new file renamed over the old one.
        let tmp = s.outside.join("a.pdf.sb-tmp");
        std::fs::write(&tmp, b"%PDF-1 longer").unwrap();
        std::fs::rename(&tmp, &file).unwrap();
        let r = resolve(&s.folder, &entry, &loc);
        assert_eq!(r.entry.status, Status::Ok);
        assert_ne!(r.entry.identity.file_id, entry.identity.file_id);
        assert!(r.content_changed);
        assert!(r.entry.bookmark.is_some());
    }

    #[test]
    fn a_file_found_by_id_after_the_bookmark_fails() {
        let s = setup();
        let loc = locator();
        let file = s.outside.join("a.pdf");
        std::fs::write(&file, b"%PDF-1").unwrap();
        let entry = LinkEntry { bookmark: None, ..linked(&file, &loc) };
        let moved = s.outside.join("b.pdf");
        std::fs::rename(&file, &moved).unwrap();
        loc.by_id.lock().unwrap().insert(entry.identity.file_id, moved.clone());
        let r = resolve(&s.folder, &entry, &loc);
        assert_eq!(r.entry.status, Status::Ok);
        assert_eq!(r.entry.path, moved.to_string_lossy());
    }

    #[test]
    fn a_deleted_file_is_missing_and_keeps_its_last_known_path() {
        let s = setup();
        let loc = locator();
        let file = s.outside.join("a.pdf");
        std::fs::write(&file, b"%PDF-1").unwrap();
        let entry = linked(&file, &loc);
        std::fs::remove_file(&file).unwrap();
        let r = resolve(&s.folder, &entry, &loc);
        assert_eq!(r.entry.status, Status::Missing);
        assert_eq!(r.entry.path, entry.path);
    }

    #[test]
    fn a_file_on_an_unmounted_volume_is_offline() {
        let s = setup();
        let loc = FakeLocator { offline: true, ..locator() };
        let entry = LinkEntry {
            path: "/Volumes/USB/scan.png".into(),
            identity: Identity { volume_uuid: Some("USB".into()), file_id: 9, size: 1, mtime: String::new() },
            ..linked(
                &{
                    let f = s.outside.join("x.pdf");
                    std::fs::write(&f, b"x").unwrap();
                    f
                },
                &loc,
            )
        };
        let entry = LinkEntry { bookmark: None, ..entry };
        assert_eq!(resolve(&s.folder, &entry, &loc).entry.status, Status::Offline);
    }

    #[test]
    fn a_file_inside_the_inkboard_survives_moving_the_folder() {
        let s = setup();
        let loc = locator();
        let file = s.folder.join("refs/a.pdf");
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(&file, b"%PDF-1").unwrap();
        let entry = resolve(&s.folder, &LinkEntry { bookmark: None, ..linked(&file, &loc) }, &loc).entry;
        assert_eq!(entry.rel_path.as_deref(), Some("refs/a.pdf"));
        let moved_folder = s.outside.join("board-moved");
        std::fs::rename(&s.folder, &moved_folder).unwrap();
        let r = resolve(&moved_folder, &LinkEntry { bookmark: None, ..entry }, &loc);
        assert_eq!(r.entry.status, Status::Ok);
        assert!(r.entry.path.starts_with(&*moved_folder.to_string_lossy()));
    }

    #[test]
    fn a_rel_path_cannot_escape_the_inkboard() {
        let s = setup();
        let loc = locator();
        let secret = s.outside.join("secret.pdf");
        std::fs::write(&secret, b"%PDF-1").unwrap();
        let entry = LinkEntry {
            rel_path: Some("../docs/secret.pdf".into()),
            path: "/nowhere/x.pdf".into(),
            bookmark: None,
            identity: Identity::default(),
            ..linked(&secret, &loc)
        };
        assert_eq!(resolve(&s.folder, &entry, &loc).entry.status, Status::Missing);
    }

    #[test]
    fn a_relative_or_directory_path_is_never_used() {
        assert!(!is_servable(Path::new("relative.pdf")));
        assert!(!is_servable(&std::env::temp_dir()));
    }
}
