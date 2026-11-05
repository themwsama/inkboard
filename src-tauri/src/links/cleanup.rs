//! "Clean up unused files" (07 §8): finds link entries no item uses and generated files under
//! `assets/` nothing refers to. Only an explicit request runs it; `links.json` is never pruned on
//! its own. Originals the user linked, tab files, `videos/` and `.inkboard/` are never listed.
use std::collections::BTreeSet;
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::model::{is_link_id, LinkEntry, LinksFile};
use super::store;
use crate::assets::ASSETS_DIR;
use crate::board::load;
use crate::error::{AppError, AppResult};
use crate::workspace::manifest::WorkspaceManifest;

const LINK_SRC: &str = "asset://link/";
const ASSET_SRC: &str = "asset://";

/// What a scan found, and what the user is shown and confirms.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupScan {
    /// Link entries no item uses.
    pub unused_links: usize,
    /// Relative paths (under `assets/`) of unused generated files, sorted.
    pub files: Vec<String>,
    pub bytes: u64,
}

impl CleanupScan {
    pub fn is_empty(&self) -> bool {
        self.unused_links == 0 && self.files.is_empty()
    }
}

/// A scan with the link ids it would forget.
pub struct Plan {
    pub scan: CleanupScan,
    pub link_ids: Vec<String>,
}

/// What the items of every tab use.
#[derive(Default)]
struct Refs {
    links: BTreeSet<String>,
    paths: BTreeSet<String>,
}

/// Reads every tab of the manifest. A tab that cannot be read fails the scan: without its items
/// nothing can be called unused. A tab file is never moved aside here.
pub fn scan(folder: &Path, manifest: &WorkspaceManifest) -> AppResult<Plan> {
    let file = store::try_load(folder)?;
    let mut refs = Refs::default();
    for tab in &manifest.tabs {
        let bytes = std::fs::read(folder.join(&tab.file))
            .map_err(|e| AppError::io(&format!("read the tab \"{}\"", tab.title), &e))?;
        let board = load::parse(&bytes).map_err(|e| {
            AppError::corrupt(format!("The tab \"{}\" couldn't be read, so nothing was cleaned up", tab.title))
                .with_detail(e.message)
        })?;
        collect_board(&board.tldraw, &mut refs);
    }
    let link_ids: Vec<String> = file.links.keys().filter(|id| !refs.links.contains(*id)).cloned().collect();
    let keep = kept_paths(folder, &file, &refs);
    let mut files = Vec::new();
    let mut bytes = 0;
    walk(folder, &folder.join(ASSETS_DIR), &mut |rel, size| {
        if !keep.contains(&rel) {
            files.push(rel);
            bytes += size;
        }
    });
    files.sort();
    Ok(Plan { scan: CleanupScan { unused_links: link_ids.len(), files, bytes }, link_ids })
}

/// Paths under `assets/` that stay: used by an item, derived from a link that stays, or a linked
/// original that happens to live there.
fn kept_paths(folder: &Path, file: &LinksFile, refs: &Refs) -> BTreeSet<String> {
    let mut keep = refs.paths.clone();
    let kept = file.links.iter().filter(|(id, _)| refs.links.contains(*id)).map(|(_, e)| e);
    for entry in kept {
        let d = &entry.derived;
        keep.extend([&d.text, &d.preview, &d.converted, &d.pages].into_iter().flatten().cloned());
    }
    // An entry that does not parse may still own files; keep every path it mentions.
    for raw in file.unparsed.values() {
        strings_of(raw, &mut |s| {
            keep.insert(s.to_string());
        });
    }
    for entry in file.links.values() {
        keep.extend(original_inside(folder, entry));
    }
    keep
}

fn original_inside(folder: &Path, entry: &LinkEntry) -> Vec<String> {
    let abs = Path::new(&entry.path).strip_prefix(folder).ok().map(|p| p.to_string_lossy().into_owned());
    abs.into_iter().chain(entry.rel_path.clone()).collect()
}

fn walk(folder: &Path, dir: &Path, found: &mut impl FnMut(String, u64)) {
    let Ok(read) = std::fs::read_dir(dir) else { return };
    for item in read.flatten() {
        let Ok(kind) = item.file_type() else { continue };
        if item.file_name().to_string_lossy().starts_with('.') {
            continue;
        }
        let path = item.path();
        if kind.is_dir() {
            walk(folder, &path, found);
        } else if kind.is_file() {
            let Ok(rel) = path.strip_prefix(folder) else { continue };
            let size = item.metadata().map_or(0, |m| m.len());
            found(rel.to_string_lossy().replace('\\', "/"), size);
        }
    }
}

fn collect_board(snapshot: &Value, refs: &mut Refs) {
    let Some(store) = snapshot["store"].as_object() else { return };
    for record in store.values().filter(|r| r["typeName"] == "shape") {
        if let Some(asset) = record["props"]["assetId"].as_str().and_then(|id| store.get(id)) {
            add_asset(asset, refs);
        }
        // Any string of a shape counts, so a reference field this code does not know is still kept.
        strings_of(record, &mut |s| add_string(s, refs));
        add_link_ids(record, refs);
    }
}

fn add_asset(asset: &Value, refs: &mut Refs) {
    if let Some(id) = asset["meta"]["linkId"].as_str() {
        refs.links.insert(id.to_string());
    }
    strings_of(&asset["props"], &mut |s| add_string(s, refs));
}

fn add_string(s: &str, refs: &mut Refs) {
    if let Some(id) = s.strip_prefix(LINK_SRC) {
        refs.links.insert(id.to_string());
        return;
    }
    let path = s.strip_prefix(ASSET_SRC).unwrap_or(s);
    if path.starts_with("assets/") {
        refs.paths.insert(path.to_string());
    }
}

fn add_link_ids(value: &Value, refs: &mut Refs) {
    match value {
        Value::Object(map) => {
            for (key, v) in map {
                match v.as_str() {
                    Some(id) if key == "linkId" && is_link_id(id) => {
                        refs.links.insert(id.to_string());
                    }
                    _ => add_link_ids(v, refs),
                }
            }
        }
        Value::Array(items) => items.iter().for_each(|v| add_link_ids(v, refs)),
        _ => {}
    }
}

fn strings_of(value: &Value, visit: &mut dyn FnMut(&str)) {
    match value {
        Value::String(s) => visit(s),
        Value::Array(items) => items.iter().for_each(|v| strings_of(v, visit)),
        Value::Object(map) => map.values().for_each(|v| strings_of(v, visit)),
        _ => {}
    }
}

#[cfg(test)]
pub(crate) mod tests;
