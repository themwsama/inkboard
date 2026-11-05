# 01 · UX specification

This document describes what the user sees and does: behavior, interactions, layout regions, and functional constraints. It does **not** define the visual design.

The visual design is produced with **Claude Design** from the Inkboard design system. The approved clickable mockup is a reference for behavior and layout regions only. Its colors, sizes, shapes, and icons are not a visual spec. Wherever this text and the mockup disagree, this text wins. Wherever this text and the design system disagree on a visual detail, the design system wins.

## 1. Design system and handoff

### 1.1 How to read this spec

- **Required** statements describe behavior, content, key bindings, layout regions, and functional constraints. The build must match them exactly.
- **Visual** details (colors, radii, shadows, exact chrome sizes, spacing, typography of the chrome, iconography, motion values) belong to the design system. Where this plan names one, it is a **non-binding placeholder** that the design system replaces. Placeholders are marked *(placeholder)*.
- Code reads every visual value from design tokens (CSS custom properties, see [02 §3](02-architecture.md)), never from literals, so the design system can change them without code changes. Required functional values (sheet metrics, default item sizes, resize minimums) live in one constants module instead ([02 §2](02-architecture.md)).

### 1.2 Design handoff

| The design may freely decide | The design must keep |
|---|---|
| Color palette for chrome, light and dark | Color appears in user content only through user choices (ink, highlights, board background). Chrome must never compete with content |
| The actual values of the 5 ink colors, 4 highlight colors, and 5 board background presets | Their **count and names** (ink: black, red, blue, green, orange; highlights: yellow, green, blue, pink). Ink and highlights stay legible on a sheet and in export. Stored data names colors, not hex values, so a palette change needs no migration |
| Radii, shadows, borders, strokes, density, spacing | The layout regions in §2 and the minimum window size 900 × 600 |
| Exact widths of the sidebar, chat panel, toolbar, and controls | The canvas keeps the remaining width, and stays usable at the minimum window size with both panels open |
| Iconography, glyphs, and whether controls show icons, labels, or both | Every tool shows its current key binding and has a tooltip `Name (Key)` |
| Chrome typeface and sizes | Sheet typography in §8: 13px body on a 16px line pitch that matches the ruled lines, H1 26px and H2 17px on a 32px pitch |
| Look of the sheet: paper tone, rule color, shadow, page label style | US Letter 816 × 1056 px, 1 in margins (96px left, right, top; 64px bottom), one rule every 16px aligned to the text baseline grid. Sheets read as paper in both light and dark chrome, so export matches the screen |
| The three faces behind Sans, Serif, and Hand (bundled fonts must use an open license) | Exactly three font choices per sheet, each fitting the 16px line pitch |
| Look of the board patterns (dot size, grid weight, spacing) | Three pattern choices: dots, grid, plain. Patterns are drawn in page space and zoom with the canvas |
| Motion curves and durations | Tab switches, menus, dialogs, and panel collapse animate. No transition exceeds 300 ms. With `prefers-reduced-motion`, transforms are dropped and only opacity changes (or nothing) remain |
| Look of selection outlines, resize handles, drop zones, toasts, bubbles, badges, missing-file placeholders | Every state in this spec is visible and distinguishable: selected vs not, active tab, active tool, disabled buttons, user vs agent message, missing file |
| Ordering and grouping of controls inside the toolbar and format bar | One small toolbar with no ribbons and no nested menus (the shape picker is the only popover). Every control and key listed in §5 and §9 is present |
| Dark mode treatment of chrome | Chrome follows macOS appearance through `prefers-color-scheme` |

Copy (labels, messages, toasts) in this spec is required wording unless it is marked *(placeholder)*.

## 2. Window

Layout regions (not a visual layout):

