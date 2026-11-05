# 10 · Roadmap

Each phase ends in a working, installable app. Tasks list their acceptance criteria. "Spec" links point at the document that defines the behavior.

Every task, in every phase, also has these implicit acceptance criteria ([09](09-testing.md)): the fast tier passes in ≤ 5 min (including the feature-flag smoke and the memory and speed smoke), gated code is tested with its flag on and off, and the change is code reviewed through the delivery pipeline.

## Phase 0 · Spikes and verification (de-risk before building)

Throwaway branches. Each spike produces a short note in `docs/spikes/<id>.md` with its result and any plan changes. **Done:** results and the plan changes they caused are indexed in [spikes/README.md](spikes/README.md).

| ID | Spike | Exit criteria |
|---|---|---|
| S1 | Click-to-type on a custom tldraw 5.x shape | A single click inside a sheet's writing area places the caret at the click point. A margin press drags. Works with mouse and trackpad ([04 §3.2](04-canvas-and-editor.md)) |
| S2 | Sheet overflow with TipTap | 3+ pages of mixed content flow across chained sheets with no caret loss. Underflow works. Typing stays under 16 ms per keystroke |
| S3 | tldraw rich-text extension hook | Custom TipTap extensions (font size px, highlight colors, task list, Docs input rules) work inside tldraw `text` shapes through the documented config |
| S4 | Cross-store paste | Copy from a tab's editor and paste into another tab's separate store: shapes, bindings, and images survive |
| T1 | tldraw license | Obtain the non-commercial license key and confirm the watermark terms and placement. Record the key in a git-ignored `.env.local` (`VITE_TLDRAW_LICENSE_KEY`) |
| A1 | Claude Code CLI | Run the exact argv from [05 §2](05-agents-and-mcp.md) against a test MCP server. Record a fixture. Confirm the `--allowedTools` glob for MCP tools |
| A2 | Codex CLI | Confirm the `exec --json` events, `exec resume` syntax, and the HTTP MCP config with bearer env var. Record a fixture. Decide whether the bridge fallback is needed |
| M1 | rmcp streamable HTTP | A minimal axum + rmcp server with auth middleware, reachable from both CLIs |
| V1 | yt-dlp + deno | Captions and 480p download work with the bundled deno, and the `--js-runtimes` flag name is confirmed |
| V2 | whisper.cpp Metal build | `whisper-cli` transcribes a 1-minute clip in under 10 s on the target Mac |
| F1 | File links from Rust | With `objc2-foundation`, create and resolve an `NSURL` bookmark; it follows a renamed and a moved file on APFS. `fsgetpath` finds a file by volume and file id after an atomic save. An unmounted disk image is detected as offline ([07 §2](07-file-import.md)) |
| F2 | `inklink://` scheme | An image served by a Tauri async URI scheme displays in a tldraw image shape through a custom `TLAssetStore`, under the app's CSP ([02 §7.5](02-architecture.md)) |
| P1 | Memory measurement | Read JS heap and DOM counters through CDP in Playwright, `footprint` for the WebContent process, and `phys_footprint` for the core. Confirm the numbers are stable enough (±5 %) to enforce the budgets in [09 §5](09-testing.md) |

**Phase exit:** every spike is green, or the plan is updated with the chosen fallback.

## Phase 1 · Notebook core

**Status: built.** Tasks 1–14 are done, plus a first-launch tour ([01 §15.1](01-ux-spec.md)). `pnpm test` runs the fast tier in about 3 min. `scripts/build-app.sh` and `scripts/install-local.sh` build and install the app.

