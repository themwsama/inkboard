//! Reads and writes `links.json`. It is ordinary workspace content that agents and Finder can edit,
//! so it is parsed as untrusted input: a bad entry is kept aside, a bad file is set aside (03 §10).
use std::collections::BTreeMap;
use std::path::Path;

use serde_json::{json, Map, Value};

use super::model::{is_link_id, LinkEntry, LinksFile};
use crate::error::AppResult;
use crate::workspace::atomic;

pub const LINKS_FILE: &str = "links.json";
const VERSION: u64 = 1;

/// The links of an inkboard. A missing file is empty; an unreadable one is renamed
/// `links.corrupt-<ts>.json` and logged, and the inkboard starts with no links.
pub fn load(folder: &Path) -> LinksFile {
    let path = folder.join(LINKS_FILE);
    let Ok(bytes) = std::fs::read(&path) else { return LinksFile::default() };
    match serde_json::from_slice::<Value>(&bytes) {
        Ok(value) => parse(&value),
        Err(err) => {
            tracing::error!(error = %err, "links.json could not be read; setting it aside");
            let aside = folder.join(format!("links.corrupt-{}.json", chrono::Utc::now().format("%Y%m%dT%H%M%S")));
            if let Err(err) = std::fs::rename(&path, &aside) {
                tracing::error!(error = %err, "could not set links.json aside");
            }
            LinksFile::default()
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
    atomic::write_json(&folder.join(LINKS_FILE), &json!({ "version": VERSION, "links": links }))?;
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
}
