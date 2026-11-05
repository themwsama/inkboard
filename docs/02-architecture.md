# 02 · Architecture

## 1. Shape of the system

Inkboard is one macOS app process (Tauri 2). It has two halves, plus external programs it launches.

```
┌───────────────────────────── Inkboard.app ─────────────────────────────┐
│ UI (React 19 + TypeScript, in WKWebView)                               │
│   shell · tabs · canvas(tldraw) · sheet · richtext · chat · import ·   │
│   settings · files · ipc                                               │
│                 ▲ typed Tauri commands      │ Tauri events             │
│                 │                           ▼                          │
│ Core (Rust, tokio)                                                     │
│   settings · features · workspace store · mirror · watcher · history · │
│   assets · links · agents (Claude, Codex) · mcp server · video         │
│   pipeline · search · menu                                             │
└────────┬──────────────────┬─────────────────────┬──────────────────────┘
         │ read/atomic write│ spawn (args, no shell)│ spawn sidecars
         ▼                  ▼                      ▼
   ~/Notes/<inkboard>/    claude / codex CLIs     yt-dlp · ffmpeg · ffprobe ·
   (one folder per        cwd = inkboard folder    whisper-cli · deno
    inkboard)               │
         ▲                  │
         └── agents read ───┘  agents write canvas via MCP (127.0.0.1)

   linked files elsewhere on the Mac ── read only, resolved by `links` ──▶ core
```

An inkboard (a *workspace* in code) is one folder. Everything the app generates is written inside it. Files the user brings in from elsewhere are never copied: the core records a link to them and reads them in place ([07](07-file-import.md)).

## 2. Principles

1. **Files are the truth.** The UI never holds data the disk lacks for longer than one write. Indexes and caches are disposable.
2. **One writer per file.** The core owns all disk writes. Agents change boards through MCP, which goes through the UI's live editor. External edits to files are merged, never blindly overwritten.
3. **Immediate save.** Every store change triggers a write. Writes are serialized per file: if more changes arrive mid-write, only the newest state is written next.
4. **No shell strings.** Every external program is launched with an argument vector (`std::process::Command` / `tauri-plugin-shell` sidecar). User input never passes through a shell.
5. **Least privilege for agents.** Agents run with the inkboard folder as cwd. File edits are limited to that folder, and shell commands are off by default.
6. **Small modules.** Organize by feature, aim for at most ~400 lines per file, and use typed boundaries.
7. **Gate every optional feature.** Each optional feature checks its flag in the core (commands refuse with `feature_disabled`) and in the UI (entry points are not rendered). Data a feature wrote earlier always loads with the feature off ([09 §4](09-testing.md)).
8. **No visual literals.** UI code reads colors, sizes, radii, shadows, and motion from design tokens supplied by the design system ([01 §1](01-ux-spec.md)). Functional constants the spec requires (sheet metrics, default item sizes, the drop cascade, resize minimums) are not design tokens: they live in `src/app/constants.ts`, the one module the no-visual-literals lint rule exempts.
9. **Never touch the user's originals.** Linked files are opened read-only. The app writes only inside the root folder and its own data directories.

## 3. Technology choices

