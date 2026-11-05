# 09 · Testing

**Target: 80 %+ line coverage** in both the Rust core and the UI logic modules. Components are covered through end-to-end tests. Follow TDD for every module with logic: write the failing test, implement, then refactor.

Every change passes the **fast tier** (§5.4), which includes the feature-flag matrix (§4) and the memory and speed smoke tests (§5), and is **code reviewed** (§6) before it merges.

## 1. Unit tests

### Rust (`cargo nextest run`)

| Module | Tests |
|---|---|
| `paths` | `safe_join` rejects `..`, absolute paths, and symlinks escaping the root. Slug generation: unicode, collisions, reserved names |
| `workspace` | Create (exactly one folder per inkboard, duplicate name rejected), list (folders without a valid `workspace.json` ignored), and rename. Manifest round trip. Tab order. The tab list is never empty. Delete moves to the Trash (mock trait) |
| `board::save` | Atomic write: a simulated crash mid-write leaves the old file intact. Rev increments. Coalescing keeps only the newest pending snapshot |
| `mirror` | TipTap JSON → Markdown for every mark and node (golden files). Shapes, arrows, generated and linked files, and `MISSING` lines with each reason |
| `watcher` | A self-write is ignored by its hash. External changes emit once after debounce. A deleted generated file emits `link-status-changed` |
| `features` | Defaults load from `config/features.json`. Overrides apply. Unknown keys and non-boolean values are ignored. Dependency rules (`chat` off forces `mcpCanvasTools` off; `youtubeImport` off forces `whisperFallback` off). `require()` returns `feature_disabled` |
| `links` | Bookmark create and resolve (behind a trait, with a fake for unit tests). Resolution order: `relPath` → bookmark → path → file id → `missing`/`offline`. Path updated after a move. Stale bookmark refreshed. A file found by path with a new file id gets its identity and bookmark updated. `offline` comes from the volume UUID check, not from the bookmark error. Derived files regenerated when size or mtime change. Same file linked twice reuses the `linkId`. Unreferenced entries and their derived files are kept when the inkboard opens, so a restored tab resolves its links. Entries over 200 MB are neither served nor extracted. `link_relocate` rejects a different kind |
| `links::protocol` | `inklink://` serves a registered, resolved link. Unknown ids, path-like ids, missing files, entries that are not absolute paths or not regular files, and files over 200 MB are refused |
| `agents::claude` / `codex` | Parse recorded JSONL fixtures into the expected events. Unknown event types are ignored. Session id extraction. Argv construction for first and resumed runs, with and without the shell setting, with and without `mcpCanvasTools` |
| `mcp::auth` | Missing or wrong token → 401. Wrong Host → 403. Origin present → 403 |
| `mcp::tools` | Schema validation errors for each tool. `add_diagram` limits. Tool registration per feature state. `place_image` rejects paths outside the inkboard and reports a missing file |
| `video` | URL regex (accept and reject tables). VTT cleanup (rolling duplicates). Keyframe picking against a synthetic score series (count rule, min gap, static fallback). `context.md` rendering. Whisper step skipped with `whisperFallback` off |
| `assets` | Generated paths (`pasted/`, `text/`, `previews/`, `converted/`). Type sniffing. Text extraction cap and the 200 MB skip |
| `settings` | Defaults. Invalid keymap → defaults. Duplicate keys rejected |

### UI (Vitest)

