//! Reads and writes `links.json`. It is ordinary workspace content that agents and Finder can edit,
//! so it is parsed as untrusted input: a bad entry is kept aside, a bad file is set aside (03 §10).
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::SystemTime;

use serde_json::{json, Map, Value};

use super::model::{is_link_id, LinkEntry, LinksFile};
use crate::error::{AppError, AppResult};
use crate::workspace::atomic;

pub const LINKS_FILE: &str = "links.json";
const VERSION: u64 = 1;

/// The links of an inkboard, for readers. Anything `try_load` refuses reads as no links, and is logged.
pub fn load(folder: &Path) -> LinksFile {
    try_load(folder).unwrap_or_else(|err| {
        tracing::error!(error = %err, "links.json could not be read; treating it as empty");
        LinksFile::default()
    })
}

/// A parsed `links.json` with the (mtime, length) it was read at.
type Cached = (SystemTime, u64, Arc<LinksFile>);

fn cache() -> &'static Mutex<HashMap<PathBuf, Cached>> {
    static CACHE: OnceLock<Mutex<HashMap<PathBuf, Cached>>> = OnceLock::new();
    CACHE.get_or_init(Default::default)
}

#[cfg(test)]
pub static PARSES: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

/// The links of an inkboard, for hot read-only paths (`inklink://`, mirror rendering), which ask
/// once per linked item. The parse is reused while `links.json` keeps its mtime and length, and
/// `save` drops it. Mutators must use `try_load`, which always reads fresh.
pub fn load_cached(folder: &Path) -> Arc<LinksFile> {
    let path = folder.join(LINKS_FILE);
    let stamp = std::fs::metadata(&path).and_then(|m| Ok((m.modified()?, m.len()))).ok();
    let Some((mtime, len)) = stamp else {
        return Arc::new(load(folder));
    };
    if let Some((m, l, file)) = cache().lock().ok().and_then(|c| c.get(&path).cloned()) {
        if m == mtime && l == len {
            return file;
        }
    }
    let file = Arc::new(load(folder));
    if let Ok(mut c) = cache().lock() {
        c.insert(path, (mtime, len, file.clone()));
    }
    file
}

/// The links of an inkboard, for code that will save them back. A missing file is empty. A file
/// that is not valid JSON is renamed `links.corrupt-<ts>.json` first, so saving never destroys it.
/// A file that cannot be read at all (permissions, IO) is an error, so nothing is written over it.
pub fn try_load(folder: &Path) -> AppResult<LinksFile> {
    let path = folder.join(LINKS_FILE);
    let bytes = match std::fs::read(&path) {
        Ok(bytes) => bytes,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(LinksFile::default()),
        Err(err) => return Err(AppError::io("read links.json", &err)),
    };
    match serde_json::from_slice::<Value>(&bytes) {
        Ok(value) => {
            #[cfg(test)]
            PARSES.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            Ok(parse(&value))
        }
        Err(err) => {
            tracing::error!(error = %err, "links.json could not be read; setting it aside");
            let aside = folder.join(format!("links.corrupt-{}.json", chrono::Utc::now().format("%Y%m%dT%H%M%S")));
            std::fs::rename(&path, &aside).map_err(|e| AppError::io("set the unreadable links.json aside", &e))?;
            Ok(LinksFile::default())
        }
    }
}

fn parse(value: &Value) -> LinksFile {
    let empty = Map::new();
    let raw = value.get("links").and_then(Value::as_object).unwrap_or(&empty);
    let mut file = LinksFile::default();
    for (id, entry) in raw {
        match serde_json::from_value::<LinkEntry>(entry.clone()) {
            Ok(parsed) if is_link_id(id) => {
                file.links.insert(id.clone(), parsed);
            }
            Ok(_) => tracing::warn!(id, "ignoring a link with an invalid id"),
            Err(err) => {
                tracing::warn!(id, error = %err, "ignoring a link entry that does not parse");
                file.unparsed.insert(id.clone(), entry.clone());
            }
        }
    }
    file
}

