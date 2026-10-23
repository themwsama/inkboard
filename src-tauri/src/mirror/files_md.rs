//! The mirror's "Images and files" lines (03 §6): each image, document and file card as generated
//! or linked, with its text or preview path, or `MISSING` with the reason.
use std::path::Path;

use serde_json::Value;

use super::shapes_md::{num_at, props_of, short_id, str_at, Records};
use crate::links::model::{LinkEntry, LinksFile, Status};
use crate::paths;

/// What the mirror needs to know about the inkboard's files.
pub struct FileContext<'a> {
    pub folder: &'a Path,
    pub links: &'a LinksFile,
}

const LINK_SRC: &str = "asset://link/";
const ASSET_SRC: &str = "asset://";

enum Source<'v> {
    Generated(&'v str),
    Linked(&'v str),
    Other,
}

pub fn lines(records: &Records, store: &Value, files: &FileContext) -> Vec<String> {
    let mut items = records.of_kind("image");
    items.extend(records.of_kind("document"));
    items.extend(records.of_kind("filecard"));
    items.sort_by(|a, b| {
        let (ax, ay) = records.position(a);
        let (bx, by) = records.position(b);
        ay.total_cmp(&by).then(ax.total_cmp(&bx))
    });
    items.into_iter().map(|shape| line(shape, store, files)).collect()
}

fn line(shape: &Value, store: &Value, files: &FileContext) -> String {
    let props = props_of(shape);
    let id = short_id(shape);
    let is_image = str_at(shape, "type") == "image";
    let size = format!(" {}×{}", num_at(props, "w").round() as i64, num_at(props, "h").round() as i64);
    let dims = if is_image { size.as_str() } else { "" };
    let (source, name) = if is_image { image_source(props, store) } else { card_source(props) };
    match source {
        Source::Generated(rel) if crate::assets::resolve_path(files.folder, rel).is_ok_and(|p| p.is_file()) => {
            format!("- ({id}) generated {rel}{dims}")
        }
        Source::Generated(rel) => {
            format!("- ({id}) MISSING (deleted or moved) {} · last seen {rel}", file_name(rel, name))
        }
        Source::Linked(link_id) => linked_line(&id, dims, files.links.links.get(link_id), name),
        Source::Other => format!("- ({id}) {}{dims}", str_at(shape, "type")),
    }
}

fn linked_line(id: &str, dims: &str, entry: Option<&LinkEntry>, fallback_name: &str) -> String {
    let Some(entry) = entry else {
        return format!("- ({id}) MISSING (deleted or moved) {fallback_name}");
    };
    let location = paths::tilde(Path::new(&entry.path));
    match entry.status {
        Status::Ok => {
            let extra = match (&entry.derived.text, &entry.derived.preview) {
                (Some(text), _) => format!(" (text: {text})"),
                (None, Some(preview)) => format!(" (preview: {preview})"),
                (None, None) => String::new(),
            };
            format!("- ({id}) linked {location}{dims}{extra}")
        }
        Status::Missing => format!("- ({id}) MISSING (deleted or moved) {} · last seen {location}", entry.name),
        Status::Offline => format!("- ({id}) MISSING (drive not connected) {} · last seen {location}", entry.name),
    }
}

fn image_source<'v>(props: &'v Value, store: &'v Value) -> (Source<'v>, &'v str) {
    let asset = store.get(str_at(props, "assetId")).unwrap_or(&Value::Null);
    let asset_props = props_of(asset);
    let src = str_at(asset_props, "src");
    let name = str_at(asset_props, "name");
    let link_id = asset.get("meta").map(|m| str_at(m, "linkId")).filter(|l| !l.is_empty());
    let source = match (link_id, src.strip_prefix(LINK_SRC), src.strip_prefix(ASSET_SRC)) {
        (Some(link_id), _, _) | (None, Some(link_id), _) => Source::Linked(link_id),
        (None, None, Some(rel)) => Source::Generated(rel),
        _ => Source::Other,
    };
    (source, name)
}

fn card_source(props: &Value) -> (Source<'_>, &str) {
    let reference = props.get("ref").unwrap_or(&Value::Null);
    let source = match str_at(reference, "type") {
        "link" => Source::Linked(str_at(reference, "linkId")),
        "asset" => Source::Generated(str_at(reference, "path")),
        _ => Source::Other,
    };
    (source, str_at(props, "name"))
}

fn file_name<'v>(rel: &'v str, name: &'v str) -> &'v str {
    if !name.is_empty() {
        return name;
    }
    rel.rsplit('/').next().unwrap_or(rel)
}
