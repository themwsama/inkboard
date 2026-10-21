# 01 · UX specification

This document describes exactly what the user sees and does. The approved clickable mockup is the visual reference. Wherever this text and the mockup disagree, this text wins.

## 1. Visual language

- **Minimal and monochrome chrome.** Color appears only in user content: ink colors, highlights, and the chosen board background.
- **System font** (SF Pro via `-apple-system`) for all chrome at 13px.
- **Chrome palette tokens (light):**

  | Token | Value |
  |---|---|
  | `--bg` | `#fbfbfa` |
  | `--panel` | `#f4f4f2` |
  | `--line` | `#e5e5e2` |
  | `--ink` | `#1d1d1f` |
  | `--muted` | `#8a8a86` |
  | `--sel` | `#3b82f6` |

- **Dark mode** follows macOS through `prefers-color-scheme`:
  - Chrome tokens are inverted: `--bg #1b1b1c`, `--panel #232325`, `--line #333336`, `--ink #ececec`.
  - Sheets stay white with dark text, like paper.
- **Radii:** 6px (small controls), 8–12px (panels).
- **Shadows:** a soft shadow on floating panels only.
- **Motion:** 150–250 ms ease-out on menus, dialogs, tab switches, and panel collapse. Respect `prefers-reduced-motion` by disabling transforms and keeping only opacity changes.

## 2. Window

```
┌──────────────┬───────────────────────────────────────────┬──────────────┐
│ Physics 101 ▾│  ↶ ↷ │ ↖ ✎ ⌫ T ○▾ → │ ●●●●● │ Import video │ Chat  Claude▾ ⟩│
│ TABS         │                                           │              │
│ Lecture 1 ⌘1 │          endless canvas                   │  bubbles     │
│ Formulas  ⌘2 │      (lined sheets, shapes, ink)          │              │
│ + New tab    │                                           │  suggestions │
│              │                                           │  context     │
│ ⚙ Settings   │  − 100% +                                 │  [Message…] ↑│
└──────────────┴───────────────────────────────────────────┴──────────────┘
```

- **Title bar.** Native traffic lights in an overlay title bar. The centered title reads `Workspace — Tab`. A right-aligned save indicator shows `Saving…` briefly, then `Saved`.
- **Sidebar.** 210px wide. ⌘\ toggles it, animated by a grid-column transition.
- **Chat panel.** 290px wide. The ⟩ button in its header or ⌘J toggles it. When the chat is hidden, a 34px square **robot button** appears at the canvas's top-right, and clicking it reopens the chat.
- **Minimum window size:** 900 × 600. The last size and position are restored on launch.

## 3. Workspaces

- The **workspace switcher** is the workspace name at the top of the sidebar, with ▾. ⌘O also opens it. The popover contains:
  - a search field
  - the workspace list, with ✓ on the current workspace
  - `＋ New workspace`
  - the root folder path
- **New workspace** prompts for a name. It creates `<root>/<Name>/` with one tab named "Tab 1" and opens it.
- **Switching workspace:**
  - Closes the current chat context. The agent session is stored per workspace.
  - Opens the last-used tab of the target workspace.
  - Shows a chat line: "Switched to X. I only see this workspace's files."
- On launch, the app reopens the last workspace and tab (a setting, on by default).

## 4. Tabs (flat list)

- Each row shows the name and its `⌘N` shortcut (for the first 9 tabs). The active tab is shown raised.
- **Click** a tab to switch. The canvas fades and slides in (220 ms).
- **Double-click** a tab name to rename it inline. Enter saves, Esc cancels, and clicking away saves. An empty name is rejected.
- **Right-click** a tab for a menu: Rename · Duplicate tab · Delete tab.
- **Delete** asks "Delete tab "X"? Its file moves to the Trash." It moves the tab file and its mirror to the macOS Trash. Deleting the last tab creates a blank "Untitled" tab.
- `＋ New tab` adds "Untitled" at the end and opens it.
- **Drag to reorder** (v1.1, nice to have). The order is stored in `workspace.json`.
- ⌘1–9 jumps to a tab. ⌃Tab and ⌃⇧Tab go to the next and previous tab.

