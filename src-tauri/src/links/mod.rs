//! Linked files (07, 03 §10): files the user brings in from elsewhere on the Mac. They are never
//! copied; `links.json` records where they are and how to find them again.
pub mod cleanup;
pub mod derive;
pub mod docpdf;
pub mod locator;
pub mod model;
pub mod open;
pub mod protocol;
pub mod resolve;
pub mod sniff;
pub mod store;
#[cfg(test)]
pub mod testdata;

use std::path::{Path, PathBuf};

use crate::error::{AppError, AppResult};
use crate::paths;
use derive::MAX_LINKED_BYTES;
use locator::{identity_of, Locator};
use model::{new_link_id, Derived, FileStatus, LinkEntry, LinkKind, LinkRecord, LinkRef, LinksFile, Status};
use resolve::{encode_bookmark, is_servable, now_iso, rel_path_in, resolve, Resolution};
use sniff::{sniff, Sniffed};

/// Links a file where it is: sniffs it, records path, bookmark and identity, and generates the
/// derived files. The same file linked again reuses its `linkId`.
pub fn add_path(folder: &Path, source: &Path, locator: &dyn Locator) -> AppResult<LinkRef> {
    if !is_servable(source) {
        return Err(AppError::not_found("That file can't be found"));
    }
    let mut file = store::try_load(folder)?;
    let identity = identity_of(source, locator).map_err(|e| AppError::io("read the file", &e))?;
    if let Some(id) = same_file_id(&file, &identity) {
        return refresh_existing(folder, file, &id, locator);
    }
    let sniffed = sniff(source).map_err(|e| AppError::io("read the file", &e))?;
    let id = new_link_id(|candidate| file.links.contains_key(candidate));
    let entry = LinkEntry {
        name: file_name(source),
        kind: sniffed.kind,
        path: source.to_string_lossy().into_owned(),
        rel_path: rel_path_in(folder, source),
        bookmark: encode_bookmark(source, locator),
        identity,
        derived: Derived::default(),
        status: Status::Ok,
        added_at: now_iso(),
        resolved_at: now_iso(),
    };
    let entry = with_derived(folder, &id, entry, Some(sniffed));
    let link = link_ref(folder, &id, &entry);
    file.links.insert(id, entry);
    store::save(folder, &file)?;
    Ok(link)
}

/// Locate… for an item whose generated file is gone (01 §12.2): links the picked file only when it
/// can replace an item of kind `replaces`, so a refused pick leaves nothing in `links.json`.
pub fn add_replacement(folder: &Path, source: &Path, replaces: LinkKind, locator: &dyn Locator) -> AppResult<LinkRef> {
    if is_servable(source) {
        let sniffed = sniff(source).map_err(|e| AppError::io("read the file", &e))?;
        require_same_family(sniffed.kind, replaces)?;
    }
    add_path(folder, source, locator)
}

fn require_same_family(kind: LinkKind, replaces: LinkKind) -> AppResult<()> {
    if kind.same_family(replaces) {
        return Ok(());
    }
    let wanted = if replaces == LinkKind::Image { "an image" } else { "a document" };
    Err(AppError::invalid(format!("Pick {wanted} to replace this item")))
}

/// Links a record carried on the clipboard from another inkboard (07 §4). A source `linkId` is
/// never carried over. A record that does not resolve is stored as it is, with its last known size.
pub fn add_record(folder: &Path, record: &LinkRecord, locator: &dyn Locator) -> AppResult<LinkRef> {
    let mut file = store::try_load(folder)?;
    let carried = LinkEntry {
        name: record.name.clone(),
        kind: record.kind,
        path: record.path.clone(),
        rel_path: None,
        bookmark: record.bookmark.clone(),
        identity: record.identity.clone(),
        derived: Derived::default(),
        status: Status::Ok,
        added_at: now_iso(),
        resolved_at: String::new(),
    };
    let Resolution { entry, .. } = resolve(folder, &carried, locator);
    if entry.status == Status::Ok {
        if let Some(id) = same_file_id(&file, &entry.identity) {
            return refresh_existing(folder, file, &id, locator);
        }
    }
    let id = new_link_id(|candidate| file.links.contains_key(candidate));
    let entry = if entry.status == Status::Ok {
        let sniffed = sniff(Path::new(&entry.path)).ok();
        let kind = sniffed.map_or(entry.kind, |s| s.kind);
        with_derived(folder, &id, LinkEntry { kind, ..entry }, sniffed)
    } else {
        entry
    };
    let link = link_ref(folder, &id, &entry);
    file.links.insert(id, entry);
    store::save(folder, &file)?;
    Ok(link)
}