| Module | Tests |
|---|---|
| `richtext/docsInputRules` | Each rule transforms the doc as expected and does not fire mid-line |
| `richtext/docsKeymap` | Tab/Shift+Tab on list items, Tab outside lists inserts 4 spaces, Backspace at list start, Enter on an empty item |
| `richtext/FontSize` | Step ±1 within 6–96. The box displays the selection size |
| `shapes/sheet/overflow` | Split at block boundary, split inside a long paragraph, underflow pull-back, trailing empty sheet removal, caret relocation |
| `canvas/resizePolicy` | Contract test: every registered shape util has `canResize` and a policy. For each type: aspect lock, Shift lock, content rule (scale, reflow, layout), and minimum clamp. Sheet chain resize sets one width and re-stacks. Multi-selection resize applies each child's policy |
| `shapes/missing` | Image and file card render the placeholder for `missing` and `offline`, keep their bounds, show the compact form below 160 × 64, and recover when the status returns to `ok`. Locate calls `link_relocate`. Remove is one history mark |
| `files/docx` | Word fixtures (from pandoc and TextEdit) read to the expected sheet content: headings, marks, highlights, inks, relative font sizes, alignment, nested and typed lists, checkbox controls, `HYPERLINK` fields, and the left-out notice. Sheets → Word → sheets returns the same document. `chainDoc` joins split blocks |
| `files/wordActions` | PDF and Word drops make documents, other files cards. Show pages is one undo step. Edit as sheets is offered for Word only and only with `fileImport`, places a chain to the right as one undo step, and toasts what was left out; a non-Word file adds nothing. Export as Word names the file after its source, writes bytes that read back, and writes nothing when the save is cancelled |
| `canvas/assetStore` | `asset://` and `inklink://` sources resolve. A missing link resolves to the placeholder state, not a broken image |
| `canvas/keymap` | Remap with clash swap, reset, overrides output |
| `canvas/persistence` | Immediate save, in-flight coalescing, rev ordering |
| `canvas/externalMerge` | Added, changed, and deleted records. A local unsaved change wins |
| `layout/diagramLayout` | Each layout returns non-overlapping boxes. The `near` offset avoids existing bounds |
| `mcpBridge/handlers` | Every tool against a headless tldraw editor (`createTLStore` + `Editor` in jsdom). Shapes, bindings, and one history mark per call. `update_shape` size changes obey the resize policy for every item type |
| `features/useFeature` | Entry points render only when their flag is on |
| `chat/chatStore` | Delta assembly, activity lines, stop, error bubble mapping |

## 2. Integration tests (`src-tauri/tests/`)

1. **Save → watch → merge:** write through the store, edit the file externally, and assert a single `board-changed` event plus the correct merged content.
2. **MCP end to end:** start the server, run a real MCP client (rmcp client) with the token, call `add_diagram`, and use a fake UI responder through the relay. Assert the reply and the saved file.
3. **Fake agents:** shell scripts in `tests/bin/claude` and `tests/bin/codex` replay the recorded JSONL with delays. Assert streamed events, stop (SIGINT handling), timeout, and the not-logged-in error.
4. **Video pipeline:** a 60 s fixture MP4 with burned-in captions plus a fixture VTT, with yt-dlp stubbed by a script that copies fixtures. Assert the outputs (all inside the inkboard folder), the frame count rule (minimum 10), cleanup of temporary files, and that no child process remains.
5. **File links:** PDF, DOCX, PNG, and HEIC fixtures in a temp folder outside the inkboard. Assert that nothing is copied, `links.json` is written, and derived text, previews, and conversions land in `assets/`. Then, on real APFS in a temp directory:
   - rename the original → resolves via bookmark, `path` updated
   - move it to another folder → resolves, `path` updated
   - write it in place → resolves, file id unchanged, derived text regenerated
   - save it atomically (temporary file renamed over it, and `NSFileManager replaceItemAtURL`) → resolves via the last known path, new file id stored, derived text regenerated
   - save it atomically, then move it before the next resolve → `missing` (expected; [F1](spikes/F1.md))
   - delete it → `missing`, mirror line marked `MISSING`
   - restore it → back to `ok` on the next resolve
   - move the whole inkboard folder with a file inside it → resolves via `relPath`
   - a link to a file on an unmounted disk image → `offline`
6. **Pasted image data:** `asset_save` writes into `assets/pasted/`, and pasting into another inkboard copies the file there.

## 3. End-to-end tests (Playwright)

Tauri's WebDriver does not support macOS. E2E therefore runs the **UI in Chromium/WebKit with a mocked `ipc` layer** (an in-memory fake core implementing `src/ipc/commands.ts`). This tests real tldraw and TipTap behavior. Tests assert behavior and copy, never colors or pixel sizes, so a design-system change does not break them.

