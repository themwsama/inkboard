//! Files written when an inkboard is created: `AGENTS.md`, `CLAUDE.md`, and the Welcome inkboard.
const AGENTS_TEMPLATE: &str = include_str!("../../resources/templates/AGENTS.md");
const DIAGRAM_GUIDANCE: &str = include_str!("../../resources/templates/diagram-guidance.md");

pub const CLAUDE_MD: &str = "@AGENTS.md\n";
pub const FIRST_TAB_TITLE: &str = "Tab 1";
pub const NEW_TAB_TITLE: &str = "Untitled";
pub const WELCOME_NAME: &str = "Welcome";
pub const WELCOME_TAB_TITLE: &str = "Getting started";
pub const TEMPLATE_BLANK: &str = "blank";
pub const TEMPLATE_WELCOME: &str = "welcome";

pub fn agents_md(name: &str) -> String {
    AGENTS_TEMPLATE.replace("{{name}}", name).replace("{{diagram_guidance}}", DIAGRAM_GUIDANCE.trim_end())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn agents_md_fills_placeholders() {
        let md = agents_md("Physics 101");
        assert!(md.starts_with("# Inkboard: Physics 101\n"));
        assert!(md.contains("Prefer add_diagram"));
        assert!(!md.contains("{{"));
    }
}