## 5. Toolbar (floating, top center of canvas)

Order: `↶ ↷ | ↖ ✎ ⌫ T ○▾ → | ● ● ● ● ● | Import video`

| Button | Default key | Behavior |
|---|---|---|
| ↶ Undo | ⌘Z | Undo the last change in this tab. Disabled when there is nothing to undo |
| ↷ Redo | ⌘⇧Z | Redo. Disabled when there is nothing to redo |
| ↖ Select | V | Select, move, and resize. Default tool |
| ✎ Pen | P | Freehand ink in the current color |
| ⌫ Eraser (eraser icon) | E | Click or drag over items to delete them. Pen strokes are erased whole |
| T Text | T | Click to create a free text box and start typing. An empty box is discarded on blur |
| ○ Shape ▾ | S | Drag to size, or click for a 120×80 default. The ▾ popover picks circle, rectangle, diamond, or triangle. Pressing S again cycles the kind |
| → Arrow | A | Drag from start to end, or click for a 120px default. Endpoints snap to and bind to shapes |
| ●×5 Ink colors | 1–5 | Black, red (#d64545), blue (#3366cc), green (#2e8b57), orange (#e0892b). Sets the color for new items and recolors the selected item |
| Import video | — | Opens the YouTube import dialog ([06](06-video-import.md)) |

- Each tool button shows its key letter faintly in the bottom-right corner, and its tooltip shows `Name (Key)`.
- There are **no Image or Paper buttons**:
  - **Images** arrive by drag/drop or paste.
  - **Sheets** come from the **L** key (then click to place) or the right-click menu "Add lined sheet here".

## 6. Canvas navigation

- **Pinch** on the trackpad zooms toward the fingers, clamped to 25–400 %.
- ⌘+ and ⌘− zoom by 25 %, and ⌘0 resets to 100 %.
- **Zoom control** at the bottom-left: `− 100% +`. Clicking the percentage resets it.
- **Two-finger swipe** pans. **Space + drag** pans with a grabbing cursor.
- **No scroll bars**, ever.
- A new tab opens at 100 % with the first sheet's top-left in view.

## 7. Items: select, move, resize, delete

- **Click** an item to select it, with a blue outline and 4 corner handles.
- **Drag** to move. **Drag a handle** to resize:
  - Shapes, arrows, strokes, images, and file cards resize freely (minimum 24px).
  - **Sheets keep the Letter aspect ratio** (minimum width 240px). They scale visually; the text does not reflow.
  - Images keep their aspect ratio when Shift is held (v1.1).
- **Delete or Backspace** removes the selected item when not typing. **Esc** stops typing, then deselects.
- **Right-click an item:**

  | Menu item | Shortcut |
  |---|---|
  | Copy | ⌘C |
  | Cut | ⌘X |
  | Paste here | ⌘V |
  | Add lined sheet here | L |
  | Duplicate | ⌘D |
  | Bring to front | — |
  | Delete | ⌫ |

  Right-clicking empty canvas offers Paste here and Add lined sheet here.
- **Clipboard:**
  - Copied items paste at the pointer, in **any tab or workspace**.
  - Duplicate offsets the copy by 24px.
  - Pasting an image file from the system clipboard places the image.
- **Multi-select** (shift-click and marquee) comes from tldraw for free and is kept.

## 8. Lined sheets

- **Size:** 816 × 1056 px (US Letter at 96 dpi), white, with a soft shadow.
- **Margins:** 1 in (96px) left, right, and top. 64px at the bottom.
- **Rules:** a horizontal line every 16px (`#d6e4f5`), aligned with the text baseline grid starting at the top margin.
- **Text:** 13px, single-spaced (16px line pitch). Headings: H1 26px on a 32px line, H2 17px on a 32px line.
- **Page label** at the bottom right: `Letter · N`.
- **Click to type.**
  - Clicking anywhere inside the writing area places the caret there and starts editing immediately, as in Google Docs.
  - Pressing on the **margin** (outside the writing area) selects the sheet and lets you drag it.
- **Overflow.** When text passes the bottom of the writing area, the trailing blocks move to the next sheet in the chain. The next sheet is created 40px below if it does not exist. Sheets in a chain move together when the first one is dragged.
- **Fonts:** each sheet has one font (Sans, Serif, or Hand), chosen in the format bar.

## 9. Typing and formatting (sheets and text boxes)

### Floating format bar

The format bar appears 46px above any non-empty text selection. Its controls, left to right:

```
[Sans▾] | B I U S | [− 13 +] | ▮▮▮▮ (highlights) | • | A (red text)
```

- **Font select:** Sans, Serif, or Hand (applies to the whole sheet).
- **Size box:** pixels, 6–96. − and + step by 1. Typing a number and pressing Enter applies it. The box shows the size at the selection.
- **Highlights:** yellow `#fff3a3`, green `#cdeccf`, blue `#cfe3ff`, pink `#ffd6e7`.
- **Text color:** the 5 ink colors (v1 mockup shows red only; the build offers all 5).

### Auto-formatting at line start, triggered by the space

| Typed | Result |
|---|---|
| `- ` or `* ` | Bullet list |
| `1. ` or `1) ` | Numbered list |
| `[] ` or `[ ] ` | Checklist. Clicking the box ticks it: the box fills and the text gets a strike-through |
| `# ` | Heading 1 |
| `## ` | Heading 2 |

### Inline replacements

| Typed | Result |
|---|---|
| `->` | → |
| `--` | — |

### Keys while typing

| Key | Action |
|---|---|
| Tab | Indent the list item one level (bullet style cycles disc → circle → square; numbers cycle 1 → a → i). Outside a list, insert 4 spaces |
| Shift+Tab | Outdent |
| Enter on an empty list item | End the list |
| Backspace at the start of a list item | Remove its bullet |
| ⌘B / ⌘I / ⌘U | Bold, italic, underline |
| ⌘⇧X | Strikethrough |
| ⌘⇧7 / ⌘⇧8 | Numbered list / bullet list |
| ⌘⇧H | Yellow highlight |
| ⌘K | Link |
| ⌘\ (inside text) | Clear formatting. Outside text, ⌘\ toggles the sidebar |
| ⌘⇧L / ⌘⇧E / ⌘⇧R | Align left, center, right |

Single-key tool shortcuts are **disabled while typing**.

## 10. Chat panel

- **Header:** "Chat", the agent picker (`Claude Code` / `Codex`), and ⟩ to hide.
- **Bubbles:**
  - The user's bubbles are dark and right-aligned.
  - Agent bubbles are light gray and left-aligned, under a small label `Claude Code · in <Workspace>`.
- **Activity lines** sit under a reply in muted 11px text, for example `✓ add_diagram · layout: mindmap · 6 shapes · 5 arrows` or `read videos/…/context.md`.
- **Typing indicator:** `Claude Code is thinking…` while the reply streams.
- **Suggestions** above the composer: two contextual prompts, for example "Make a mind map of my lecture notes".
- **Context chips:** `Tab: <name>` and `Selection: <n> <type>`. These are sent with every message.
- **Composer:** a rounded field with a send button. Enter sends and Shift+Enter adds a newline.
- **Stop:** while a reply streams, the send button becomes ■ and stops the agent.
- **Errors**, such as the CLI missing, a login being needed, or a timeout, appear as an agent bubble with the exact fix command.
- **Switching agent** adds the note "Switched to Codex. Same workspace, separate conversation."
- **History** persists per workspace and agent (see [03](03-data-model.md)).

## 11. Import video dialog

See [06](06-video-import.md) for the pipeline. The dialog contains:

- A URL field, pre-validated as YouTube.
- Two checkboxes, both checked by default:
  - "Write notes onto lined sheets"
  - "Keep context for chat questions"
- A live step list with ✓ marks:
  1. Fetching title and chapters
  2. Getting transcript
  3. Extracting keyframes (N min → M frames)
  4. `<Agent>` is writing notes
- **Cancel** and **Import** buttons. Cancel stops the job.

On success, a new tab `Video: <title>` opens with the notes sheets. The first sheet has a caption above it: "Imported from YouTube · context saved for chat". A toast confirms.

## 12. File drag and drop

- Dragging files over the canvas shows a dashed blue drop zone: "Drop images, PDFs or Word docs onto the board".
- **Images** become image items at the drop point, sized 240px wide at their natural aspect ratio.
- **PDF and DOCX** files become file cards (240 × 64): a red `PDF` or blue `DOCX` badge, the file name, the size, and "text readable by chat". Double-clicking a card opens the file in its default macOS app.
- Several files cascade by 28px each.
- A toast reports "Added N files · copied into assets/".

## 13. Settings (⚙ in the sidebar footer, or ⌘,)

A modal with three segmented tabs.

1. **General**
   - Root folder (text field plus a Choose… folder picker).
   - "Open last workspace on launch".
   - Default agent.
   - Agent permissions toggle "Allow agents to run shell commands" (off by default; see [05](05-agents-and-mcp.md)).
2. **Board**
   - Background color: Off-white `#fbfbfa`, White `#ffffff`, Warm paper `#f6f1e7`, Cool gray `#edf1f5`, Sage `#eef3ec`.
   - Pattern: Dots, Grid, or Plain (segmented control).
   - Applies to every tab in the workspace and is stored in `workspace.json`.
3. **Keyboard**
   - One row per remappable tool (Select, Pen, Eraser, Text, Shape, Arrow, Lined sheet). Click the key, then press a new letter A–Z. A clash swaps the two keys. Esc cancels.
   - "Reset to defaults".
   - A read-only list of fixed shortcuts (undo/redo, clipboard, zoom, pan, panels, tab switching, ink colors 1–5).
   - The toolbar badges and tooltips update immediately.

## 14. Menu bar

| Menu | Items |
|---|---|
| Inkboard | About, Settings… (⌘,), Quit |
| File | New Workspace (⌘⇧N), New Tab (⌘T), Open Workspace… (⌘O), Import Video… (⌘⇧I), Reveal in Finder (⌘⇧R), Export Tab as PDF… / PNG… |
| Edit | Undo, Redo, Cut, Copy, Paste, Duplicate, Delete, Select All |
| Format | Bold, Italic, Underline, Strikethrough, Highlight, Bigger (⌘⇧.), Smaller (⌘⇧,), Bullets, Numbers, Checklist |
| View | Toggle Sidebar (⌘\), Toggle Chat (⌘J), Zoom In, Zoom Out, Actual Size |
| Window | Standard macOS items |

## 15. Empty, loading, and error states

| Situation | Behavior |
|---|---|
| First launch | Creates `~/Notes/Welcome/` with a "Getting started" tab: one sheet listing the keys and the example shortcuts |
| Root folder missing or unwritable | Blocking dialog: "Choose a notes folder" with a folder picker |
| Tab file corrupt | Open a read-only placeholder: "This tab couldn't be read. A backup from \<time\> is available. Restore?" (backups from `.inkboard/history/`) |
| Agent CLI missing | Bubble: "Claude Code isn't installed. Install: `npm i -g @anthropic-ai/claude-code`" (Codex: `npm i -g @openai/codex`) |
| Agent not logged in | Bubble with `claude` or `codex login` instructions |
| Video import fails | The dialog step turns red with a short reason and **Retry**. Already-finished steps are kept |
| Offline | Import is disabled with the tooltip "Needs internet". Chat shows the agent's own network error |