| Flow | Assertions |
|---|---|
| Typing in a sheet | Click into a sheet types at the click point. `- ` makes a bullet. Tab nests. `->` becomes →. ⌘B bolds. Size box +1 → 14px |
| Overflow | Paste 3 pages of text and expect 3 chained sheets. Delete text and the sheets shrink back |
| Tools and keys | V/P/E/T/S/A/L switch tools. S cycles shapes. 1–5 change color. Keys are inert while typing |
| Items | Draw, move, delete. Undo and redo through the buttons and ⌘Z / ⌘⇧Z |
| Resize | One case per item type in [01 §7.1](01-ux-spec.md): sheet keeps Letter ratio and its text does not reflow, chain resizes together, text box reflows from a side handle and scales from a corner, shape, arrow, stroke, image, document, file card, missing-file placeholder, group, and a multi-selection holding an agent diagram. Shift locks the ratio. Minimums clamp. One undo reverts each resize |
| Clipboard | Copy in tab A, paste in tab B. Paste a linked image and a linked PDF card into another inkboard: the target reuses its existing link for the same file or creates a new `linkId`, never the source's id, and the target's `assets/` gets the preview and extracted text. Paste a linked card whose original was deleted into another inkboard: the item shows "Item deleted or moved" with Locate… and Remove. Duplicate. Right-click menu |
| Tabs | Create, inline rename (Enter, Esc), right-click delete (confirm), deleting the last tab leaves "Untitled", ⌘1–9, transition class applied |
| Inkboards | New inkboard creates one folder with "Tab 1". Duplicate name rejected. Switch, chat note |
| Chat | Send, stream renders, activity line, stop, collapse and reopen control, ⌘J |
| Settings | Remap key → toolbar key label updates. Background preset and pattern apply. Feature toggle shows "Restart Inkboard to apply" |
| Drop | Drop PNG/PDF fixtures → image and document appear, toast says "linked" |
| Documents | A dropped PDF shows its first page, takes the page's shape, and is linked, not copied. Paged: the arrows and number box change the page, Esc keeps it, a number past the end clamps, and page turns are not undo steps. Scroll: the wheel scrolls the pages of a selected item without moving the camera, the number box jumps, the page is kept when switching back, and an unselected item lets the board pan. Resize shows the name. A missing document recovers through Locate…. Show pages turns a card into a document. Word: Edit as sheets makes a chain with the mapped formatting and one undo removes it; Export as Word writes a `.docx` with the headings, bold and links; a PDF offers neither |
| Missing files | The fake core reports a link `missing` → placeholder with "Item deleted or moved", Locate… restores the image, Remove deletes it. `offline` shows the drive message. Status `ok` again → item recovers |
| Zoom/pan | ⌘+/⌘−/⌘0 change the zoom label. No scroll bars present (`scrollbar-width`/no overflow scroll) |

**Visual regression:** Playwright screenshots of 6 key states, light and dark, with a 0.2 % threshold: the Welcome inkboard, typing in a sheet with the format bar, the inkboard switcher, Settings, the first tour step, and the notes folder picker. Baselines are captured from the design-system build and re-approved whenever the design system changes (`pnpm test:visual --update-snapshots`); they run in the soak tier only (`pnpm test:visual`).

## 4. Feature gating

### 4.1 Mechanism

Optional features sit behind flags so each can be built, tested, and shipped on or off.

| Flag | Gates |
|---|---|
| `chat` | Chat panel, reopen-chat control, ⌘J, agent commands, the notes step of video import |
| `mcpCanvasTools` | The MCP server and every canvas tool. Requires `chat` |
| `youtubeImport` | Import video button, menu, ⌘⇧I, `video_import`, MCP `import_video` and `get_video_context` |
| `whisperFallback` | Whisper transcription for videos without captions, and the model download. Requires `youtubeImport` |
| `fileImport` | Drop zone, file drop, file and image paste, `link_add`, `asset_save` |
| `search` | ⌘F, ⌘⇧F, the search index, `search` command, MCP `search` |
| `export` | Export Tab as PDF / PNG |

- **Build-time defaults:** `config/features.json`, compiled into the core (`build.rs`) and imported by the UI. All flags default to on.
- **User overrides:** `settings.json` → `features` ([03 §3](03-data-model.md)), editable in Settings → General. Changes apply on the next launch, so a running session never changes shape.
- **Effective set:** defaults, then overrides, then dependency rules. The core computes it once at launch and returns it in `settings_get` as `effectiveFeatures`.
- **Enforcement on both sides:** the core's `features::require()` makes gated commands return `AppError { code: "feature_disabled" }`, and gated services (MCP server, search index, sidecar updates) never start. The UI's `useFeature(flag)` decides whether an entry point renders at all; disabled features leave no dead buttons, empty panels, or live shortcuts.
- **Data compatibility:** data a feature wrote while on always opens with it off. Video notes tabs, linked images and file cards, agent-drawn diagrams, and `videos/` folders are ordinary board content and files.

