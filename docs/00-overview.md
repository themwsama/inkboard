# 00 · Overview

## Problem

Note-taking tools split into two camps:

- **Document editors** (Google Docs) type well but cannot draw.
- **Whiteboards** (Jamboard, Excalidraw, FigJam) draw well but type poorly.

Neither understands a YouTube lecture. Neither hands its content to a local coding agent.

Inkboard combines a Docs-quality typing surface with a minimal whiteboard. Its content stays in plain local files that Claude Code and Codex can read and edit.

## Goals

1. **Minimal and intuitive.** One small floating toolbar. No ribbons and no nested menus. Every tool has a single-key shortcut.
2. **Typing feels like Google Docs.** Letter pages, 13px single-spaced text, and the usual shortcuts and auto-formatting.
3. **Drawing feels like Jamboard or Excalidraw.** Freehand ink, circles, rectangles, diamonds, triangles, and arrows. Everything can be moved, resized, copied, and undone.
4. **Files are the source of truth.** Every workspace is a folder, and every tab is a file. Notes survive without the app.
5. **Agents are first-class.** Claude Code and Codex can read every tab and video and draw real diagrams.
6. **YouTube to notes.** Paste a URL and get formatted notes on lined sheets, plus a context file for later questions.
7. **Mac native feel.** Trackpad pinch-zoom, two-finger pan, ⌘ shortcuts, menu bar, and dark-mode chrome.

## Non-goals (v1)

- Multi-user collaboration or cloud sync. Users may put the root folder in iCloud Drive themselves.
- iPad, Windows, Linux, or web builds.
- App Store distribution, notarization, or an Apple Developer account.
- Gemini or any agent besides Claude Code and Codex.
- Commercial distribution. The tldraw license is used under its non-commercial terms.
- A built-in YouTube player or video card on the canvas.
- Nested tabs.

## Decision log

These decisions are final unless a later review reopens them.

| # | Topic | Decision |
|---|---|---|
| D1 | Platform | macOS only, macOS 13+, Apple Silicon first |
| D2 | Use | Personal use only |
| D3 | Signing | No Apple Developer account. Ad-hoc signed local build |
| D4 | Shell | Tauri 2 (Rust core + system WKWebView) |
| D5 | Canvas engine | tldraw (non-commercial license; watermark accepted) |
| D6 | Rich text | TipTap (tldraw's own text engine), extended |
| D7 | Storage | Plain files in a root folder. Default `~/Notes`, changeable in Settings |
| D8 | Organization | Workspaces (one folder each, one "Jamboard" each). A flat list of tabs per workspace |
| D9 | Tab | One endless canvas per tab, one file per tab |
| D10 | Paper | Fixed US Letter sheets (8.5 × 11 in = 816 × 1056 px at 96 dpi), **lined only**, 1 in margins. When a sheet fills, text continues onto a new sheet below |
| D11 | Text default | 13px, single-spaced (16px line pitch), matching the ruled lines |
| D12 | Font size unit | Pixels, in a Docs-style number box with − / + |
| D13 | Fonts | Three choices: Sans (system), Serif (New York), Hand (bundled open font) |
| D14 | Formatting | Bold, italic, underline, strikethrough, 4 highlights, 5 text colors, size, H1/H2, bullets, numbers, checklist, alignment, link |
| D15 | Docs-style typing | `- ` and `* ` make bullets, `1. ` numbers, `[] ` a checklist, `# ` and `## ` headings. Tab and Shift+Tab indent and outdent. `->` becomes →, `--` becomes — |
| D16 | Tools | Undo, Redo, Select (V), Pen (P), Eraser (E), Text (T), Shape (S, cycles circle/rect/diamond/triangle), Arrow (A), 5 ink colors (1–5) |
| D17 | Removed from toolbar | Image and Paper buttons. Images arrive by drag/drop or paste. Sheets come from the L key or right-click "Add lined sheet here" |
| D18 | Keys | Every tool has a key. Keys are remappable in Settings → Keyboard |
| D19 | Board background | Set only in Settings → Board: color (5 presets) and pattern (dots, grid, plain) |
| D20 | Navigation | Pinch zoom 25–400 %, two-finger pan, space + drag pan, **no scroll bars** |
| D21 | Editing | Click a sheet to type there. Drag a sheet's margin to move it. Corner handles resize any item |
| D22 | Clipboard | ⌘C, ⌘X, ⌘V, ⌘D plus a right-click menu. Paste works across tabs and workspaces |
| D23 | Undo | ↶ ↷ buttons plus ⌘Z and ⌘⇧Z, per tab |
| D24 | Save | Immediately on every change. No timer and no save button |
| D25 | Tabs | Double-click to rename inline. Right-click for Rename, Duplicate, Delete. Delete moves the file to the macOS Trash |
| D26 | Chat | Simple chat bubbles, collapsible. A robot button reopens it. Agent picker: Claude Code or Codex |
| D27 | Agent edits | Through MCP tools into the live canvas. Agents read files directly |
| D28 | Diagrams | `add_diagram` tool with auto-layout, plus written guidance so agents draw well |
| D29 | YouTube | Import produces formatted notes on lined sheets plus `context.md`. No video card |
| D30 | Keyframes | 1 per 30 s of video, minimum 10, maximum 240, sharpest scene-change frame per slot |
| D31 | Files | Drag/drop images (shown inline), PDF and DOCX (file cards whose text agents can read) |
| D32 | Transitions | Smooth animation for tab switches, menus, dialogs, and panel collapse |
| D33 | Repository | Private GitHub repo `themwsama/inkboard` |

## Glossary

| Term | Meaning |
|---|---|
| Root folder | Folder that holds all workspaces (default `~/Notes`) |
| Workspace | One folder under the root, which is one board. It has tabs, assets, and videos |
| Tab | One endless canvas inside a workspace, stored as one file |
| Sheet | A lined Letter page placed on the canvas. Sheets in a chain flow text into each other |
| Item | Anything on the canvas: sheet, text, shape, arrow, stroke, image, file card |
| Mirror | Auto-generated Markdown copy of a tab for agents to read |
| Core | The Rust half of the app |
| UI | The React half of the app, running in the webview |
