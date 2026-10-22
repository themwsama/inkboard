//! TipTap (ProseMirror) JSON to Markdown (03 §6). Colors, sizes and alignment are dropped.
use serde_json::Value;

const INDENT: &str = "  ";

/// Converts a TipTap document to Markdown lines. Empty paragraphs are skipped.
pub fn doc_to_markdown(doc: &Value) -> Vec<String> {
    let mut lines = Vec::new();
    blocks(children(doc), 0, &mut lines);
    lines
}

/// The plain text of a rich-text document, paragraphs joined by a space (labels, text boxes).
pub fn plain_text(doc: &Value) -> String {
    let mut parts = Vec::new();
    collect_text_blocks(doc, &mut parts);
    parts.into_iter().filter(|p| !p.is_empty()).collect::<Vec<_>>().join(" ")
}

fn collect_text_blocks(node: &Value, parts: &mut Vec<String>) {
    let kind = node_type(node);
    if kind == "paragraph" || kind == "heading" {
        parts.push(inline_plain(children(node)));
        return;
    }
    for child in children(node) {
        collect_text_blocks(child, parts);
    }
}

fn inline_plain(nodes: &[Value]) -> String {
    nodes
        .iter()
        .map(|n| match node_type(n) {
            "text" => n.get("text").and_then(Value::as_str).unwrap_or_default().to_string(),
            "hardBreak" => " ".to_string(),
            _ => String::new(),
        })
        .collect::<String>()
        .trim()
        .to_string()
}

fn children(node: &Value) -> &[Value] {
    node.get("content").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

fn node_type(node: &Value) -> &str {
    node.get("type").and_then(Value::as_str).unwrap_or_default()
}

fn attr<'a>(node: &'a Value, key: &str) -> Option<&'a Value> {
    node.get("attrs").and_then(|a| a.get(key))
}

fn blocks(nodes: &[Value], depth: usize, out: &mut Vec<String>) {
    for node in nodes {
        block(node, depth, out);
    }
}

fn block(node: &Value, depth: usize, out: &mut Vec<String>) {
    let pad = INDENT.repeat(depth);
    match node_type(node) {
        "paragraph" => {
            let text = inline(children(node), &pad);
            if !text.trim().is_empty() {
                out.push(format!("{pad}{text}"));
            }
        }
        "heading" => {
            let level = attr(node, "level").and_then(Value::as_u64).unwrap_or(1).clamp(1, 2);
            out.push(format!("{pad}{} {}", "#".repeat(level as usize), inline(children(node), &pad)));
        }
        "bulletList" => list_items(children(node), depth, out, |_, _| "- ".to_string()),
        "orderedList" => {
            let start = attr(node, "start").and_then(Value::as_u64).unwrap_or(1);
            list_items(children(node), depth, out, |i, _| format!("{}. ", start + i as u64));
        }
        "taskList" => list_items(children(node), depth, out, |_, item| {
            let checked = attr(item, "checked").and_then(Value::as_bool).unwrap_or(false);
            if checked { "- [x] " } else { "- [ ] " }.to_string()
        }),
        _ => blocks(children(node), depth, out),
    }
}

/// Each item's first paragraph carries the marker; later blocks nest one level deeper.
fn list_items(items: &[Value], depth: usize, out: &mut Vec<String>, marker: impl Fn(usize, &Value) -> String) {
    let pad = INDENT.repeat(depth);
    for (i, item) in items.iter().enumerate() {
        let content = children(item);
        let (first, rest) = match content.first() {
            Some(first) if node_type(first) == "paragraph" => (inline(children(first), &pad), &content[1..]),
            _ => (String::new(), content),
        };
        out.push(format!("{pad}{}{first}", marker(i, item)).trim_end().to_string());
        blocks(rest, depth + 1, out);
    }
}

/// A run of text that shares the same Markdown-relevant marks.
struct Run {
    text: String,
    marks: Vec<(String, Option<String>)>,
}

fn inline(nodes: &[Value], pad: &str) -> String {
    let runs = merge_runs(nodes, pad);
    runs.iter().map(render_run).collect()
}

fn merge_runs(nodes: &[Value], pad: &str) -> Vec<Run> {
    let mut runs: Vec<Run> = Vec::new();
    for node in nodes {
        let (text, marks) = match node_type(node) {
            "text" => (node.get("text").and_then(Value::as_str).unwrap_or_default().to_string(), marks_of(node)),
            "hardBreak" => (format!("\n{pad}"), Vec::new()),
            _ => continue,
        };
        match runs.last_mut() {
            Some(last) if last.marks == marks => last.text.push_str(&text),
            _ => runs.push(Run { text, marks }),
        }
    }
    runs
}