1. **Scaffold.** Tauri + React + TS, lint and format, Vitest, Playwright, CI-free local scripts, error type, logging. Feature flags (`config/features.json`, `features.rs`, `useFeature`, Settings toggles). Placeholder design tokens in `tokens.css` and a lint rule that rejects color and size literals in UI code, exempting `src/app/constants.ts`, which holds the functional constants the spec requires (sheet metrics, default item sizes, cascade, resize minimums; [02 §2](02-architecture.md)). The fast tier `pnpm test` with the flag-state E2E projects and the perf smoke harness. *Spec:* [09 §4–5](09-testing.md). *Accept:* `pnpm tauri dev` shows an empty window. `pnpm test` runs in parallel, under 5 min, and exercises all 9 flag states.
2. **Settings and root folder.** `settings.rs`, first-launch Welcome inkboard, root picker. *Accept:* the root can be changed in Settings → General, and the app rescans.
3. **Inkboards and tabs.** One folder per inkboard, manifest, create, rename, duplicate, delete to Trash, switcher popover, flat tab list, inline rename, right-click menu, ⌘1–9. *Spec:* [01 §3–4](01-ux-spec.md). *Accept:* the E2E "Tabs" and "Inkboards" flows pass.
4. **Canvas host.** tldraw mounted with the store cache, hidden stock UI, custom toolbar (undo, redo, tools, shape picker, 5 colors), zoom control, background from the manifest, no scroll bars, tab transition. *Accept:* the E2E "Tools and keys" and "Zoom/pan" flows pass.
5. **Persistence.** Immediate save with coalescing, atomic write, backups, load, corrupt-file recovery. *Accept:* kill -9 during typing loses at most the in-flight keystroke, and a corrupt file offers a restore.
6. **Lined sheet shape.** Rendering, resize with locked ratio, click-to-type, fonts, sheet tool (L) and "Add lined sheet here". *Accept:* the S1 behavior holds in the product.
7. **Rich text.** Extension set, format bar, px size box, Docs input rules and keymap, checklist toggle. *Spec:* [01 §9](01-ux-spec.md), [04 §3.3–3.4](04-canvas-and-editor.md). *Accept:* the E2E "Typing in a sheet" flow passes.
8. **Overflow chains.** *Accept:* the E2E "Overflow" flow passes, and moving the first sheet moves the chain.
9. **Items, resizing, and clipboard.** Select, move, delete, right-click menu, copy/cut/paste/duplicate across tabs. `resizePolicy.ts` with a rule for every item type and the contract test. *Spec:* [01 §7](01-ux-spec.md), [04 §10](04-canvas-and-editor.md). *Accept:* the E2E "Items", "Resize", and "Clipboard" flows pass.
10. **Keyboard settings and board settings.** Remappable keys, the Board pane. *Accept:* the E2E "Settings" flow passes.
11. **Mirror and watcher.** Markdown mirror on every save, external edit merge. *Accept:* integration test 1 passes. Mirrors match the golden files.
12. **Menu bar and export.** Menus, Reveal in Finder, export PNG and PDF. *Accept:* the exported PDF has one Letter page per sheet.
13. **Packaging.** Icons, `fetch-sidecars.sh` (needed later, set up now), `build-app.sh`, `install-local.sh`. *Accept:* the installed app opens from `/Applications` with no warning.
14. **Design system.** Replace the placeholder tokens with the tokens and components produced by Claude Design, following the handoff in [01 §1.2](01-ux-spec.md). Can land any time after task 4; repeat whenever the design system changes. *Accept:* every "must keep" item in the handoff still holds, E2E passes unchanged, and visual regression baselines are captured.

**Phase exit:** daily-usable notebook without AI. Release checklist items 2, 3, 9, 11, 12, 13.

## Phase 2 · File import (linked files)

1. `link_add` with type sniffing, `links.json`, bookmarks, and file identity. No copying. Derived text, previews, and HEIC conversions into `assets/`. `asset_save` for pasted image data into `assets/pasted/`. *Spec:* [07](07-file-import.md), [03 §10](03-data-model.md).
2. Link resolution (`relPath` → bookmark → path → file id), `link_resolve`, `link_relocate`, keeping unreferenced entries (removal only through "Clean up unused files…"), the `inklink://` scheme and `TLAssetStore`.
3. Drop zone, drop handler, paste handler, file card shape, double-click to open, cross-inkboard paste.
4. Missing-file placeholder with Locate… and Remove for images and file cards, including missing generated files. *Spec:* [01 §12.2](01-ux-spec.md), [04 §11](04-canvas-and-editor.md).
5. Mirror listing for generated, linked, and missing files.
6. PDF and Word files show their pages: the `document` shape with paged and scroll modes, Word pages drawn by the core into `assets/pages/`, PDF.js bundled under the CSP. Word ↔ lined sheets: Edit as sheets and Export as Word…, which also cover Google Docs through `.docx` download and upload. Added after Phase 2 at the owner's request; it needs nothing from Phases 3–6. *Spec:* [07 §6–7](07-file-import.md#6-pages-on-the-board), [01 §12.1](01-ux-spec.md), [04 §4](04-canvas-and-editor.md).

