//! What the index holds for an inkboard: one row per item with text on a tab, the extracted text of
//! each linked document (on the item that shows it), each tab's title, and each video's
//! `context.md` (on its notes tab when it has one).
use std::path::Path;

use serde_json::Value;

use crate::links::store;
use crate::mirror::richtext_md::plain_text;
use crate::workspace::manifest::{TabMeta, WorkspaceManifest};

/// A row's text is cut here, so one huge document cannot blow up the index.
const MAX_BODY_BYTES: usize = 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Row {
    /// `shape`, `document`, `tab` or `video`.
    pub kind: &'static str,
    /// The file the row came from, relative to the inkboard.
    pub path: String,
    pub tab: Option<String>,
    pub shape: Option<String>,
    pub title: String,
    pub body: String,
}

fn cut(mut text: String) -> String {
    if text.len() > MAX_BODY_BYTES {
        let mut end = MAX_BODY_BYTES;
        while !text.is_char_boundary(end) {
            end -= 1;
        }
        text.truncate(end);
    }
    text
}

/// The text of one shape, as the mirror reads it.
fn shape_text(shape: &Value) -> String {
    let props = &shape["props"];
    match shape["type"].as_str().unwrap_or("") {
        "sheet" => plain_text(&props["doc"]),
        "filecard" | "document" => props["name"].as_str().unwrap_or("").to_string(),
        _ => plain_text(&props["richText"]),
    }
}

/// Rows for one tab: its title, every item with text, and linked documents' extracted text.
pub fn tab_rows(folder: &Path, tab: &TabMeta, board: &Value) -> Vec<Row> {
    let path = tab.file.clone();
    let mut rows = vec![Row {
        kind: "tab",
        path: path.clone(),
        tab: Some(tab.id.clone()),
        shape: None,
        title: tab.title.clone(),
        body: tab.title.clone(),
    }];
    let Some(store) = board["store"].as_object() else { return rows };
    let links = store::load(folder);
    let mut shapes: Vec<&Value> = store.values().filter(|r| r["typeName"] == "shape").collect();
    shapes.sort_by(|a, b| {
        let key = |s: &Value| (s["y"].as_f64().unwrap_or(0.0), s["x"].as_f64().unwrap_or(0.0));
        key(a).partial_cmp(&key(b)).unwrap_or(std::cmp::Ordering::Equal)
    });
    for shape in shapes {
        let id = shape["id"].as_str().map(str::to_string);
        let text = shape_text(shape);
        if !text.trim().is_empty() {
            rows.push(Row {
                kind: "shape",
                path: path.clone(),
                tab: Some(tab.id.clone()),
                shape: id.clone(),
                title: tab.title.clone(),
                body: cut(text),
            });
        }
        let link = shape["props"]["ref"]["linkId"].as_str();
        let derived = link
            .and_then(|l| links.links.get(l))
            .and_then(|entry| entry.derived.text.clone().map(|t| (entry.name.clone(), t)));
        if let Some((name, rel)) = derived {
            let text = crate::paths::safe_join(folder, &rel)
                .ok()
                .filter(|p| std::fs::symlink_metadata(p).is_ok_and(|m| m.is_file()))
                .and_then(|p| std::fs::read_to_string(p).ok());
            if let Some(text) = text.filter(|t| !t.trim().is_empty()) {
                rows.push(Row {
                    kind: "document",
                    path: rel,
                    tab: Some(tab.id.clone()),
                    shape: id,
                    title: name,
                    body: cut(text),
                });
            }
        }
    }
    rows
}

/// The row for one imported video's `context.md`.
pub fn video_row(folder: &Path, id: &str, manifest: &WorkspaceManifest) -> Option<Row> {
    let rel = format!("videos/{id}/context.md");
    let path = crate::paths::safe_join(folder, &rel).ok()?;
    if !std::fs::symlink_metadata(&path).ok()?.is_file() {
        return None;
    }
    let body = std::fs::read_to_string(&path).ok()?;
    let meta = crate::video::job::read_meta(&folder.join("videos").join(id));
    let tab =
        meta.as_ref().and_then(|m| m.notes_tab_id.clone()).filter(|t| manifest.tabs.iter().any(|tab| &tab.id == t));
    let title = meta.map(|m| m.title).unwrap_or_else(|| id.to_string());
    Some(Row { kind: "video", path: rel, tab, shape: None, title, body: cut(body) })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_tab_yields_its_title_items_and_linked_document_text() {
        let root = tempfile::tempdir().unwrap();
        let (folder, manifest) = crate::workspace::create(root.path(), "Notes").unwrap();
        std::fs::create_dir_all(folder.join("assets/text")).unwrap();
        std::fs::write(folder.join("assets/text/l_3f2a.txt"), "Carnot efficiency depends on two temperatures").unwrap();
        std::fs::write(
            folder.join("links.json"),
            json!({"version":1,"links":{"l_3f2a":{"name":"slides.pdf","kind":"pdf","path":"/x/slides.pdf","status":"ok",
                "derived":{"text":"assets/text/l_3f2a.txt"}}}})
            .to_string(),
        )
        .unwrap();
        let rich =
            |t: &str| json!({"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":t}]}]});
        let board = json!({"store":{
            "shape:b": {"typeName":"shape","id":"shape:b","type":"geo","x":0,"y":50,"props":{"richText":rich("Second law")}},
            "shape:a": {"typeName":"shape","id":"shape:a","type":"sheet","x":0,"y":0,"props":{"doc":rich("Entropy grows")}},
            "shape:c": {"typeName":"shape","id":"shape:c","type":"document","x":0,"y":90,"props":{"name":"slides.pdf","ref":{"type":"link","linkId":"l_3f2a"}}},
            "shape:d": {"typeName":"shape","id":"shape:d","type":"draw","x":0,"y":95,"props":{}}
        }});
        let rows = tab_rows(&folder, &manifest.tabs[0], &board);
        let summary: Vec<(&str, Option<&str>, &str)> =
            rows.iter().map(|r| (r.kind, r.shape.as_deref(), r.body.as_str())).collect();
        assert_eq!(
            summary,
            [
                ("tab", None, "Tab 1"),
                ("shape", Some("shape:a"), "Entropy grows"),
                ("shape", Some("shape:b"), "Second law"),
                ("shape", Some("shape:c"), "slides.pdf"),
                ("document", Some("shape:c"), "Carnot efficiency depends on two temperatures"),
            ]
        );
        assert_eq!(rows[4].path, "assets/text/l_3f2a.txt");
    }

    #[test]
    fn long_text_is_cut_at_a_character_boundary() {
        let long = "é".repeat(MAX_BODY_BYTES);
        assert!(cut(long).len() <= MAX_BODY_BYTES);
    }
}