```
┌──────────────┬───────────────────────────────────────────┬──────────────┐
│ inkboard ▾   │  toolbar: history · tools · colors · import│ chat header  │
│ tabs         │                                           │              │
│  Lecture 1   │          endless canvas                   │  messages    │
│  Formulas    │      (lined sheets, shapes, ink)          │              │
│  + New tab   │                                           │  suggestions │
│              │                                           │  context     │
│ settings     │  zoom control                             │  composer    │
└──────────────┴───────────────────────────────────────────┴──────────────┘
   sidebar                       canvas                        chat panel
```

- **Title bar.** Native traffic lights in an overlay title bar. The title reads `<Inkboard name> — <Tab name>`. A save indicator shows `Saving…` briefly, then `Saved`.
- **Sidebar** (left). ⌘\ toggles it, animated.
- **Chat panel** (right). Its header hide control or ⌘J toggles it. While the chat is hidden, a **reopen-chat control** (robot icon *(placeholder)*) sits at the canvas edge where the panel was, and clicking it reopens the chat.
- **Minimum window size:** 900 × 600. The last size and position are restored on launch.
- Region widths come from the design system *(placeholder: sidebar 210px, chat 290px)*.

## 3. Inkboards

Each **inkboard** the user creates is exactly **one folder** under the root folder, and holds a flat list of tabs. The user-facing name is "inkboard". Code and file formats call the same thing a *workspace* ([00 Glossary](00-overview.md)). An inkboard is the unit the user thinks of as one project. There is no grouping above or inside it: no nested inkboards, no nested folders, no nested tabs.

- The **inkboard switcher** is the inkboard name at the top of the sidebar. Clicking it or pressing ⌘O opens a popover with:
  - a search field
  - the list of inkboards, marking the current one
  - `＋ New inkboard`
  - the root folder path
- **New inkboard** prompts for a name. It creates the folder `<root>/<Name>/` with one tab named "Tab 1" and opens it. A name that already exists as a folder is rejected with "An inkboard with this name already exists".
- **Switching inkboard:**
  - Closes the current chat context. The agent session is stored per inkboard.
  - Opens the last-used tab of the target inkboard.
  - Shows a chat line: "Switched to X. I only see this inkboard's files."
- A folder added to the root from Finder appears in the list when it contains a valid `workspace.json`.
- On launch, the app reopens the last inkboard and tab (a setting, on by default).

## 4. Tabs (flat list)

Every inkboard has one or more tabs. Each tab is one endless canvas stored as one file in the inkboard folder.

- Each row shows the name and its `⌘N` shortcut (for the first 9 tabs). The active tab is visibly marked.
- **Click** a tab to switch. The canvas transitions to the new tab.
- **Double-click** a tab name to rename it inline. Enter saves, Esc cancels, and clicking away saves. An empty name is rejected.
- **Right-click** a tab for a menu: Rename · Duplicate tab · Move up · Move down · Delete tab.
- **Delete** asks "Delete tab "X"? Its file moves to the Trash." It moves the tab file and its mirror to the macOS Trash. Deleting the last tab creates a blank "Untitled" tab, so an inkboard never has zero tabs.
- `＋ New tab` adds "Untitled" at the end and opens it.
- **Drag to reorder.** Press on a tab and drag up or down; a line marks where it will land, and Esc cancels. The order is stored in `workspace.json`. If it can't be saved, the old order returns and a toast says why. Nothing animates while tabs move.
- **Keyboard.** The tab list is one tab stop. ↑ and ↓ move focus between tabs, Home and End jump to the first and last. Enter or Space switches to the focused tab, F2 renames it (so does Enter on the active tab). ⌥⌘↑ and ⌥⌘↓ move the active tab up or down, as do **Move up** and **Move down** in the tab menu.
- Closing a menu or dialog puts focus back where it was. Tab and Shift+Tab stay inside an open dialog.
- ⌘1–9 jumps to a tab. ⌃Tab and ⌃⇧Tab go to the next and previous tab. ⌥⌘↑ and ⌥⌘↓ reorder (handled in the UI; the native menu has no entry for them).