### 4.2 Flag states under test

Nine states: **all on**, **all off**, and **each flag off alone** (seven). This is a deliberate linear sample, not complete coverage: it proves each feature works on and off on its own, but pairwise combinations (for example `chat` off together with `fileImport` off) are not exercised. Dependency rules only collapse the children of a parent that is off. The matrix stays linear in the number of flags, and a new flag adds one state.

### 4.3 What runs per state

| Layer | How | States |
|---|---|---|
| Rust unit and integration | `rstest` cases parameterized over `FeatureSet`, for every gated command and service | All 9 |
| UI unit | Vitest `describe.each(FLAG_STATES)` over components with gated entry points | All 9 |
| E2E smoke | `pnpm e2e:flags`: one Playwright project per state, run in parallel. The fake core returns that state's `effectiveFeatures` | All 9 |
| Full E2E (§3) | Every flow | All on |

### 4.4 Assertions for each state

For every flag that is off in the state:

1. **No crash, no errors:** the app launches, opens the fixture inkboard, switches through all its tabs, and logs no console or core errors.
2. **No dead UI:** none of the flag's entry points render (toolbar control, menu item, panel, Settings section that depends on it). Its shortcuts do nothing.
3. **Core refuses:** calling a gated command directly returns `feature_disabled`, and gated MCP tools are absent from `tools/list`.
4. **Old data opens:** the fixture inkboard `e2e/fixtures/all-features/` was written with every feature on. It holds a video notes tab, a `videos/<id>/` folder, a linked image, a linked PDF card, a pasted image, an agent-drawn diagram, and a search index. Every tab opens, every item renders (or shows the missing-file placeholder only if its file is actually missing), and items can still be moved, resized, and deleted.
5. **Flags that are on still work:** a short smoke of each enabled feature passes (for example, a drop still links a file when only `search` is off).

## 5. Performance: memory and speed

Memory must stay **minimal and stable**: low at idle, and back to a steady state after every burst of work. Budgets apply to a release build on the target Mac (Apple Silicon).

### 5.1 Budgets

| Area | Scenario | Budget |
|---|---|---|
| Startup | App not running, files in the OS cache, last tab 2 MB → first canvas paint with that tab interactive | < 1.5 s |
| Idle memory | Welcome inkboard, chat closed, 60 s after launch | Core `phys_footprint` ≤ 60 MB (RSS is not used: an empty Tauri app already shows 90–97 MB of RSS from shared system frameworks; [P1](spikes/P1.md)). WebKit WebContent footprint ≤ 250 MB. JS heap used ≤ 80 MB. No sidecar running |
| Tab switching | 200 switches across 10 tabs of 500 KB each | After the run and GC: JS heap ≤ warm-up baseline + 15 MB, WebContent footprint ≤ baseline + 40 MB. The store cache never holds more than 5 tabs |
| Long editing session | Scripted typing, formatting, overflow, and undo in a 5-sheet chain (2 min in the fast tier, 30 min in soak) | JS heap growth after GC ≤ 10 MB over the run. DOM node and listener counts return to baseline after leaving the tab |
| Video import | Full pipeline on the 60 s fixture (fast tier) or a real 20 min video (soak) | Within 30 s of the job ending: core `phys_footprint` ≤ pre-import baseline + 20 MB, zero child processes, no temporary files |
| Agent run | A fake-agent run (fast) or a real one (soak) | After the run: zero child processes, core `phys_footprint` ≤ baseline + 10 MB |
| Missing-file resolution | Resolve 500 links, half of them missing | < 200 ms total. No memory retained after it finishes |
| Soak stability | 60 min mixed scenario (soak tier) | Sampling both processes every 30 s: the slope over the last 30 min ≤ 1 MB per 10 min, and the peak ≤ baseline + 60 MB |
| Latency | The budgets in [04 §9](04-canvas-and-editor.md): tab switch, cold load, typing, save, pinch zoom | As listed there |

### 5.2 How memory is measured