pub fn save(folder: &Path, file: &LinksFile) -> AppResult<()> {
    let mut links: BTreeMap<String, Value> = file.unparsed.clone();
    for (id, entry) in &file.links {
        links.insert(id.clone(), serde_json::to_value(entry)?);
    }
    let path = folder.join(LINKS_FILE);
    atomic::write_json(&path, &json!({ "version": VERSION, "links": links }))?;
    if let Ok(mut c) = cache().lock() {
        c.remove(&path);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::links::model::{Identity, LinkKind, Status};

    fn entry(path: &str) -> LinkEntry {
        LinkEntry {
            name: "a.pdf".into(),
            kind: LinkKind::Pdf,
            path: path.into(),
            rel_path: None,
            bookmark: None,
            identity: Identity::default(),
            derived: Default::default(),
            status: Status::Ok,
            added_at: "2026-10-21T09:12:00Z".into(),
            resolved_at: String::new(),
        }
    }

    #[test]
    fn missing_file_is_empty() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(load(dir.path()), LinksFile::default());
    }

    #[test]
    fn round_trips() {
        let dir = tempfile::tempdir().unwrap();
        let mut file = LinksFile::default();
        file.links.insert("l_3f2a".into(), entry("/Users/me/a.pdf"));
        save(dir.path(), &file).unwrap();
        assert_eq!(load(dir.path()), file);
        let raw: Value = serde_json::from_slice(&std::fs::read(dir.path().join(LINKS_FILE)).unwrap()).unwrap();
        assert_eq!(raw["version"], 1);
        assert_eq!(raw["links"]["l_3f2a"]["kind"], "pdf");
    }

    #[test]
    fn bad_entries_are_kept_but_not_used() {
        let dir = tempfile::tempdir().unwrap();
        let text =
            r#"{"version":1,"links":{"l_aaaa":{"name":1},"../x":{"name":"x","kind":"pdf","path":"/x","status":"ok"}}}"#;
        std::fs::write(dir.path().join(LINKS_FILE), text).unwrap();
        let file = load(dir.path());
        assert!(file.links.is_empty());
        assert!(file.unparsed.contains_key("l_aaaa"));
        save(dir.path(), &file).unwrap();
        let raw: Value = serde_json::from_slice(&std::fs::read(dir.path().join(LINKS_FILE)).unwrap()).unwrap();
        assert_eq!(raw["links"]["l_aaaa"]["name"], 1);
    }

    #[test]
    fn a_corrupt_file_is_set_aside() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join(LINKS_FILE), b"{nope").unwrap();
        assert_eq!(load(dir.path()), LinksFile::default());
        assert!(!dir.path().join(LINKS_FILE).exists());
        let aside = std::fs::read_dir(dir.path()).unwrap().filter_map(|e| e.ok()).count();
        assert_eq!(aside, 1);
    }

    #[test]
    fn an_unreadable_file_is_an_error_and_stays_untouched() {
        // A directory in its place fails with a non-NotFound error, even when run as root.
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join(LINKS_FILE)).unwrap();
        assert!(try_load(dir.path()).is_err());
        assert_eq!(load(dir.path()), LinksFile::default());
        assert!(dir.path().join(LINKS_FILE).is_dir());
    }

    #[test]
    fn a_corrupt_file_survives_as_a_copy() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join(LINKS_FILE), b"{nope").unwrap();
        assert_eq!(try_load(dir.path()).unwrap(), LinksFile::default());
        let aside: Vec<_> = std::fs::read_dir(dir.path()).unwrap().filter_map(|e| e.ok()).collect();
        assert_eq!(aside.len(), 1);
        assert_eq!(std::fs::read(aside[0].path()).unwrap(), b"{nope");
    }

    #[test]
    fn cached_reads_reuse_the_parse_until_the_file_changes() {
        let dir = tempfile::tempdir().unwrap();
        let mut file = LinksFile::default();
        file.links.insert("l_3f2a".into(), entry("/Users/me/a.pdf"));
        save(dir.path(), &file).unwrap();
        let before = PARSES.load(std::sync::atomic::Ordering::SeqCst);
        for _ in 0..5 {
            assert_eq!(load_cached(dir.path()).links.len(), 1);
        }
        assert_eq!(PARSES.load(std::sync::atomic::Ordering::SeqCst) - before, 1);
        // An external edit (different length) is seen.
        let mut edited = file.clone();
        edited.links.insert("l_4f2b".into(), entry("/Users/me/b.pdf"));
        let json = serde_json::to_vec(&json!({ "version": 1, "links": edited.links })).unwrap();
        std::fs::write(dir.path().join(LINKS_FILE), json).unwrap();
        assert_eq!(load_cached(dir.path()).links.len(), 2);
        // A save through the store is seen too.
        save(dir.path(), &file).unwrap();
        assert_eq!(load_cached(dir.path()).links.len(), 1);
    }
}