/// Re-resolves links (all, or `ids`), saves `links.json` when anything changed, and returns their state.
pub fn resolve_links(folder: &Path, ids: Option<&[String]>, locator: &dyn Locator) -> AppResult<Vec<FileStatus>> {
    let mut file = store::try_load(folder)?;
    let wanted: Vec<String> = match ids {
        Some(ids) => ids.iter().filter(|id| file.links.contains_key(*id)).cloned().collect(),
        None => file.links.keys().cloned().collect(),
    };
    let mut changed = false;
    for id in &wanted {
        let before = file.links[id].clone();
        let after = resolved_entry(folder, id, &before, locator);
        changed |= differs_beyond_time(&before, &after);
        file.links.insert(id.clone(), after);
    }
    if changed {
        store::save(folder, &file)?;
    }
    Ok(wanted.iter().map(|id| link_status(id, &file.links[id])).collect())
}

/// Points a link at a replacement the user picked with Locate… (01 §12.2). Only an image can
/// replace an image, and only a document a document.
pub fn relocate(folder: &Path, id: &str, new_path: &Path, locator: &dyn Locator) -> AppResult<FileStatus> {
    let mut file = store::try_load(folder)?;
    let current = file.links.get(id).cloned().ok_or_else(|| AppError::not_found("That link no longer exists"))?;
    if !is_servable(new_path) {
        return Err(AppError::not_found("That file can't be found"));
    }
    let sniffed = sniff(new_path).map_err(|e| AppError::io("read the file", &e))?;
    require_same_family(sniffed.kind, current.kind)?;
    let entry = LinkEntry {
        name: file_name(new_path),
        kind: sniffed.kind,
        path: new_path.to_string_lossy().into_owned(),
        rel_path: rel_path_in(folder, new_path),
        bookmark: encode_bookmark(new_path, locator),
        identity: identity_of(new_path, locator).map_err(|e| AppError::io("read the file", &e))?,
        status: Status::Ok,
        resolved_at: now_iso(),
        ..current
    };
    let entry = with_derived(folder, id, entry, Some(sniffed));
    let dims = image_dims(folder, &entry);
    let status = FileStatus { width: dims.map(|d| d.0), height: dims.map(|d| d.1), ..link_status(id, &entry) };
    file.links.insert(id.to_string(), entry);
    store::save(folder, &file)?;
    Ok(status)
}

/// The file `inklink://localhost/<id>` serves, with its MIME type: only an image link of the
/// inkboard, at an absolute regular file of at most 200 MB (02 §8).
pub fn servable_image(folder: &Path, id: &str) -> Option<(PathBuf, &'static str)> {
    if !model::is_link_id(id) {
        return None;
    }
    let entry = store::load_cached(folder).links.get(id)?.clone();
    if entry.kind != LinkKind::Image {
        return None;
    }
    let path = derive::display_path(folder, &entry.derived, Path::new(&entry.path));
    if !is_servable(&path) || std::fs::metadata(&path).ok()?.len() > MAX_LINKED_BYTES {
        return None;
    }
    let format = sniff::sniff(&path).ok()?.image?;
    Some((path, format.mime()))
}

/// The PDF `inklink://localhost/<id>` serves for a document link: a PDF original, or a Word
/// document's pages drawn inside the inkboard. Same limits as images.
pub fn servable_document(folder: &Path, id: &str) -> Option<PathBuf> {
    if !model::is_link_id(id) {
        return None;
    }
    let entry = store::load_cached(folder).links.get(id)?.clone();
    let path = match entry.kind {
        LinkKind::Pdf => PathBuf::from(&entry.path),
        LinkKind::Docx => folder.join(entry.derived.pages.as_ref()?),
        LinkKind::Image | LinkKind::Other => return None,
    };
    if !is_servable(&path) || std::fs::metadata(&path).ok()?.len() > MAX_LINKED_BYTES {
        return None;
    }
    derive::read_head(&path).filter(|head| head.starts_with(b"%PDF")).map(|_| path)
}

/// The bytes of a linked Word document as `.docx`, for "Edit as sheets". A Word 97 `.doc` is
/// converted with `textutil` into a temporary file first; the original is only read.
pub fn word_source(folder: &Path, id: &str) -> AppResult<Vec<u8>> {
    let entry =
        store::load(folder).links.remove(id).ok_or_else(|| AppError::not_found("That link no longer exists"))?;
    if entry.kind != LinkKind::Docx {
        return Err(AppError::invalid("Only a Word document can become sheets"));
    }
    let path = PathBuf::from(&entry.path);
    if !is_servable(&path) {
        return Err(AppError::not_found("That file can't be found"));
    }
    if std::fs::metadata(&path).map_err(|e| AppError::io("read the file", &e))?.len() > MAX_LINKED_BYTES {
        return Err(AppError::invalid("This document is too large to edit as sheets"));
    }
    let bytes = std::fs::read(&path).map_err(|e| AppError::io("read the file", &e))?;
    match docpdf::word_format(&bytes) {
        Some(docpdf::WordFormat::Docx) => Ok(bytes),
        Some(docpdf::WordFormat::Doc) => derive::doc_as_docx(&path),
        None => Err(AppError::invalid("This file isn't a Word document")),
    }
}

