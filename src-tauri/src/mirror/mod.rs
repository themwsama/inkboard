//! The generated, read-only Markdown mirror `tabs/<slug>.md` (03 §6).
pub mod files_md;
pub mod richtext_md;
pub mod shapes_md;

use std::collections::BTreeMap;

use serde_json::Value;

pub use files_md::FileContext;
use shapes_md::{num_at, props_of, short_id, str_at, Records};

pub fn render(tab_id: &str, title: &str, rev: u64, tldraw: &Value, files: &FileContext) -> String {
    let mut out = vec![
        format!("<!-- inkboard mirror · generated · do not edit · tab {tab_id} · rev {rev} -->"),
        format!("# {title}"),
    ];
    let empty = Value::Null;
    let store = tldraw.get("store").unwrap_or(&empty);
    let records = Records::from_store(store);
    out.extend(sheet_sections(&records));
    section(&mut out, "Shapes", records.shape_lines());
    section(&mut out, "Text boxes", records.text_lines());
    section(&mut out, "Images and files", files_md::lines(&records, store, files));
    let strokes = records.stroke_count();
    if strokes > 0 {
        let noun = if strokes == 1 { "stroke" } else { "strokes" };
        section(&mut out, "Ink", vec![format!("- {strokes} freehand {noun} (not transcribed)")]);
    }
    out.join("\n") + "\n"
}

fn section(out: &mut Vec<String>, heading: &str, lines: Vec<String>) {
    if lines.is_empty() {
        return;
    }
    out.push(String::new());
    out.push(format!("## {heading}"));
    out.extend(lines);
}

/// Sheets grouped by chain (chains ordered by their first sheet's position), then by index.
fn sheet_sections(records: &Records) -> Vec<String> {
    let mut chains: BTreeMap<&str, Vec<&Value>> = BTreeMap::new();
    for sheet in records.of_kind("sheet") {
        chains.entry(str_at(props_of(sheet), "chainId")).or_default().push(sheet);
    }
    let mut ordered: Vec<Vec<&Value>> = chains.into_values().collect();
    for chain in &mut ordered {
        chain.sort_by(|a, b| num_at(props_of(a), "index").total_cmp(&num_at(props_of(b), "index")));
    }
    ordered.sort_by(|a, b| {
        let (ax, ay) = records.position(a[0]);
        let (bx, by) = records.position(b[0]);
        ay.total_cmp(&by).then(ax.total_cmp(&bx))
    });
    ordered.into_iter().flatten().enumerate().flat_map(|(n, sheet)| sheet_lines(n + 1, sheet)).collect()
}

fn sheet_lines(number: usize, sheet: &Value) -> Vec<String> {
    let props = props_of(sheet);
    let page = num_at(props, "index") as u64 + 1;
    let mut lines = vec![
        String::new(),
        format!("## Sheet {number} ({}) — chain {}, page {page}", short_id(sheet), str_at(props, "chainId")),
    ];
    let caption = str_at(props, "caption");
    if !caption.is_empty() {
        lines.push(format!("_{caption}_"));
    }
    lines.extend(richtext_md::doc_to_markdown(props.get("doc").unwrap_or(&Value::Null)));
    lines
}

#[cfg(test)]
mod tests {
    use super::*;

    use crate::links::model::LinksFile;

    /// The `files` golden needs `assets/pasted/img-2026-10-21-1f3a.png` to exist and the links of
    /// `files.links.json` (`{HOME}` is the home folder); the generated `img-gone.png` does not exist.
    fn golden_context(name: &str) -> (tempfile::TempDir, LinksFile) {
        let dir = tempfile::tempdir().unwrap();
        let pasted = dir.path().join("assets/pasted");
        std::fs::create_dir_all(&pasted).unwrap();
        std::fs::write(pasted.join("img-2026-10-21-1f3a.png"), b"png").unwrap();
        let links_json = dir.path().join("links.json");
        if name == "files" {
            let home = crate::paths::home_dir().to_string_lossy().into_owned();
            let text = include_str!("../../tests/golden/files.links.json").replace("{HOME}", &home);
            std::fs::write(&links_json, text).unwrap();
        }
        let links = crate::links::store::load(dir.path());
        (dir, links)
    }

    #[test]
    fn golden_files_match() {
        let cases = [
            (
                "lecture",
                "Lecture 1",
                include_str!("../../tests/golden/lecture.board.json"),
                include_str!("../../tests/golden/lecture.md"),
            ),
            (
                "files",
                "Sources",
                include_str!("../../tests/golden/files.board.json"),
                include_str!("../../tests/golden/files.md"),
            ),
        ];
        for (name, title, board, expected) in cases {
            let board: Value = serde_json::from_str(board).unwrap();
            let (dir, links) = golden_context(name);
            let files = FileContext { folder: dir.path(), links: &links };
            let got = render(str_at(&board, "tabId"), title, board["rev"].as_u64().unwrap(), &board["tldraw"], &files);
            assert_eq!(got, expected, "golden {name}");
        }
    }

    #[test]
    fn empty_tab_has_only_the_header() {
        let links = LinksFile::default();
        let files = FileContext { folder: std::path::Path::new("/nonexistent"), links: &links };
        assert_eq!(
            render("t_1", "Untitled", 0, &Value::Null, &files),
            "<!-- inkboard mirror · generated · do not edit · tab t_1 · rev 0 -->\n# Untitled\n"
        );
    }
}