*Accept:* the E2E "Drop", "Documents" and "Missing files" flows and integration tests 5 and 6 pass. Release checklist items 7 and 8 pass. Everything is gated by `fileImport`.

## Phase 3 · Chat with Claude Code and Codex

1. Agent driver trait, binary discovery with the login `PATH`, `agent_check`.
2. Claude driver: argv, stream parser, sessions, stop, timeout, errors.
3. Codex driver: the same.
4. Prompt assembly and the system prompt. `AGENTS.md` and `CLAUDE.md` templates written into workspaces.
5. Chat panel: bubbles, streaming, activity lines, suggestions, context chips, agent picker, collapse and robot button, history persistence.

*Accept:* the E2E "Chat" flow and integration test 3 pass. Asking "What's on my Lecture 1 tab?" answers from the mirror with both agents. With `chat` off, no chat UI or agent process exists.

## Phase 4 · MCP: agents draw

**Status: built.** Integration test 2 is `src-tauri/tests/mcp_end_to_end.rs`; the UI handlers are tested in `src/mcp/handlers.test.ts` and the acceptance flow in `e2e/mcp.spec.ts`.

1. rmcp server, auth middleware, config files for both agents, relay to the UI.
2. Tools: `list_tabs`, `read_tab`, `create_tab`, `add_sheet`, `append_to_sheet`, `add_text`, `add_shape`, `add_arrow`, `add_drawing` (pen strokes), `update_shape` (resize rules for every item type), `delete_shape`, `place_image` (generated images inside the inkboard, referenced in place), `search`. Missing files reported in `read_tab` and `list_tabs`. Tool registration per feature flag.
3. `add_diagram` with elkjs layouts, placement, preview PNG.
4. Diagram guidance in the server instructions, tool descriptions, and `AGENTS.md`.

*Accept:* integration test 2 passes. "Make a mind map of my notes" produces a clean mind map with both agents and undoes in one ⌘Z.

## Phase 5 · YouTube import

**Status: built.** Integration test 4 is `src-tauri/tests/video_import.rs` with the sidecar fakes in `src-tauri/tests/bin/video/`, and `perf_video.rs` checks memory and processes after an import. Release checklist item 6 needs real videos on the Mac ([RELEASE-CHECK-LOCAL](RELEASE-CHECK-LOCAL.md)).

1. Sidecar management (copy to Application Support, yt-dlp self-update, model download).
2. Pipeline steps 0–8 with progress, cancel, and retry.
3. Notes step through the agent, plus new tab creation, caption, and toast.
4. MCP `import_video` and `get_video_context`.

*Accept:* integration test 4 passes, including the memory and cleanup assertions. Release checklist item 6 passes on two real videos (one with captions, one without). With `whisperFallback` off, a video without captions fails with the documented message.

## Phase 6 · Polish and search

**Status: built,** except what needs the Mac: the 60 min run on the real app and the release checklist ([RELEASE-CHECK-LOCAL](RELEASE-CHECK-LOCAL.md)). Search is `src-tauri/src/search/` with ⌘F and ⌘⇧F in `src/search/`. A perf pass made sheets out of view render without an editor (04 §3.1). Coverage on Linux: Rust 85 % of lines, UI logic 93 %.

1. Search (FTS5) with a ⌘F canvas search and a ⌘⇧F inkboard search panel. It also feeds MCP `search`.
2. Reduced-motion support, dark chrome QA, accessibility pass (focus rings, labels, VoiceOver names on the toolbar).
3. Performance pass: the soak tier against every budget in [09 §5](09-testing.md) and [04 §9](04-canvas-and-editor.md), including the 60 min memory stability run.
4. v1.1 backlog items (below) as time allows.

*Accept:* the full release checklist passes, and coverage is ≥ 80 % in Rust and UI logic.

## v1.1 backlog (not required for v1)

- Drag to reorder tabs.
- Thumbnails on large file cards for files other than PDF and Word (PDF and Word items already show their pages).
- ~~"Clean up unused assets"~~ Done (hardening F2): Settings → Board → "Clean up unused files…" removes unreferenced link entries and moves unreferenced generated files to the Trash.
- Intel or universal build.
- Per-tab persistent undo history.