/// The original file of a link and the link's kind, for opening in its default app.
pub fn original_path(folder: &Path, id: &str) -> AppResult<(PathBuf, LinkKind)> {
    let entry =
        store::load(folder).links.remove(id).ok_or_else(|| AppError::not_found("That link no longer exists"))?;
    let path = PathBuf::from(&entry.path);
    if !path.is_absolute() {
        return Err(AppError::not_found("That file can't be found"));
    }
    Ok((path, entry.kind))
}

/// The link records copied with a selection, so another inkboard can paste them (07 §4).
pub fn records(folder: &Path, ids: &[String]) -> Vec<(String, LinkRecord)> {
    let file = store::load(folder);
    ids.iter().filter_map(|id| Some((id.clone(), LinkRecord::from(file.links.get(id)?)))).collect()
}

fn same_file_id(file: &LinksFile, identity: &model::Identity) -> Option<String> {
    file.links.iter().find(|(_, e)| e.identity.same_file(identity)).map(|(id, _)| id.clone())
}

fn refresh_existing(folder: &Path, mut file: LinksFile, id: &str, locator: &dyn Locator) -> AppResult<LinkRef> {
    let before = file.links[id].clone();
    let after = resolved_entry(folder, id, &before, locator);
    let link = link_ref(folder, id, &after);
    if differs_beyond_time(&before, &after) {
        file.links.insert(id.to_string(), after);
        store::save(folder, &file)?;
    }
    Ok(link)
}

fn resolved_entry(folder: &Path, id: &str, before: &LinkEntry, locator: &dyn Locator) -> LinkEntry {
    let Resolution { entry, content_changed } = resolve(folder, before, locator);
    if entry.status == Status::Ok && (content_changed || missing_derived(folder, &entry)) {
        let sniffed = sniff(Path::new(&entry.path)).ok();
        return with_derived(folder, id, entry, sniffed);
    }
    entry
}

fn missing_derived(folder: &Path, entry: &LinkEntry) -> bool {
    let d = &entry.derived;
    let undrawn_pages =
        entry.kind == LinkKind::Docx && d.pages.is_none() && !d.pages_failed && entry.identity.size <= MAX_LINKED_BYTES;
    undrawn_pages
        || [&d.text, &d.preview, &d.converted, &d.pages].into_iter().flatten().any(|rel| !folder.join(rel).is_file())
}

fn differs_beyond_time(a: &LinkEntry, b: &LinkEntry) -> bool {
    LinkEntry { resolved_at: String::new(), ..a.clone() } != LinkEntry { resolved_at: String::new(), ..b.clone() }
}

fn with_derived(folder: &Path, id: &str, entry: LinkEntry, sniffed: Option<Sniffed>) -> LinkEntry {
    if entry.identity.size > MAX_LINKED_BYTES {
        return LinkEntry { derived: Derived::default(), ..entry };
    }
    let image = sniffed.and_then(|s| s.image);
    let derived = derive::generate(folder, id, entry.kind, image, Path::new(&entry.path));
    LinkEntry { derived, ..entry }
}

fn file_name(path: &Path) -> String {
    path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

fn image_dims(folder: &Path, entry: &LinkEntry) -> Option<(u32, u32)> {
    (entry.kind == LinkKind::Image && entry.status == Status::Ok && entry.identity.size <= MAX_LINKED_BYTES)
        .then(|| derive::image_size(&derive::display_path(folder, &entry.derived, Path::new(&entry.path))))
        .flatten()
}

fn link_ref(folder: &Path, id: &str, entry: &LinkEntry) -> LinkRef {
    let size = image_dims(folder, entry);
    LinkRef {
        link_id: id.to_string(),
        kind: entry.kind,
        name: entry.name.clone(),
        size: entry.identity.size,
        width: size.map(|s| s.0),
        height: size.map(|s| s.1),
        text_path: entry.derived.text.clone(),
        status: entry.status,
    }
}

pub fn link_status(id: &str, entry: &LinkEntry) -> FileStatus {
    FileStatus {
        link_id: Some(id.to_string()),
        asset_path: None,
        status: entry.status,
        location: Some(paths::tilde(Path::new(&entry.path))),
        name: Some(entry.name.clone()),
        kind: Some(entry.kind),
        size: Some(entry.identity.size),
        width: None,
        height: None,
    }
}

#[cfg(test)]
mod tests;
