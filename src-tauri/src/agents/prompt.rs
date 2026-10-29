//! Prompt assembly (05 §4): the system prompt file, and the `[context]` header on every message.
use serde::Deserialize;

const MAX_SELECTION_CHARS: usize = 300;
const MAX_SELECTION_ITEMS: usize = 20;
const MAX_MESSAGE_CHARS: usize = 20_000;

/// What the chat panel sends with a message: the active tab and the selected items.
#[derive(Debug, Clone, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChatContext {
    pub tab_id: Option<String>,
    #[serde(default)]
    pub selection: Vec<SelectedItem>,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SelectedItem {
    pub id: String,
    /// The shape type, e.g. `sheet`, `geo`, `text`.
    pub kind: String,
    /// The item's text or label, if it has one.
    #[serde(default)]
    pub text: Option<String>,
}

/// The active tab as the header names it.
pub struct TabRef<'a> {
    pub id: &'a str,
    pub title: &'a str,
    pub mirror: &'a str,
}

/// The system prompt. Canvas lines appear only when the MCP canvas tools are on, and the shell rule
/// only when agent shell commands are off.
pub fn system_prompt(inkboard: &str, canvas_tools: bool, allow_shell: bool) -> String {
    let mut lines = vec![
        "You are helping inside Inkboard, a canvas notebook. The current directory is the".to_string(),
        format!("inkboard \"{inkboard}\": one folder, with one file per tab. Read AGENTS.md first. Tabs are"),
        "mirrored as Markdown in tabs/*.md. Imported videos are in videos/<id>/context.md with".into(),
        "frames in videos/<id>/frames/. Documents the user linked have extracted text in".into(),
        "assets/text/ and images have previews in assets/previews/; the mirror names them.".into(),
        "Items marked MISSING in a mirror point at a file that was deleted or moved: say so,".into(),
        "do not guess its content.".into(),
    ];
    if canvas_tools {
        lines.push("Never edit *.board.json or *.md mirrors directly: change the canvas only through the".into());
        lines.push("inkboard MCP tools. Keep answers short; the user reads them in a small chat panel.".into());
    } else {
        lines.push("Never edit *.board.json or *.md mirrors directly. Keep answers short; the user reads".into());
        lines.push("them in a small chat panel.".into());
    }
    if !allow_shell {
        lines.push("Do not run shell commands except to read files.".into());
    }
    lines.join("\n") + "\n"
}

fn clip(text: &str, max: usize) -> String {
    let flat = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= max {
        return flat;
    }
    format!("{}…", flat.chars().take(max).collect::<String>())
}

fn describe(item: &SelectedItem) -> String {
    let id = item.id.trim_start_matches("shape:");
    match item.text.as_deref().map(|t| clip(t, MAX_SELECTION_CHARS)).filter(|t| !t.is_empty()) {
        Some(text) => format!("{}:{id} \"{}\"", item.kind, text.replace('"', "'")),
        None => format!("{}:{id}", item.kind),
    }
}

/// An imported video whose notes are on the active tab: its folder id and title (05 §4).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VideoRef {
    pub id: String,
    pub title: String,
}

/// `[context] … [/context]` followed by the user's text. The header always comes first, so the
/// prompt never starts with `-` and is never read as a CLI option.
pub fn message(tab: Option<&TabRef>, selection: &[SelectedItem], videos: &[VideoRef], text: &str) -> String {
    let mut header = vec!["[context]".to_string()];
    if let Some(tab) = tab {
        header.push(format!("active_tab: {} ({}, id {})", tab.title, tab.mirror, tab.id));
    }
    if !selection.is_empty() {
        let items: Vec<String> = selection.iter().take(MAX_SELECTION_ITEMS).map(describe).collect();
        header.push(format!("selection: {}", items.join("; ")));
    }
    if !videos.is_empty() {
        let list: Vec<String> = videos.iter().map(|v| format!("videos/{} ({})", v.id, clip(&v.title, 120))).collect();
        header.push(format!("videos: {}", list.join("; ")));
    }
    header.push("[/context]".into());
    format!("{}\n{}", header.join("\n"), text.trim())
}

/// Codex has no system prompt flag: the first message of a thread carries it as a preamble.
pub fn with_preamble(system: &str, message: &str) -> String {
    format!("{message}\n\n[instructions]\n{system}[/instructions]")
}

/// The user's text, checked before anything is spawned.
pub fn validate_text(text: &str) -> crate::error::AppResult<&str> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Err(crate::error::AppError::invalid("Type a message first"));
    }
    if trimmed.chars().count() > MAX_MESSAGE_CHARS {
        return Err(crate::error::AppError::invalid("That message is too long"));
    }
    Ok(trimmed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn system_prompt_keeps_canvas_lines_only_with_canvas_tools() {
        let on = system_prompt("Physics", true, true);
        assert!(on.contains("inkboard \"Physics\""));
        assert!(on.contains("inkboard MCP tools"));
        assert!(!on.contains("shell"));
        let off = system_prompt("Physics", false, false);
        assert!(!off.contains("MCP"));
        assert!(off.contains("Never edit *.board.json"));
        assert!(off.contains("Do not run shell commands except to read files."));
    }

    #[test]
    fn header_names_tab_and_selection() {
        let tab = TabRef { id: "t_8c1d", title: "Lecture 1", mirror: "tabs/lecture-1.md" };
        let selection = vec![
            SelectedItem { id: "shape:h1".into(), kind: "geo".into(), text: Some("Hot \"bath\"".into()) },
            SelectedItem { id: "shape:abc".into(), kind: "sheet".into(), text: Some("x".repeat(400)) },
            SelectedItem { id: "shape:d".into(), kind: "draw".into(), text: None },
        ];
        let videos = [VideoRef { id: "dQw4w9WgXcQ".into(), title: "Entropy explained".into() }];
        let prompt = message(Some(&tab), &selection, &videos, "  Explain this \n");
        let lines: Vec<&str> = prompt.lines().collect();
        assert_eq!(lines[0], "[context]");
        assert_eq!(lines[1], "active_tab: Lecture 1 (tabs/lecture-1.md, id t_8c1d)");
        assert!(lines[2].starts_with("selection: geo:h1 \"Hot 'bath'\"; sheet:abc \"xxx"));
        assert!(lines[2].contains("…\"; draw:d"));
        assert_eq!(lines[3], "videos: videos/dQw4w9WgXcQ (Entropy explained)");
        assert_eq!(lines[4], "[/context]");
        assert_eq!(lines[5], "Explain this");
    }

    #[test]
    fn a_message_never_starts_like_an_option() {
        assert!(message(None, &[], &[], "-p --help").starts_with("[context]"));
    }

    #[test]
    fn preamble_follows_the_message() {
        let full = with_preamble("SYSTEM\n", "[context]\n[/context]\nhi");
        assert!(full.starts_with("[context]"));
        assert!(full.ends_with("[instructions]\nSYSTEM\n[/instructions]"));
    }

    #[test]
    fn text_is_validated() {
        assert_eq!(validate_text("  hi ").unwrap(), "hi");
        assert_eq!(validate_text("   ").unwrap_err().code, "invalid_input");
        assert!(validate_text(&"a".repeat(MAX_MESSAGE_CHARS + 1)).is_err());
    }
}