## 5. Toolbar (floating over the canvas)

One toolbar floats over the canvas. Its controls are grouped as history, tools, ink colors, and Import video. The design system decides placement within the canvas region *(placeholder: top center)* and the order inside each group.

| Control | Default key | Behavior |
|---|---|---|
| Undo | ⌘Z | Undo the last change in this tab. Disabled when there is nothing to undo |
| Redo | ⌘⇧Z | Redo. Disabled when there is nothing to redo |
| Select | V | Select, move, and resize. Default tool |
| Pen | P | Freehand ink in the current color |
| Eraser | E | Click or drag over items to delete them. Pen strokes are erased whole |
| Text | T | Click to create a free text box and start typing. An empty box is discarded on blur |
| Shape (with picker) | S | Drag to size, or click for a 120×80 default. The picker chooses circle, rectangle, diamond, or triangle. Pressing S again cycles the kind |
| Arrow | A | Drag from start to end, or click for a 120px default. Endpoints snap to and bind to shapes |
| Ink colors ×5 | 1–5 | Black, red, blue, green, orange (values from the design system). Sets the color for new items and recolors the selected item |
| Import video | — | Opens the YouTube import dialog ([06](06-video-import.md)). Present only when the `youtubeImport` feature is on ([09 §4](09-testing.md)) |

- Each tool control shows its current key, and its tooltip shows `Name (Key)`.
- There are **no Image or Paper buttons**:
  - **Images** arrive by drag/drop or paste.
  - **Sheets** come from the **L** key (then click to place) or the right-click menu "Add lined sheet here".

## 6. Canvas navigation

- **Pinch** on the trackpad zooms toward the fingers, clamped to 25–400 %.
- ⌘+ and ⌘− zoom by 25 %, and ⌘0 resets to 100 %.
- **Zoom control** in a canvas corner *(placeholder: bottom-left)*: `− 100% +`. Clicking the percentage resets it.
- **Two-finger swipe** pans. **Space + drag** pans with a grabbing cursor.
- **No scroll bars**, ever.
- A new tab opens at 100 % with the first sheet's top-left in view.

## 7. Items: select, move, resize, delete

- **Click** an item to select it. A selected item shows a selection outline and resize handles.
- **Drag** to move.
- **Delete or Backspace** removes the selected item when not typing. **Esc** stops typing, then deselects.

### 7.1 Resizing

**Every kind of item on the board is resizable**: sheets, text boxes, shapes, arrows, freehand strokes, images, documents, file cards, missing-file placeholders, agent-drawn diagrams, groups, and multi-selections. Any item type added later must declare a resize rule in this table before it ships ([04 §10](04-canvas-and-editor.md)).

Holding **Shift** while dragging a handle locks the aspect ratio for every type that resizes freely.

| Item | Handles | Aspect ratio | Content on resize | Minimum |
|---|---|---|---|---|
| Lined sheet | Corners | Always locked to Letter | Scales visually. Text never reflows, because the page is a page. Resizing one sheet of a chain resizes every sheet in that chain to the same width and re-stacks the following sheets with the scaled 40px gap | 240px wide |
| Text box | Corners and left/right sides | Corners: locked. Sides: width only | Corners scale the text with the box. Sides change the wrap width and the text reflows at the same font size | 32px wide |
| Shape (circle, rectangle, diamond, triangle) | Corners and sides | Free (Shift locks) | The outline resizes. The label keeps its font size and rewraps | 24 × 24 |
| Arrow | Start and end handles, plus the selection box | Free (Shift locks) | Dragging an endpoint moves that end. Bound ends stay attached to their shapes. Resizing the box scales the unbound geometry | 24px long |
| Freehand stroke | Corners and sides | Free (Shift locks) | The stroke path scales. Stroke thickness stays the same | 8px on the longer side |
| Image | Corners and sides | Free (Shift locks) | The image stretches to the box. Pixels are never resampled on disk | 24 × 24 |
| Document (PDF or Word pages) | Corners and sides | Free (Shift locks) | The pages refit inside the item and redraw sharper when larger. The page bar hides the name below 400px wide and the mode switch below 240px | 160 × 120 |
| File card | Corners and sides | Free (Shift locks) | The layout adapts: the name truncates and the details hide when the card is too small | 160 × 48 |
| Missing-file placeholder | Same as the item it stands in for | Same as that item | Keeps the item's size and rules. Below 160 × 64 it shows only an icon and the file name, and Locate and Remove move to the right-click menu | That item's minimum |
| Multi-selection, group, or agent-drawn diagram | Corners and sides of the selection box | Free (Shift locks) | Every child scales its position and size proportionally and then applies its own rule (sheets stay Letter, labels keep their font size, bound arrows follow their shapes) | Each child's own minimum |

