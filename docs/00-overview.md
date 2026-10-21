# 00 · Overview

## Problem

Note-taking tools split into two camps:

- **Document editors** (Google Docs) type well but cannot draw.
- **Whiteboards** (Jamboard, Excalidraw, FigJam) draw well but type poorly.

Neither understands a YouTube lecture. Neither hands its content to a local coding agent.

Inkboard combines a Docs-quality typing surface with a minimal whiteboard. Its content stays in plain local files that Claude Code and Codex can read and edit.

## Goals

1. **Minimal and intuitive.** One small floating toolbar. No ribbons and no nested menus. Every tool has a single-key shortcut. The look comes from a design system built with Claude Design; this plan fixes behavior, not visuals.
2. **Typing feels like Google Docs.** Letter pages, 13px single-spaced text, and the usual shortcuts and auto-formatting.
3. **Drawing feels like Jamboard or Excalidraw.** Freehand ink, circles, rectangles, diamonds, triangles, and arrows. Every kind of item can be moved, resized, copied, and undone.
4. **Files are the source of truth.** Every inkboard the user creates is one folder, and every tab is a file in it. Files Inkboard generates live inside that folder. Files the user brings in stay where they are and are linked. Notes survive without the app.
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
- Nested tabs, nested inkboards, or any grouping above an inkboard.
- Copying dropped files into the inkboard (they are linked in place).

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
| D8 | Organization | Each **inkboard** the user creates is exactly one folder under the root (called a *workspace* in code and file formats). Each inkboard has a flat list of one or more tabs |
| D9 | Tab | One endless canvas per tab, one file per tab |
| D10 | Paper | Fixed US Letter sheets (8.5 × 11 in = 816 × 1056 px at 96 dpi), **lined only**, 1 in margins. When a sheet fills, text continues onto a new sheet below |
| D11 | Text default | 13px, single-spaced (16px line pitch), matching the ruled lines |
| D12 | Font size unit | Pixels, in a Docs-style number box with − / + |
| D13 | Fonts | Three choices per sheet: Sans, Serif, Hand. The faces are set by the design system (defaults: system sans, New York, a bundled open-license hand font) |
| D14 | Formatting | Bold, italic, underline, strikethrough, 4 highlights, 5 text colors, size, H1/H2, bullets, numbers, checklist, alignment, link |
| D15 | Docs-style typing | `- ` and `* ` make bullets, `1. ` numbers, `[] ` a checklist, `# ` and `## ` headings. Tab and Shift+Tab indent and outdent. `->` becomes →, `--` becomes — |
| D16 | Tools | Undo, Redo, Select (V), Pen (P), Eraser (E), Text (T), Shape (S, cycles circle/rect/diamond/triangle), Arrow (A), 5 ink colors (1–5: black, red, blue, green, orange; values from the design system) |
| D17 | Removed from toolbar | Image and Paper buttons. Images arrive by drag/drop or paste. Sheets come from the L key or right-click "Add lined sheet here" |
| D18 | Keys | Every tool has a key. Keys are remappable in Settings → Keyboard |
| D19 | Board background | Set only in Settings → Board: color (5 presets from the design system) and pattern (dots, grid, plain) |
| D20 | Navigation | Pinch zoom 25–400 %, two-finger pan, space + drag pan, **no scroll bars** |
| D21 | Editing | Click a sheet to type there. Drag a sheet's margin to move it. **Every kind of item is resizable**, with per-type rules for aspect ratio, reflow, and minimum size ([01 §7.1](01-ux-spec.md)) |
| D22 | Clipboard | ⌘C, ⌘X, ⌘V, ⌘D plus a right-click menu. Paste works across tabs and inkboards |
| D23 | Undo | Undo and Redo buttons plus ⌘Z and ⌘⇧Z, per tab |
| D24 | Save | Immediately on every change. No timer and no save button |
| D25 | Tabs | Double-click to rename inline. Right-click for Rename, Duplicate, Delete. Delete moves the file to the macOS Trash |
| D26 | Chat | Simple chat messages, collapsible. A reopen-chat control brings it back. Agent picker: Claude Code or Codex |
| D27 | Agent edits | Through MCP tools into the live canvas. Agents read files directly |
| D28 | Diagrams | `add_diagram` tool with auto-layout, plus written guidance so agents draw well |
| D29 | YouTube | Import produces formatted notes on lined sheets plus `context.md`, all saved inside the inkboard folder. No video card |
| D30 | Keyframes | 1 per 30 s of video, minimum 10, maximum 240, sharpest scene-change frame per slot |
| D31 | Files | Drag/drop images (shown inline), PDF and DOCX (file cards whose text agents can read). Dropped files are **linked in place, not copied** ([07](07-file-import.md)) |
| D32 | Transitions | Animation for tab switches, menus, dialogs, and panel collapse. Curves and durations come from the design system (at most 300 ms) |
| D33 | Repository | Private GitHub repo `themwsama/inkboard` |
| D34 | Visual design | Produced with Claude Design from the Inkboard design system. This plan specifies behavior, layout regions, and functional constraints; every color, radius, shadow, chrome size, icon, and motion value in it is a placeholder ([01 §1](01-ux-spec.md)) |
| D35 | Generated files | Everything Inkboard creates (video transcripts, keyframes, `context.md`, pasted clipboard images, converted images, extracted text, diagram previews) is saved inside the inkboard folder ([03 §2](03-data-model.md)) |
| D36 | Linked files | Files the user drops or pastes from elsewhere on the Mac are referenced, not copied. The reference stores the path plus a macOS bookmark and file identity, so it survives moves and renames and re-resolves on open ([07 §2](07-file-import.md)) |
| D37 | Missing files | An item whose file is gone shows a "deleted or moved" placeholder with Locate… and Remove. Agents see it as missing too ([01 §12.2](01-ux-spec.md)) |
| D38 | Feature flags | Optional features (chat, MCP canvas tools, YouTube import, whisper fallback, file import, search, export) sit behind flags with build-time defaults and `settings.json` overrides. The app must work with each one on and off ([09 §4](09-testing.md)) |
| D39 | Quality gates | Every change is code reviewed and passes the fast test tier, including memory and speed checks, before it merges ([09 §5–6](09-testing.md)) |

## Glossary

| Term | Meaning |
|---|---|
| Root folder | Folder that holds all inkboards (default `~/Notes`) |
| Inkboard | What the user creates and names: exactly one folder under the root, holding a flat list of tabs plus the files Inkboard generated for it. Called a *workspace* in code, IPC, and file formats |
| Workspace | The code and file-format name for an inkboard (`workspace.json`, `workspace_create`) |
| Tab | One endless canvas inside an inkboard, stored as one file |
| Sheet | A lined Letter page placed on the canvas. Sheets in a chain flow text into each other |
| Item | Anything on the canvas: sheet, text, shape, arrow, stroke, image, file card, group. Every item is resizable |
| Generated file | A file Inkboard created. Always stored inside the inkboard folder |
| Linked file | A file the user brought in from elsewhere on the Mac. It stays where it is and the inkboard stores a reference to it in `links.json` |
| Missing file | A linked or generated file that cannot be found. Its item shows a placeholder |
| Feature flag | A named switch that turns one optional feature on or off ([09 §4](09-testing.md)) |
| Design system | The source of every visual value (tokens, components, icons), produced with Claude Design |
| Mirror | Auto-generated Markdown copy of a tab for agents to read |
| Core | The Rust half of the app |
| UI | The React half of the app, running in the webview |
