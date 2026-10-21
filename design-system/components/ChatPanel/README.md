# ChatPanel

The right panel for talking to Claude Code or Codex about this inkboard.

- Props: `agent` (`claude` · `codex`), `inkboard`, `tab`, `streaming`, `empty`.
- Top to bottom: header (Chat · AgentPicker · hide), messages, Suggestions, ContextChips, Composer. Present only when the `chat` feature is on.
- New messages rise in with a small spring; while streaming the typing dots bounce and send turns to stop.
