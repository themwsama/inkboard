# 09 · Testing

**Target: 80 %+ line coverage** in both the Rust core and the UI logic modules. Components are covered through end-to-end tests. Follow TDD for every module with logic: write the failing test, implement, then refactor.

## 1. Unit tests

### Rust (`cargo test`)

| Module | Tests |
|---|---|
| `paths` | `safe_join` rejects `..`, absolute paths, and symlinks escaping the root. Slug generation: unicode, collisions, reserved names |
| `workspace` | Create, list, and rename. Manifest round trip. Tab order. Delete moves to the Trash (mock trait) |
| `board::save` | Atomic write: a simulated crash mid-write leaves the old file intact. Rev increments. Coalescing keeps only the newest pending snapshot |
| `mirror` | TipTap JSON → Markdown for every mark and node (golden files). Shapes, arrows, and assets listing |
| `watcher` | A self-write is ignored by its hash. External changes emit once after debounce |
| `agents::claude` / `codex` | Parse recorded JSONL fixtures into the expected events. Unknown event types are ignored. Session id extraction. Argv construction for first and resumed runs, with and without the shell setting |
| `mcp::auth` | Missing or wrong token → 401. Wrong Host → 403. Origin present → 403 |
| `mcp::tools` | Schema validation errors for each tool. `add_diagram` limits |
| `video` | URL regex (accept and reject tables). VTT cleanup (rolling duplicates). Keyframe picking against a synthetic score series (count rule, min gap, static fallback). `context.md` rendering |
| `assets` | Name sanitizing and de-duplication. Type sniffing. Size limit |
| `settings` | Defaults. Invalid keymap → defaults. Duplicate keys rejected |

### UI (Vitest)

| Module | Tests |
|---|---|
| `richtext/docsInputRules` | Each rule transforms the doc as expected and does not fire mid-line |
| `richtext/docsKeymap` | Tab/Shift+Tab on list items, Tab outside lists inserts 4 spaces, Backspace at list start, Enter on an empty item |
| `richtext/FontSize` | Step ±1 within 6–96. The box displays the selection size |
| `shapes/sheet/overflow` | Split at block boundary, split inside a long paragraph, underflow pull-back, trailing empty sheet removal, caret relocation |
| `canvas/keymap` | Remap with clash swap, reset, overrides output |
| `canvas/persistence` | Immediate save, in-flight coalescing, rev ordering |
| `canvas/externalMerge` | Added, changed, and deleted records. A local unsaved change wins |
| `layout/diagramLayout` | Each layout returns non-overlapping boxes. The `near` offset avoids existing bounds |
| `mcpBridge/handlers` | Every tool against a headless tldraw editor (`createTLStore` + `Editor` in jsdom). Shapes, bindings, and one history mark per call |
| `chat/chatStore` | Delta assembly, activity lines, stop, error bubble mapping |

## 2. Integration tests (`src-tauri/tests/`)

1. **Save → watch → merge:** write through the store, edit the file externally, and assert a single `board-changed` event plus the correct merged content.
2. **MCP end to end:** start the server, run a real MCP client (rmcp client) with the token, call `add_diagram`, and use a fake UI responder through the relay. Assert the reply and the saved file.
3. **Fake agents:** shell scripts in `tests/bin/claude` and `tests/bin/codex` replay the recorded JSONL with delays. Assert streamed events, stop (SIGINT handling), timeout, and the not-logged-in error.
4. **Video pipeline:** a 60 s fixture MP4 with burned-in captions plus a fixture VTT, with yt-dlp stubbed by a script that copies fixtures. Assert the outputs, the frame count rule (minimum 10), and cleanup of temporary files.
5. **Asset import:** a PDF, DOCX, PNG, and HEIC fixture each produce the expected files and text.

## 3. End-to-end tests (Playwright)

Tauri's WebDriver does not support macOS. E2E therefore runs the **UI in Chromium/WebKit with a mocked `ipc` layer** (an in-memory fake core implementing `src/ipc/commands.ts`). This tests real tldraw and TipTap behavior.

| Flow | Assertions |
|---|---|
| Typing in a sheet | Click into a sheet types at the click point. `- ` makes a bullet. Tab nests. `->` becomes →. ⌘B bolds. Size box +1 → 14px |
| Overflow | Paste 3 pages of text and expect 3 chained sheets. Delete text and the sheets shrink back |
| Tools and keys | V/P/E/T/S/A/L switch tools. S cycles shapes. 1–5 change color. Keys are inert while typing |
| Items | Draw, move, resize, delete. Undo and redo through the buttons and ⌘Z / ⌘⇧Z |
| Clipboard | Copy in tab A, paste in tab B. Duplicate. Right-click menu |
| Tabs | Create, inline rename (Enter, Esc), right-click delete (confirm), ⌘1–9, transition class applied |
| Workspaces | Switch, new workspace, chat note |
| Chat | Send, stream renders, activity line, stop, collapse and robot reopen, ⌘J |
| Settings | Remap key → toolbar badge updates. Background color and pattern apply |
| Drop | Drop PNG/PDF fixtures → image and file card appear |
| Zoom/pan | ⌘+/⌘−/⌘0 change the zoom label. No scroll bars present (`scrollbar-width`/no overflow scroll) |

**Visual regression:** Playwright screenshots of 6 key states, light and dark, with a 0.2 % threshold.

## 4. Manual release checklist (real app, every release)

- [ ] Fresh install. First launch creates `~/Notes/Welcome` and the app opens without a Gatekeeper prompt.
- [ ] Pinch zoom and two-finger pan feel native on the trackpad. Space + drag pans.
- [ ] Chat with Claude Code: "Make a mind map of my notes" draws a diagram, and ⌘Z removes it in one step.
- [ ] Chat with Codex: the same.
- [ ] Import a 10-minute YouTube video with captions → notes tab within 2 minutes. Import a video without captions → the whisper path works.
- [ ] Drag a PDF and a DOCX → cards appear. Ask chat about the PDF → the answer cites its content.
- [ ] Edit `tabs/*.md`? No, it is read-only. Edit a `.board.json` in a text editor → the canvas updates live.
- [ ] Quit mid-typing → no data loss on relaunch.
- [ ] Delete a tab → the file is in the Trash and restorable.
- [ ] Logs contain no errors for the session.