- A resize is one undo step.
- Agent resizes through MCP `update_shape` follow the same rules ([05 §5.1](05-agents-and-mcp.md)).

### 7.2 Context menu and clipboard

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

  Right-clicking empty canvas offers Paste here and Add lined sheet here. Right-clicking a missing-file placeholder adds Locate… and Remove (§12.2). Files add their own items above Copy (§12.1): **Open** on a document or file card, **Edit as sheets** on a Word document, **Show pages** on a PDF or Word file card, and **Export as Word…** on a lined sheet.
- **Clipboard:**
  - Copied items paste at the pointer, in **any tab or inkboard**. Pasting a linked image, document or file card into another inkboard links the same original file there: it reuses that inkboard's link if the file is already linked, and the text and previews chat reads are generated inside the target inkboard. Pasting an item whose file was generated inside the source inkboard copies that file into the target inkboard ([07 §4](07-file-import.md)).
  - Duplicate offsets the copy by 24px.
  - Pasting image data from the system clipboard (a screenshot) saves it inside the inkboard and places it.
- **Multi-select** (shift-click and marquee) comes from tldraw for free and is kept.

## 8. Lined sheets

- **Size:** 816 × 1056 px (US Letter at 96 dpi). The sheet reads as paper *(placeholder: white with a soft shadow)*.
- **Margins:** 1 in (96px) left, right, and top. 64px at the bottom. The writing area is therefore 624 × 896 px.
- **Rules:** a horizontal rule every 16px, aligned with the text baseline grid starting at the top margin. Rule color comes from the design system.
- **Text:** 13px, single-spaced (16px line pitch). Headings: H1 26px on a 32px line, H2 17px on a 32px line.
- **Page label:** each sheet shows `Letter · N`. Placement and style come from the design system *(placeholder: bottom right)*.
- **Click to type.**
  - Clicking anywhere inside the writing area places the caret there and starts editing immediately, as in Google Docs.
  - Pressing on the **margin** (outside the writing area) selects the sheet and lets you drag it.
- **Overflow.** When text passes the bottom of the writing area, the trailing blocks move to the next sheet in the chain. The next sheet is created 40px below if it does not exist. Sheets in a chain move together when the first one is dragged.
- **Fonts:** each sheet has one font (Sans, Serif, or Hand), chosen in the format bar.

## 9. Typing and formatting (sheets and text boxes)

### Floating format bar

The format bar appears next to any non-empty text selection without covering it. It contains these controls (order and look come from the design system):

- **Font select:** Sans, Serif, or Hand (applies to the whole sheet).
- **Bold, Italic, Underline, Strikethrough.**
- **Size box:** pixels, 6–96. − and + step by 1. Typing a number and pressing Enter applies it. The box shows the size at the selection.
- **Highlights:** yellow, green, blue, pink.
- **Bullets.**
- **Text color:** the 5 ink colors.

### Auto-formatting at line start, triggered by the space

| Typed | Result |
|---|---|
| `- ` or `* ` | Bullet list |
| `1. ` or `1) ` | Numbered list |
| `[] ` or `[ ] ` | Checklist. Clicking the box ticks it: the box shows as checked and the text gets a strike-through |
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