| Area | Choice | Notes |
|---|---|---|
| App shell | Tauri 2.12+ | Rust core with the system WKWebView. The app is about 15 MB plus sidecars |
| UI | React 19, TypeScript 5, Vite | tldraw requires React 18/19 |
| Canvas | `tldraw` 5.5.2 plus `@tldraw/assets` 5.5.2 (fonts, icons, and translations self-hosted, because the CSP blocks tldraw's CDN; [T1](spikes/T1.md)) | Non-commercial license key (see [11](11-risks-and-open-questions.md)) |
| Rich text | TipTap 3.x (`@tiptap/core`, `react`, `pm`, `starter-kit` (includes Underline and Link), `extension-text-style` (TextStyle, FontSize, Color), `extension-highlight`, `extension-list` (TaskList, TaskItem), `extension-text-align`) | The same engine tldraw uses for its text ([S3](spikes/S3.md)) |
| UI state | Zustand | Workspace, tabs, chat, settings, import jobs |
| Styling | Plain CSS with custom properties, CSS modules per component | No component kit. All visual values come from design-system tokens in `src/app/tokens.css` |
| Graph layout | `elkjs` (layered/mrtree/radial) | Used by `add_diagram` |
| Rust async | tokio | |
| File watching | `notify` + `notify-debouncer-full` | |
| JSON | `serde`, `serde_json` | |
| SQLite | `rusqlite` (feature `bundled`) with FTS5 | Search index only |
| Trash | `trash` crate | Tab and file deletion |
| File links | `objc2-foundation` (`NSURL` bookmark data), `libc` (`statfs`, `getattrlist`; `fsgetpath` declared by hand, the crate lacks it) | Linked-file references that survive moves and renames ([07 §2](07-file-import.md), [F1](spikes/F1.md)) |
| Feature flags | `config/features.json` compiled into both halves | Build-time defaults, overridden by `settings.json` ([09 §4](09-testing.md)) |
| MCP | `rmcp` 3.6 (official Rust SDK), streamable-HTTP server | Features `server`, `macros`, `transport-streamable-http-server` ([M1](spikes/M1.md)) |
| HTTP server | `axum` (rmcp transport mounts on it) | Bound to 127.0.0.1 only |
| PDF text | `pdf-extract` | For file cards |
| DOCX text | macOS `/usr/bin/textutil -convert txt` | Built into macOS |
| Thumbnails | macOS `/usr/bin/qlmanage -t` | PDF and DOCX previews (v1.1) |
| Media | `yt-dlp`, `ffmpeg`, `ffprobe`, `whisper-cli` (whisper.cpp), `deno` (yt-dlp's JS runtime) | Bundled as sidecars |
| Tauri plugins | `shell`, `dialog`, `fs`, `opener`, `window-state`, `single-instance`, `clipboard-manager` | |

## 4. Repository layout

```
inkboard/
├─ README.md
├─ docs/                          # this plan
├─ package.json, pnpm-lock.yaml, tsconfig.json, vite.config.ts
├─ config/features.json           # build-time feature flag defaults (read by Vite and build.rs)
├─ index.html
├─ src/                           # UI
│  ├─ main.tsx                    # React root, providers
│  ├─ app/
│  │  ├─ App.tsx                  # grid layout: sidebar | canvas | chat
│  │  ├─ tokens.css               # copy of design-system/tokens.css (never edited by hand)
│  │  ├─ constants.ts             # functional constants from the spec (sheet metrics, item sizes, cascade, resize minimums)
│  │  ├─ layout.css               # region grid and transitions, using tokens only
│  │  └─ shortcuts.ts             # global key routing (non-tool keys)
│  ├─ shell/                      # sidebar, workspace switcher, titlebar, settings modal
│  │  ├─ Sidebar.tsx · WorkspaceSwitcher.tsx · TabList.tsx · TabContextMenu.tsx
│  │  └─ settings/ SettingsModal.tsx · GeneralPane.tsx · BoardPane.tsx · KeyboardPane.tsx
│  ├─ canvas/
│  │  ├─ CanvasHost.tsx           # mounts <Tldraw> with the active tab store
│  │  ├─ storeCache.ts            # LRU of loaded tab stores (fast switching)
│  │  ├─ persistence.ts           # store listener -> ipc.boardSave (immediate, coalesced)
│  │  ├─ externalMerge.ts         # apply on-disk changes into a live store
│  │  ├─ Toolbar.tsx · ShapePicker.tsx · ZoomControl.tsx · RobotButton.tsx
│  │  ├─ ContextMenu.tsx          # item and canvas right-click menus
│  │  ├─ keymap.ts                # remappable tool keys -> tldraw overrides
│  │  ├─ background.tsx           # Background/Grid components (color + dots/grid/plain)
│  │  ├─ dropFiles.ts             # drag/drop + paste of files
│  │  ├─ assetStore.ts            # tldraw TLAssetStore: resolves asset:// sources; asset://link/<id> -> inklink://localhost/<id>
│  │  ├─ resizePolicy.ts          # per-type resize rules (01 §7.1), shared by shape utils and MCP
│  │  └─ uiOverrides.ts           # hide default tldraw UI, map actions
│  ├─ shapes/
│  │  ├─ sheet/ SheetShapeUtil.tsx · SheetEditor.tsx · overflow.ts · chain.ts · sheet.css
│  │  ├─ filecard/ FileCardShapeUtil.tsx
│  │  ├─ document/ DocumentShapeUtil.tsx · DocumentView.tsx · DocBar.tsx · pdfDocuments.ts   # PDF and Word pages (07 §6)
│  │  ├─ image/ InkImageShapeUtil.tsx   # tldraw image shape plus the missing-file state
│  │  ├─ missing/ MissingFilePlaceholder.tsx · linkStatusStore.ts
│  │  └─ index.ts                 # customShapeUtils
│  ├─ richtext/
│  │  ├─ extensions.ts            # TipTap extension set shared by sheet + text shapes
│  │  ├─ docsInputRules.ts        # "- ", "1. ", "[] ", "# ", "->", "--"
│  │  ├─ docsKeymap.ts            # Tab/Shift-Tab/Backspace/⌘⇧7/8/H …
│  │  ├─ FontSize.ts              # px font-size mark
│  │  └─ FormatBar.tsx            # floating bubble bar
│  ├─ chat/ ChatPanel.tsx · Bubble.tsx · Composer.tsx · AgentPicker.tsx · chatStore.ts
│  ├─ importVideo/ ImportDialog.tsx · importStore.ts
│  ├─ mcpBridge/ handlers.ts      # executes MCP tool calls against the live editor
│  ├─ layout/ diagramLayout.ts    # elkjs wrapper used by add_diagram
│  ├─ ipc/ commands.ts · events.ts · types.ts   # the ONLY place that calls invoke()/listen()
│  ├─ features/ useFeature.ts     # reads the effective FeatureSet from settings_get
│  └─ state/ workspaceStore.ts · settingsStore.ts
├─ src-tauri/
│  ├─ Cargo.toml · build.rs · tauri.conf.json · Info.plist · Entitlements.plist (none needed)
│  ├─ capabilities/default.json   # Tauri permission set
│  ├─ binaries/                   # sidecars, named <name>-aarch64-apple-darwin
│  ├─ resources/ fonts/ templates/ (AGENTS.md, CLAUDE.md, welcome tab)
│  └─ src/
│     ├─ main.rs · lib.rs         # builder, plugins, state, commands registration
│     ├─ error.rs                 # AppError (thiserror) -> serializable to UI
│     ├─ settings.rs
│     ├─ features.rs              # FeatureSet: defaults + overrides + dependency rules, require()
│     ├─ paths.rs                 # root resolution, safe join (no traversal)
│     ├─ workspace/ mod.rs · manifest.rs · tabs.rs · atomic.rs · templates.rs
│     ├─ board/ save.rs · load.rs · history.rs (backups)
│     ├─ mirror/ mod.rs · richtext_md.rs · shapes_md.rs
│     ├─ watcher.rs
│     ├─ assets.rs                # generated files: pasted images, conversions, extracted text
│     ├─ links/ mod.rs · bookmark.rs · resolve.rs · protocol.rs   # linked files, inklink:// scheme
│     ├─ agents/ mod.rs (AgentDriver) · claude.rs · codex.rs · stream.rs · prompt.rs · sessions.rs
│     ├─ mcp/ server.rs · auth.rs · tools.rs · relay.rs (to UI and back)
│     ├─ video/ job.rs · ytdlp.rs · captions.rs · whisper.rs · frames.rs · context.rs · notes.rs
│     ├─ search.rs
│     ├─ sidecars.rs              # resolve + self-update copies in Application Support
│     └─ menu.rs
├─ src-tauri/tests/               # Rust integration tests
├─ e2e/                           # Playwright tests (UI with mocked core), incl. flags/ per feature state
├─ perf/                          # memory and speed scenarios for the fast and soak tiers (09 §5)
└─ scripts/ fetch-sidecars.sh · build-app.sh · install-local.sh
```

## 5. Process and thread model

- **Main thread** (Tauri): window, menu, and IPC dispatch.
- **tokio runtime** with these components:
  - **Board writer**: one task per open tab file. An mpsc channel coalesces to the latest snapshot.
  - **Watcher task**: receives `notify` events, debounces them by 150 ms, filters out its own writes, and emits `board-changed`.
  - **MCP server task**: an axum listener on `127.0.0.1:<random>`.
  - **Agent runs**: each run is a child process plus a reader task that parses JSONL and emits `chat-delta` events. At most one run per workspace at a time.
  - **Video jobs**: one job runs at a time, and others queue. Each step is a child process.
- **The UI** is single-threaded React. tldraw stores live in memory, with up to 5 recently used tabs cached.

## 6. IPC contract (Tauri commands)

All commands return `Result<T, AppError>`, where `AppError = { code: string, message: string, detail?: string }`. TypeScript types in `src/ipc/types.ts` mirror the Rust structs. Generate them with `specta` + `tauri-specta` so the two sides cannot drift.

| Command | Input | Output |
|---|---|---|
| `settings_get` / `settings_set` | – / `Settings` | `Settings` (includes the read-only `effectiveFeatures`) |
| `workspace_list` | – | `WorkspaceSummary[]` |
| `workspace_create` | `{ name }` | `WorkspaceSummary` |
| `workspace_open` | `{ id }` | `WorkspaceManifest` (also starts the watcher, MCP scope, and search sync) |
| `workspace_update` | `{ id, patch }` (rename, board background, tab order) | `WorkspaceManifest`; a rename is refused with `conflict` while an agent reply or video import of that inkboard is running |
| `tab_create` | `{ workspaceId, title? }` | `TabMeta` |
| `tab_rename` | `{ workspaceId, tabId, title }` | `TabMeta` |
| `tab_duplicate` | `{ workspaceId, tabId }` | `TabMeta` |
| `tab_delete` | `{ workspaceId, tabId }` (to Trash) | `()` |
| `board_load` | `{ workspaceId, tabId }` | `BoardFile` |
| `board_save` | `{ workspaceId, tabId, snapshot, rev }` | `{ rev, savedAt }` |
| `link_add` | `{ workspaceId, sourcePath, replaces? }` (`replaces`: the kind a Locate… pick must match, [07 §3](07-file-import.md)) or `{ workspaceId, record: { name, kind, path, bookmark, identity } }` (a pasted link record, [07 §4](07-file-import.md)) | `LinkRef` (linkId, kind, name, size, width?, height?, textPath?, status). For an unresolved pasted record, `size` is the record's `identity.size` (last known size). The file is not copied |
| `link_resolve` | `{ workspaceId, linkIds?, assetPaths? }` | `FileStatus[]` (`ok \| missing \| offline`, current location; generated files by `assetPath`) |
| `link_relocate` | `{ workspaceId, linkId, newPath }` | `FileStatus` (rejects a file of a different kind) |
| `assets_cleanup_scan` | `{ workspaceId }` | `{ unusedLinks, files, bytes }`: link entries no item uses, and the unused generated files under `assets/` with their total size (needs `fileImport`; [07 §8](07-file-import.md)) |
| `assets_cleanup_apply` | `{ workspaceId, expected }` | `{ unusedLinks, files, bytes }` removed: moves the files to the Trash and drops the entries, only if a new scan equals `expected`, else `conflict` (needs `fileImport`) |
| `link_records` | `{ workspaceId, linkIds }` | `ClipRecord[]` (the records a copy carries to another inkboard, [07 §4](07-file-import.md)) |
| `asset_save` | Raw body: the bytes; headers `x-workspace`, `x-name` (URI-encoded) | `AssetRef` (a generated file inside the inkboard, e.g. pasted image data) |
| `asset_copy` | `{ workspaceId, fromWorkspaceId, path }` | `AssetRef` (a generated file pasted from another inkboard is copied into this one) |
| `asset_path` | `{ workspaceId, path }` | Absolute path of a generated file. The asset protocol scope is opened for that one file, since the root folder can be anywhere |
| `clipboard_files` | none | Paths of the files on the macOS pasteboard (a Finder copy), so ⌘V links them instead of pasting their names |
| `asset_open` | `{ workspaceId, target: { linkId } \| { assetPath } }` | `opened \| revealed` (opens in the default app, or shows in Finder a file Inkboard does not open, [07 §1](07-file-import.md)) |
| `agent_send` | `{ workspaceId, agent, text, context }` | `{ runId }` (stream follows by events) |
| `agent_stop` | `{ runId }` | `()` |
| `agent_history` | `{ workspaceId, agent }` | `ChatMessage[]` |
| `agent_new_chat` | `{ workspaceId, agent }` | `()`; `conflict` while a reply runs in the inkboard |
| `agent_check` | `{ agent }` | `{ installed, version, loggedIn?, account? }` |
| `agent_login` | `{ agent }` | — (opens Terminal on the CLI's own login) |
| `video_import` | `{ workspaceId, request: { url, writeNotes, keepContext, agent? } }` | `{ jobId, videoId }` |
| `video_retry` | `{ jobId }` | `{ jobId, videoId }` (runs a failed or cancelled job again; finished steps are skipped) |
| `video_cancel` | `{ jobId }` | `()` |
| `search` | `{ workspaceId?, query }` (the open inkboard when absent) | `SearchHit[]`: `{ kind: shape \| document \| tab \| video, path, tabId, shapeId, title, snippet }`, the matched words in the snippet between U+E000 and U+E001. The index (`search/`) syncs from file signatures when an inkboard opens and before each query |
| `mcp_reply` | `{ callId, result }` | `()` (the UI answers a relayed MCP call) |
| `reveal_in_finder` | `{ path }` | `()` |

**Events (core → UI):**

| Event | Payload |
|---|---|
| `board-changed` | `{ workspaceId, tabId, rev }` |
| `workspace-changed` | `{ workspaceId }` (tab added or removed externally) |
| `link-status-changed` | `{ workspaceId, linkId \| assetPath, status }` (a file went missing or came back) |
| `chat-delta` | `{ runId, kind: text \| tool \| done \| error, … }` |
| `video-progress` | `{ jobId, workspaceId, videoId, step: meta \| transcript \| frames \| notes \| null, status: queued \| active \| done \| failed \| cancelled, detail, notesTabId? }` (a null step is the whole job; its final `done` carries the toast text) |
| `mcp-call` | `{ callId, tool, args }` |
| `menu-action` | `{ id }` |

## 7. Key flows

### 7.1 Save (immediate)

1. A tldraw `store.listen` callback (`source: 'user'` or `'remote'`, `scope: 'document'`) fires.
2. `persistence.ts` marks the tab dirty. If no write is in flight, it sends `board_save` with `editor.store.getStoreSnapshot('document')` and `rev + 1`. If a write is in flight, it sets `pending = true`. When the in-flight write resolves and `pending` is set, it sends the latest snapshot.
3. The core writes `tabs/<slug>.board.json.tmp`, runs fsync, and renames it over the target (`atomic.rs`). It records `(path, sha256)` in the self-write filter. It then regenerates the Markdown mirror, updates the search index, and every 10 minutes per tab copies a backup to `.inkboard/history/`.
4. The UI save indicator shows `Saving…` until the promise resolves, then `Saved`.

### 7.2 External change (agent edited the file, iCloud sync, a text editor)

1. The watcher sees a change. If its sha256 equals one of the core's recent self-writes for that file, it is ignored. The UI merges any other change, whatever its `rev`.
2. Otherwise the core emits `board-changed`. The UI calls `board_load` and `externalMerge.ts` applies the diff by record id inside `store.mergeRemoteChanges()`:
   - Records added or changed on disk are put into the store.
   - Records deleted on disk are removed, unless that record has an unsaved local change.
3. A toast reads "Updated from disk".

### 7.3 Agent edits the canvas through MCP

1. The agent calls `add_diagram`. The rmcp server validates the arguments and creates a `callId`.
2. The core emits `mcp-call` to the UI and awaits `mcp_reply`, with a 30 s timeout.
3. `mcpBridge/handlers.ts` resolves the tab:
   - If the tab is open, it applies the change to the live editor in one history mark, so ⌘Z undoes the whole diagram.
   - If the tab is not open, it loads the store headless, applies the change, and saves.
4. It replies with the created ids and a preview PNG path (`editor.toImage` for those shapes, saved to `.inkboard/previews/`). The core returns that to the agent.

### 7.4 Tab switch

1. Persist the current tab, which is a no-op when it is already saved.
2. Get the target store from `storeCache`, or `board_load` it if missing.
3. Mount `<Tldraw store={…}>` with a key per tab, behind a CSS fade/slide.
4. Restore the camera from the tab's `instance_page_state`.

### 7.5 Linked and generated files

1. On `workspace_open`, on `board_load`, and whenever the window regains focus, the UI calls `link_resolve` for the links its loaded tabs use. The core re-resolves each link ([07 §2](07-file-import.md)) and updates `links.json` when a file moved.
2. The watcher covers generated files inside the inkboard folder. A deleted generated file emits `link-status-changed` right away.
3. Image and file-card shapes read their status from `linkStatusStore`. A `missing` or `offline` status renders the missing-file placeholder ([01 §12.2](01-ux-spec.md)). The mirror is regenerated so agents see it too.
4. Image bytes reach the webview through `assetStore.ts`: generated files through the asset protocol (`asset://assets/…`), linked files through the core's `inklink://localhost/<linkId>` scheme, which serves only files registered in the open inkboard's `links.json`. A linked image's asset record stores `src: "asset://link/<linkId>"`, because tldraw accepts only `http:`, `https:`, `data:`, and `asset:` sources; `assetStore.ts` maps it to the `inklink://` URL ([S4](spikes/S4.md), [F2](spikes/F2.md)).

## 8. Security model

| Surface | Control |
|---|---|
| MCP server | Started only when the `chat` and `mcpCanvasTools` features are on. Binds `127.0.0.1` only on a random port. A per-launch 256-bit bearer token is required. The `Host` header must be `127.0.0.1:<port>` and the `Origin` header must be absent (DNS-rebinding defense). The server is scoped to the open workspace. All paths are resolved through `paths::safe_join`, which rejects `..`, absolute paths, and symlinks that leave the workspace |
| Agent processes | cwd = workspace. **Claude:** `--permission-mode bypassPermissions` limited by `--tools`, plus an edit guard hook that denies file changes outside the workspace ([05 §2](05-agents-and-mcp.md)), with an explicit `--allowedTools` list and no Bash unless enabled in Settings. **Codex:** `--sandbox workspace-write`, which already confines writes. The environment is passed through, so existing logins work. No secrets are stored by Inkboard |
| URLs | Only YouTube URLs are accepted, matched by a strict regex on `youtube.com/watch?v=`, `youtu.be/`, and `youtube.com/shorts/` with an 11-character id. The canonical URL is rebuilt from the id before it is passed to yt-dlp |
| File links | Dropped files are linked, not copied. Originals are opened read-only and never modified, moved, or deleted. Extracted text and previews are written inside the inkboard folder. `links.json` holds paths and bookmarks for one user on one Mac and is never sent anywhere. It is ordinary workspace content, not a trust boundary: agents and folders added from Finder can edit it, so the core treats it as untrusted input like any other file in the inkboard folder. Before serving or extracting an entry, the core checks that its resolved path is absolute and is a regular file. An entry whose file is over 200 MB is not served through `inklink://` and gets no extraction ([07 §1](07-file-import.md)) |
| `inklink://` scheme | Serves only a `linkId` that has an entry in the open inkboard's `links.json`, after resolution and the entry checks above. The URL never carries a path. Because `links.json` is editable, a forged entry can point the scheme at any file the user can read. This is an accepted risk for a personal, single-user app: the local agents already have read access beyond the inkboard folder, so a forged entry grants nothing new |
| Webview | Strict CSP: `default-src 'self'; img-src 'self' asset: http://asset.localhost inklink: blob: data: https://i.ytimg.com; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self' ipc: http://ipc.localhost` (`'self'` lets tldraw fetch its self-hosted translations, [T1](spikes/T1.md)). No remote scripts. External links open in the default browser |
| Tauri capabilities | Only the needed plugin permissions. `fs` is scoped to the root folder and the app data directory. Linked files outside the root are read by the core only, never through a widened `fs` scope |