fn marks_of(node: &Value) -> Vec<(String, Option<String>)> {
    let Some(marks) = node.get("marks").and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut kept: Vec<(String, Option<String>)> = marks
        .iter()
        .filter_map(|m| {
            let kind = node_type(m);
            let href = attr(m, "href").and_then(Value::as_str).map(str::to_string);
            match kind {
                "bold" | "italic" | "underline" | "strike" | "highlight" => Some((kind.to_string(), None)),
                "link" => Some((kind.to_string(), href)),
                _ => None,
            }
        })
        .collect();
    kept.sort_by_key(|(kind, _)| mark_rank(kind));
    kept
}

/// Outermost first: link, then highlight, bold, italic, underline, strike.
fn mark_rank(kind: &str) -> u8 {
    match kind {
        "link" => 0,
        "highlight" => 1,
        "bold" => 2,
        "italic" => 3,
        "underline" => 4,
        _ => 5,
    }
}

fn render_run(run: &Run) -> String {
    let trimmed = run.text.trim();
    if run.marks.is_empty() || trimmed.is_empty() {
        return run.text.clone();
    }
    // Keep surrounding spaces outside the markers so `** x**` never appears.
    let lead = &run.text[..run.text.len() - run.text.trim_start().len()];
    let trail = &run.text[run.text.trim_end().len()..];
    let wrapped = run.marks.iter().rev().fold(trimmed.to_string(), |inner, (kind, href)| match kind.as_str() {
        "bold" => format!("**{inner}**"),
        "italic" => format!("*{inner}*"),
        "underline" => format!("<u>{inner}</u>"),
        "strike" => format!("~~{inner}~~"),
        "highlight" => format!("=={inner}=="),
        "link" => format!("[{inner}]({})", href.as_deref().unwrap_or_default()),
        _ => inner,
    });
    format!("{lead}{wrapped}{trail}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn text(t: &str, marks: Value) -> Value {
        json!({ "type": "text", "text": t, "marks": marks })
    }

    fn para(content: Vec<Value>) -> Value {
        json!({ "type": "paragraph", "content": content })
    }

    fn doc(content: Vec<Value>) -> Value {
        json!({ "type": "doc", "content": content })
    }

    #[test]
    fn every_mark() {
        let d = doc(vec![para(vec![
            text("b", json!([{ "type": "bold" }])),
            text(" ", Value::Null),
            text("i", json!([{ "type": "italic" }])),
            text(" ", Value::Null),
            text("u", json!([{ "type": "underline" }])),
            text(" ", Value::Null),
            text("s", json!([{ "type": "strike" }])),
            text(" ", Value::Null),
            text("h", json!([{ "type": "highlight", "attrs": { "color": "yellow" } }])),
            text(" ", Value::Null),
            text("l", json!([{ "type": "link", "attrs": { "href": "https://x.y" } }])),
            text(" ", Value::Null),
            text("red", json!([{ "type": "textStyle", "attrs": { "color": "red", "fontSize": "20px" } }])),
        ])]);
        assert_eq!(doc_to_markdown(&d), vec!["**b** *i* <u>u</u> ~~s~~ ==h== [l](https://x.y) red"]);
    }

    #[test]
    fn nested_marks_and_spaces() {
        let d = doc(vec![para(vec![
            text("bold italic ", json!([{ "type": "bold" }, { "type": "italic" }])),
            text("x", Value::Null),
        ])]);
        assert_eq!(doc_to_markdown(&d), vec!["***bold italic*** x"]);
    }

    #[test]
    fn headings_lists_and_tasks() {
        let item = |t: &str, nested: Option<Value>| {
            let mut content = vec![para(vec![text(t, Value::Null)])];
            content.extend(nested);
            json!({ "type": "listItem", "content": content })
        };
        let task = |t: &str, checked: bool| json!({ "type": "taskItem", "attrs": { "checked": checked }, "content": [para(vec![text(t, Value::Null)])] });
        let d = doc(vec![
            json!({ "type": "heading", "attrs": { "level": 1 }, "content": [text("Title", Value::Null)] }),
            json!({ "type": "heading", "attrs": { "level": 2 }, "content": [text("Sub", Value::Null)] }),
            json!({ "type": "bulletList", "content": [item("a", Some(json!({ "type": "bulletList", "content": [item("a1", None)] }))), item("b", None)] }),
            json!({ "type": "orderedList", "attrs": { "start": 1 }, "content": [item("one", None), item("two", None)] }),
            json!({ "type": "taskList", "content": [task("todo", false), task("done", true)] }),
            para(vec![]),
        ]);
        assert_eq!(
            doc_to_markdown(&d),
            vec!["# Title", "## Sub", "- a", "  - a1", "- b", "1. one", "2. two", "- [ ] todo", "- [x] done"]
        );
    }

    #[test]
    fn plain_text_joins_paragraphs() {
        let d = doc(vec![para(vec![text("Hot", Value::Null)]), para(vec![text("bath", Value::Null)])]);
        assert_eq!(plain_text(&d), "Hot bath");
    }
}