Present only when the `chat` feature is on ([09 §4](09-testing.md)).

- **Header:** "Chat", the agent picker (`Claude Code` / `Codex`), **New chat** (＋), and a hide control.
- **New chat** starts the conversation over for the current agent: the panel clears to the note "New chat with Claude Code. The earlier conversation is kept in the inkboard folder." and the next message starts a fresh agent session. It is disabled while a reply streams.
- **Messages:**
  - The user's messages and the agent's messages are visually distinct *(placeholder: user right-aligned, agent left-aligned)*.
  - Agent messages carry the label `Claude Code · in <Inkboard name>`.
- **Citations:** a tab or item an agent links (`[label](inkboard:tab/<tabId>#<shapeId>)`) shows as an inline link-styled button "Open tab `<title>`"; a click opens the tab and selects the item, as a ⌘⇧F result does. An unknown tab shows as plain text. On a `Video: …` notes tab (or a reply that links a video), `[mm:ss]` and `[h:mm:ss]` become "Play at 1:23" buttons that open the video in the browser at that time. Format: [05 §9](05-agents-and-mcp.md).
- **Activity lines** sit under a reply in secondary text, for example `✓ add_diagram · layout: mindmap · 6 shapes · 5 arrows` or `read videos/…/context.md`.
- **Typing indicator:** `Claude Code is thinking…` while the reply streams.
- **Suggestions** above the composer: two contextual prompts, for example "Make a mind map of my lecture notes".
- **Context chips:** `Tab: <name>` and `Selection: <n> <type>`. These are sent with every message.
- **Composer:** a text field with a send button. Enter sends and Shift+Enter adds a newline.
- **Stop:** while a reply streams, the send button becomes a stop button and stops the agent.
- **Errors**, such as the CLI missing, a login being needed, or a timeout, appear as an agent message with the exact fix command.
- **Switching agent** adds the note "Switched to Codex. Same inkboard, separate conversation."
- **History** persists per inkboard and agent (see [03](03-data-model.md)).

## 11. Import video dialog

Present only when the `youtubeImport` feature is on. See [06](06-video-import.md) for the pipeline. The dialog contains:

- A URL field, pre-validated as YouTube.
- Two checkboxes, both checked by default:
  - "Write notes onto lined sheets" (shown only when the `chat` feature is on)
  - "Keep context for chat questions"
- A live step list that marks each finished step:
  1. Fetching title and chapters
  2. Getting transcript
  3. Extracting keyframes (N min → M frames)
  4. `<Agent>` is writing notes
- **Cancel** and **Import** buttons. Cancel stops the job. Esc or a click outside hides the dialog without stopping a running import; Import video shows the running job again.

On success, a new tab `Video: <title>` opens with the notes sheets. The first sheet has a caption above it: "Imported from YouTube · context saved for chat". A toast confirms. Everything the import produces is saved inside the inkboard folder ([03 §2](03-data-model.md)).

## 12. Files on the board

### 12.1 Drag and drop, paste

Present only when the `fileImport` feature is on.