| Process | Fast tier (Playwright, Chromium) | Soak tier (real app, WebKit) |
|---|---|---|
| UI (JS) | CDP `HeapProfiler.collectGarbage`, then `Runtime.getHeapUsage` for the heap and `Memory.getDOMCounters` for DOM nodes and listeners. Take the baseline after a warm-up pass | The perf build (`INKBOARD_PERF=1`) runs scripted scenarios inside the UI. WebKit cannot be forced to GC, so sample after 10 s idle and use the minimum of 3 samples. Measure the app's `com.apple.WebKit.WebContent` process with `footprint -p <pid>`. That process is a child of `launchd`, not of the core, so the perf build finds it as the WebContent process that appeared after launch ([P1](spikes/P1.md)) |
| Rust core | `dhat` heap profiling in `tests/perf_smoke.rs` (`cargo test --release`) asserts peak and retained bytes for save, mirror, link resolution, and the video job with stubs | The perf build samples `phys_footprint` (`proc_pid_rusage`) every 5 s to `perf.jsonl`; budgets use it. RSS is logged next to it as a cross-check only |
| Children | Count child processes of the core after each scenario | Same, plus `lsof` to confirm no temporary file stays open |

A leak is any measurement above its bound. The test prints the samples so the regression can be bisected.

### 5.3 How speed is measured

- Latency budgets run in Playwright with `performance.now()` marks around tab switch, keystroke input handling (from the key event through the ProseMirror transaction, store write, and re-flow measure), and zoom frame times. Keystroke-to-next-frame (`requestAnimationFrame` after input) is reported, not budgeted: it cannot be shorter than one display frame, and headless WebKit runs at 30 fps ([S2](spikes/S2.md)). The fast tier allows 2× the budget to absorb CI noise; soak uses the real budgets in the real app.
- Core save, mirror, and link resolution use `criterion` benchmarks in soak and simple timed assertions in the fast tier.
- Startup is measured in soak by launching the real app and reading the perf log's `first-paint` mark.

### 5.4 Test tiers and run time

| Tier | When | Contents | Wall-clock target |
|---|---|---|---|
| **Fast** (`pnpm test`) | Every change, locally and in the delivery pipeline | Lint, typecheck, Rust unit and integration tests (stub sidecars, fake agents), Vitest, full E2E in Chromium, the 9-state flag smoke, perf smoke (idle memory, 50 tab switches, 2 min editing, fixture video import, fake agent run, link resolution, `dhat` checks, latency at 2×) | **≤ 5 min** on the target Mac. Hard cap 8 min; a run past the cap fails and the slow tests are split or moved to soak |
| **Soak** (`pnpm test:soak`) | On demand, and before every release | The real app perf build in WebKit, the 60 min mixed scenario, the 30 min editing session, a real video import, real agent runs, startup, `criterion` benchmarks, E2E in WebKit, visual regression | ≤ 75 min |

`pnpm test:soak` runs the parts that need no Mac: the 60 min mixed scenario (`perf/soak.spec.ts`; `SOAK_MINUTES` shortens it), the 30 min editing session and the other perf tests at full length, and visual regression. The real-app parts (WebKit, `footprint`, startup, real agents and videos) are in [RELEASE-CHECK-LOCAL](RELEASE-CHECK-LOCAL.md). The fast tier also checks the 2 MB cold tab switch and zooming with 2,000 shapes at 2× budget (`perf/perf.spec.ts`), and `e2e/a11y.spec.ts` runs axe on the main states in light and dark.

**In CI** ([08 §9](08-mac-setup-build-distribution.md)) the fast tier is split into jobs. Lint, typecheck, Vitest with coverage and the Chromium E2E (all flows, the 9 flag states, perf smoke) run on Linux, since they need only the fake core. The Rust job (`fmt`, `clippy -D warnings`, `nextest`) runs on macOS. The `ci-ok` job gathers them into one required check.

**Parallelism** keeps the fast tier quick:

- Rust: `cargo nextest run` runs each test in its own process, all cores. Integration tests use their own temp root folders and random MCP ports, so they never share state.
- UI: Vitest with worker threads.
- E2E: Playwright workers equal to the performance cores. The 9 flag states are separate projects that run side by side, and each test gets a fresh fake core.
- Perf smoke runs last and alone, so other tests do not skew its measurements.
- Rust and UI suites start at the same time; the slowest suite sets the wall-clock time.

## 6. Code review

Code review is a **required step for every change**, together with the fast tier. Every change reaches `main` through the delivery pipeline (`no-mistakes`: automated review, tests, push, pull request, CI). There is no separate manual approval step beyond that pipeline.

### 6.1 Before handing a change to the pipeline

1. Run `/code-review` (the Claude Code review skill) on the diff and fix every correctness finding.
2. If the change touches a security trigger (§6.3), also run `/security-review`.
3. Use the language reviewers for focused passes: `typescript-reviewer` for UI code, `rust-reviewer` for the core, `security-reviewer` for trigger areas, `code-reviewer` for anything else.
4. Fix all CRITICAL and HIGH findings before handing off. Fix MEDIUM findings when practical.

### 6.2 Checklist

- [ ] Behavior matches the spec document for the area. The doc is updated in the same change if behavior changed.
- [ ] Tests were written first and cover the change, including both flag states for gated code (§4).
- [ ] The fast tier passes, including the memory and speed smoke (§5).
- [ ] No visual literals in UI code: colors, sizes, radii, shadows, and motion come from design tokens ([01 §1](01-ux-spec.md)). Functional constants the spec requires (sheet metrics, default item sizes, cascade, resize minimums) come from `src/app/constants.ts`, not inline literals.
- [ ] New item types declare a resize policy ([04 §10](04-canvas-and-editor.md)).
- [ ] Generated files go inside the inkboard folder. User files are linked, never copied or modified ([07](07-file-import.md)).
- [ ] Missing files are handled wherever a file is read (no crash, placeholder or readable error).
- [ ] Errors are handled explicitly and reach the user as readable messages. Nothing is silently swallowed.
- [ ] Functions under ~50 lines, files under ~400 lines, no deep nesting, immutable updates.
- [ ] No `console.log`, `dbg!`, or leftover debug code. No secrets.
- [ ] IPC types regenerated with `tauri-specta` when commands change.

### 6.3 Security review triggers

Run `/security-review` and the `security-reviewer` agent when a change touches:

| Area | What to check |
|---|---|
| MCP server and tools | Token auth, Host and Origin checks, localhost binding, input schemas, inkboard scoping, `place_image` path confinement |
| File access | `paths::safe_join`, link resolution, the `inklink://` scheme (serves registered links only, after the entry checks: absolute path, regular file, at most 200 MB), `links.json` parsing as untrusted input, Tauri `fs` and asset scopes, CSP |
| Process spawning | Agent and sidecar argv (no shell strings), environment passed to children, process-group kill, `allowAgentShell` |
| URL handling | The YouTube URL regex and canonical rebuild, links opened from rich text, `opener` calls |
| Parsing files from disk | Tab files, settings, manifests, and agent JSONL: malformed input must fail safely |

## 7. Manual release checklist (real app, every release)

- [ ] The soak tier (§5.4) passes, including visual regression.
- [ ] Fresh install. First launch creates the `~/Notes/Welcome` inkboard folder and the app opens without a Gatekeeper prompt.
- [ ] Pinch zoom and two-finger pan feel native on the trackpad. Space + drag pans.
- [ ] Chat with Claude Code: "Make a mind map of my notes" draws a diagram, and ⌘Z removes it in one step.
- [ ] Chat with Codex: the same.
- [ ] Import a 10-minute YouTube video with captions → notes tab within 2 minutes. Import a video without captions → the whisper path works.
- [ ] Drag a PDF and a DOCX from Downloads → cards appear and nothing is copied into the inkboard. Ask chat about the PDF → the answer cites its content.
- [ ] Rename the dropped PDF in Finder → the card still opens. Delete it → the card shows "Item deleted or moved". Locate… restores it.
- [ ] Resize one item of every kind on a real trackpad.
- [ ] Turn off each feature in Settings, restart, and confirm its entry points are gone and the all-features inkboard still opens.
- [ ] Edit `tabs/*.md`? No, it is read-only. Edit a `.board.json` in a text editor → the canvas updates live.
- [ ] Quit mid-typing → no data loss on relaunch.
- [ ] Delete a tab → the file is in the Trash and restorable.
- [ ] Logs contain no errors for the session.