- Dragging files over the canvas shows a drop zone over the whole canvas: "Drop images, PDFs or Word docs onto the board".
- **Dropped files are linked, not copied.** The item points at the file where it already lives on the Mac. Inkboard never moves, copies, or modifies the original ([07](07-file-import.md)).
- **Images** become image items at the drop point, sized 240px wide at their natural aspect ratio.
- **PDF and Word** files (`pdf`, `docx`, `doc`) become **documents** that show their real pages, 320px wide and as tall as the first page plus the page bar ([07 §6](07-file-import.md#6-pages-on-the-board)):
  - The page bar shows the type badge (`PDF` or `DOCX`), the name when the item is wide enough, the pager `‹ [3] of 12 ›`, and the mode switch.
  - **One page at a time** (the default): the arrows step a page, and typing a number and pressing Enter jumps to it. Esc puts back the page shown.
  - **Scroll through pages**: the pages stack inside the item. Select the item, then scroll with the wheel or trackpad; an unselected item lets the board pan.
  - The item remembers its page and mode. Page turns are not undo steps; switching modes is.
  - Pages are drawn on the Mac: a PDF by a renderer bundled with the app, a Word file by the core into the inkboard's `assets/pages/`. Nothing goes to the network.
- **Other files** become file cards (240 × 64) showing the `FILE` badge, the file name, the size, and "text readable by chat". PDF and Word cards from an older inkboard offer **Show pages** in their context menu, which turns them into documents in place.
- Double-clicking a document or card, or **Open** in its context menu, opens the file in its default macOS app. Only an accepted file whose type matches the item is opened; anything else (a script, an app, an executable, a generic `FILE`) is shown in Finder instead, with the toast "Shown in Finder · not a file Inkboard opens" ([07 §1](07-file-import.md)).
- Files over 200 MB are still linked. An image or document that large shows "Too large to display"; a card reads "too large to read". Each still opens on double-click.
- Several files cascade by 28px each.
- A toast reports "Added N files · linked from their current location".
- **Pasted image data** (a screenshot) has no original file, so it is saved inside the inkboard folder and placed.
- **Word documents and sheets** ([07 §7](07-file-import.md#7-word-documents-and-sheets)):
  - **Edit as sheets** (right-click a Word document) puts its text on new lined sheets to the right, with the caption "From \<name\>". Headings, bold, italic, underline, strikethrough, highlights, ink colors, font sizes, alignment, lists, checklists and links carry over, and text that does not fit runs on to more sheets of the chain. The toast reads "Made sheets from \<name\> · the original is unchanged", followed by what was left out (for example "tables became paragraphs · pictures left out"). One undo removes the sheets. The Word file is never changed.
  - **Export as Word…** (right-click any sheet, when export is on) saves the sheet's chain as a `.docx` with the same formatting. It suggests the original Word file's name for sheets made from one.
  - **Google Docs:** download a Doc as Word (File → Download → Microsoft Word) and drop it on the board; upload an exported `.docx` with File → Open → Upload. There is no Google account connection.

### 12.2 Missing files

When a file an item depends on is gone (a linked original was deleted, moved where Inkboard cannot find it, or is on a drive that is not connected; or a generated file inside the inkboard was removed), the item stays on the board as a **missing-file placeholder**:

- It keeps the item's position, size, and resize rules (§7.1).
- It shows the file name and the reason:
  - "Item deleted or moved" with the last known location.
  - "On a drive that isn't connected" when the file's volume is not mounted.
- It offers two actions:
  - **Locate…** opens a file picker. The chosen file must be the same kind (an image for an image item, a document for a document or file card). Every item in the inkboard that uses the same link updates at once.
  - **Remove** deletes the item, as one undo step.
- When the file comes back (the drive is reconnected, or the file is restored from the Trash), the item recovers on its own the next time the inkboard opens or the app regains focus.
- Agents see the same state: the mirror and MCP tools report the item as missing ([03 §6](03-data-model.md), [05 §5.1](05-agents-and-mcp.md)).

## 13. Settings (⚙ in the sidebar footer, or ⌘,)

A modal with four sections: General, Agents (shown only when `chat` is on), Board, Keyboard.

1. **General**
   - Root folder (text field plus a Choose… folder picker).
   - "Open last inkboard on launch".
   - Default agent (shown only when `chat` is on).
   - Agent permissions toggle "Allow agents to run shell commands" (off by default, shown only when `chat` is on; see [05](05-agents-and-mcp.md)).
   - **Features:** one toggle per feature flag ([09 §4](09-testing.md)): Chat with agents, Agents draw on the canvas, YouTube import, Speech-to-text fallback, File import, Search, Export. A changed toggle shows "Restart Inkboard to apply". Dependent toggles are disabled while their parent is off.
2. **Agents**
   - Inkboard has no accounts of its own. Chat uses the Claude Code and Codex CLIs on the Mac, with whatever account each is logged into; a hint under the "Accounts" label says so and that Inkboard never sees the password.
   - One row per agent: its name and a status — **Connected**, **Not logged in**, **Not installed**, **Couldn't check**, or **Checking…** — then the account the CLI names (Claude: email and plan, e.g. "`you@example.com` · Pro"; Codex: the login method, e.g. "ChatGPT") and the CLI version. A missing CLI shows its install command instead.
   - **Log in…** (when installed but not connected) opens Terminal on the CLI's own login: `claude auth login` or `codex login`. The account is connected there, in the CLI's browser flow; Inkboard never reads or stores a credential.
   - **Check again** asks the CLI now. The pane also checks when it opens and each time the window gets focus back, so returning from Terminal updates the row.
3. **Board**
   - Background color: 5 presets from the design system.
   - Pattern: Dots, Grid, or Plain.
   - Applies to every tab in the inkboard and is stored in `workspace.json`.
   - **Clean up unused files…** (disabled with no inkboard open or with `fileImport` off). Saves open tabs, then looks through every tab of the inkboard. With nothing to remove it shows the toast "Nothing to clean up". Otherwise a confirm dialog asks "Move N unused files (X MB) to the Trash and forget M links no item uses?" with **Cancel** and **Move to Trash** (a count of 0 drops its half of the sentence: "Move N unused files (X MB) to the Trash?" or "Forget M links no item uses?"). On confirm the toast says "Moved N files to the Trash" (or "Forgot M links" when there are no files). If the files changed while the dialog was open, it shows the new counts to confirm again. Files linked from elsewhere on the Mac are never touched.
4. **Keyboard**
   - One row per remappable tool (Select, Pen, Eraser, Text, Shape, Arrow, Lined sheet). Click the key, then press a new letter A–Z. A clash swaps the two keys. Esc cancels.
   - "Reset to defaults".
   - A read-only list of fixed shortcuts (undo/redo, clipboard, zoom, pan, panels, tab switching, ink colors 1–5).
   - The toolbar key labels and tooltips update immediately.

## 14. Menu bar

| Menu | Items |
|---|---|
| Inkboard | About, Settings… (⌘,), Quit |
| File | New Inkboard (⌘⇧N), New Tab (⌘T), Open Inkboard… (⌘O), Open Recent ▸, Import Video… (⌘⇧I), Reveal in Finder (⌘⇧R), Export Tab as PDF… / PNG… |
| File → Open Recent | The last 8 inkboards opened, newest first, by name (the open one included); choosing one opens it like a pick in the switcher, and a toast explains if it was deleted meanwhile. Then a separator and Clear Menu. With none: a disabled "No Recent Inkboards" and a disabled Clear Menu. Rebuilt after open, create, rename and a root change. |
| Edit | Undo, Redo, Cut, Copy, Paste, Duplicate, Delete, Select All, Find (⌘F), Find in Inkboard (⌘⇧F) |
| Format | Bold, Italic, Underline, Strikethrough, Highlight, Bigger (⌘⇧.), Smaller (⌘⇧,), Bullets, Numbers, Checklist |
| View | Toggle Sidebar (⌘\), Toggle Chat (⌘J), Zoom In, Zoom Out, Actual Size |
| Window | Standard macOS items |
| Help | Show tour, Reveal Logs |

**Export Tab as PDF… / PNG…** asks where to save first, then renders. On a tab with no items it shows the toast "Nothing to export" and no dialog. While one export runs, pressing the shortcut again does nothing, and an export is dropped quietly if its tab closes while it renders.

Menu items of a feature that is off are removed, and their shortcuts do nothing: Import Video (`youtubeImport`), Export (`export`), Find and Find in Inkboard (`search`), Toggle Chat (`chat`).

### 14.1 Find

Present only when the `search` feature is on.

- **Find (⌘F)** opens a bar at the top right of the canvas: "Find on this tab". Every item whose text holds all the typed words (any case, any accent) is outlined, and the view moves to the first one in reading order and selects it. The bar shows "2 of 5" or "No matches". Enter and ⇧Enter step to the next and previous match; Esc closes it.
- **Find in Inkboard (⌘⇧F)** opens a dialog that searches the whole inkboard as you type: tab titles, everything written on the tabs, the text of linked documents, and imported video transcripts. Each result names its tab and shows the matched words highlighted in context. ↑ and ↓ move through the results; Enter or a click opens the result's tab and selects its item.

## 15. Empty, loading, and error states

| Situation | Behavior |
|---|---|
| First launch | Creates the inkboard folder `~/Notes/Welcome/` with a "Getting started" tab: one sheet listing the keys and the example shortcuts |
| First launch, after the Welcome inkboard opens | The tour (below) starts |
| Root folder missing or unwritable | Blocking dialog: "Choose a notes folder" with a folder picker |
| Tab file corrupt | Open a read-only placeholder: "This tab couldn't be read. A backup from \<time\> is available. Restore?" (backups from `.inkboard/history/`) |
| Linked or generated file missing | The item becomes a missing-file placeholder with Locate… and Remove (§12.2) |
| Agent CLI missing | Message: "Claude Code isn't installed. Install: `npm i -g @anthropic-ai/claude-code`" (Codex: `npm i -g @openai/codex`) |
| Agent not logged in | Message with `claude` or `codex login` instructions, under it **Log in…** (Terminal, as in §13), **Check again**, and **Agent settings**. Only the newest such message has the buttons. A run that fails on login also marks the agent "Not logged in" in Settings → Agents. Check again adds the line "Claude Code is connected. Send your message again." or "Claude Code still isn't logged in." |
| Video import fails | The dialog step shows as failed with a short reason and **Retry**. Already-finished steps are kept |
| Offline | Import is disabled with the tooltip "Needs internet". Chat shows the agent's own network error |
| Feature turned off | Its entry points are absent (toolbar, menus, shortcuts, panels). Items it created earlier still open and render ([09 §4](09-testing.md)) |

### 15.1 First-launch tour

Five coach marks (six with `chat` on), shown once on first launch and replayable from Help → Show tour. Each mark rings its target, and a bubble beside it shows "*n* of 5" (or "of 6"), a title, one or two sentences, **Skip tour**, **Back** (from the second mark on) and **Next** (**Done** on the last mark). Escape, Skip tour and Done all end the tour.

| # | Points at | Title | Says |
|---|---|---|---|
| 1 | Toolbar | Tools and keys | The tool keys from Settings → Keyboard, and that 1–5 switch the ink color |
| 2 | The first sheet | Type on a lined sheet | Click a line and type; `# `, `- `, `[] ` at line start; text flows onto the next sheet; the sheet key adds one |
| 3 | Tab strip | Tabs | Each tab is its own canvas; double-click renames, right-click for more; ⌘T and ⌘1–9 |
| 4 | Inkboard switcher | Inkboards | An inkboard is a folder of tabs in the notes folder; ⌘O |
| 5 | Chat panel header (or the robot while chat is hidden); only with `chat` on | Ask an agent | Claude Code or Codex answer about this inkboard from its tabs; ⌘J hides or shows the chat |
| 5 or 6 | Settings button | Settings | Board colors, tool keys and features live there (⌘,); the tour replays from Help |

- Ending the tour in any way saves `tourSeen: true` in `settings.json`, so it does not start again. Show tour replays it without changing the setting.
- The tour waits for the root folder: while the "Choose a notes folder" dialog is up, it does not start.
- A target that is not on screen (for example a hidden sidebar) gets no ring, and the bubble sits in the middle of the window.
- The tour collects nothing and sends nothing. There are no accounts and no analytics.
