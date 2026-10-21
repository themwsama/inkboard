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
│   settings · workspace store · mirror · watcher · history · assets ·   │
│   agents (Claude, Codex) · mcp server · video pipeline · search · menu │
└────────┬──────────────────┬─────────────────────┬──────────────────────┘
         │ read/atomic write│ spawn (args, no shell)│ spawn sidecars
         ▼                  ▼                      ▼
   ~/Notes/<workspace>/   claude / codex CLIs     yt-dlp · ffmpeg · ffprobe ·
   (plain files)          cwd = workspace          whisper-cli · deno
         ▲                  │
         └── agents read ───┘  agents write canvas via MCP (127.0.0.1)
```

## 2. Principles

1. **Files are the truth.** The UI never holds data the disk lacks for longer than one write. Indexes and caches are disposable.
2. **One writer per file.** The core owns all disk writes. Agents change boards through MCP, which goes through the UI's live editor. External edits to files are merged, never blindly overwritten.
3. **Immediate save.** Every store change triggers a write. Writes are serialized per file: if more changes arrive mid-write, only the newest state is written next.
4. **No shell strings.** Every external program is launched with an argument vector (`std::process::Command` / `tauri-plugin-shell` sidecar). User input never passes through a shell.
5. **Least privilege for agents.** Agents run with the workspace folder as cwd. File edits are limited to that folder, and shell commands are off by default.
6. **Small modules.** Organize by feature, aim for at most ~400 lines per file, and use typed boundaries.

## 3. Technology choices

| Area | Choice | Notes |
|---|---|---|
| App shell | Tauri 2.12+ | Rust core with the system WKWebView. The app is about 15 MB plus sidecars |
| UI | React 19, TypeScript 5, Vite | tldraw requires React 18/19 |
| Canvas | `tldraw` 5.x (pin the exact version in Phase 0) | Non-commercial license key (see [11](11-risks-and-open-questions.md)) |
| Rich text | TipTap 3.x (`@tiptap/core`, `starter-kit`, `extension-highlight`, `extension-text-style`, `extension-color`, `extension-task-list`, `extension-task-item`, `extension-link`, `extension-text-align`, `extension-underline`) | The same engine tldraw uses for its text |
| UI state | Zustand | Workspace, tabs, chat, settings, import jobs |
| Styling | Plain CSS with custom properties, CSS modules per component | No component kit |
| Graph layout | `elkjs` (layered/mrtree/radial) | Used by `add_diagram` |
| Rust async | tokio | |
| File watching | `notify` + `notify-debouncer-full` | |
| JSON | `serde`, `serde_json` | |
| SQLite | `rusqlite` (feature `bundled`) with FTS5 | Search index only |
| Trash | `trash` crate | Tab and file deletion |
| MCP | `rmcp` 3.x (official Rust SDK), streamable-HTTP server | |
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
├─ index.html
├─ src/                           # UI
│  ├─ main.tsx                    # React root, providers
│  ├─ app/
│  │  ├─ App.tsx                  # grid layout: sidebar | canvas | chat
│  │  ├─ layout.css               # tokens, grid transitions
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
│  │  └─ uiOverrides.ts           # hide default tldraw UI, map actions
│  ├─ shapes/
│  │  ├─ sheet/ SheetShapeUtil.tsx · SheetEditor.tsx · overflow.ts · chain.ts · sheet.css
│  │  ├─ filecard/ FileCardShapeUtil.tsx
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
│     ├─ paths.rs                 # root resolution, safe join (no traversal)
│     ├─ workspace/ mod.rs · manifest.rs · tabs.rs · atomic.rs · templates.rs
│     ├─ board/ save.rs · load.rs · history.rs (backups)
│     ├─ mirror/ mod.rs · richtext_md.rs · shapes_md.rs
│     ├─ watcher.rs
│     ├─ assets.rs                # import images/pdf/docx, extract text
│     ├─ agents/ mod.rs (AgentDriver) · claude.rs · codex.rs · stream.rs · prompt.rs · sessions.rs
│     ├─ mcp/ server.rs · auth.rs · tools.rs · relay.rs (to UI and back)
│     ├─ video/ job.rs · ytdlp.rs · captions.rs · whisper.rs · frames.rs · context.rs · notes.rs
│     ├─ search.rs
│     ├─ sidecars.rs              # resolve + self-update copies in Application Support
│     └─ menu.rs
├─ src-tauri/tests/               # Rust integration tests
├─ e2e/                           # Playwright tests (UI with mocked core)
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
| `settings_get` / `settings_set` | – / `Settings` | `Settings` |
| `workspace_list` | – | `WorkspaceSummary[]` |
| `workspace_create` | `{ name }` | `WorkspaceSummary` |
| `workspace_open` | `{ id }` | `WorkspaceManifest` (also starts the watcher, MCP scope, and search sync) |
| `workspace_update` | `{ id, patch }` (rename, board background, tab order) | `WorkspaceManifest` |
| `tab_create` | `{ workspaceId, title? }` | `TabMeta` |
| `tab_rename` | `{ workspaceId, tabId, title }` | `TabMeta` |
| `tab_duplicate` | `{ workspaceId, tabId }` | `TabMeta` |
| `tab_delete` | `{ workspaceId, tabId }` (to Trash) | `()` |
| `board_load` | `{ workspaceId, tabId }` | `BoardFile` |
| `board_save` | `{ workspaceId, tabId, snapshot, rev }` | `{ rev, savedAt }` |
| `asset_import` | `{ workspaceId, sourcePath \| bytes, name }` | `AssetRef` (path, kind, size, text?) |
| `asset_open` | `{ workspaceId, assetPath }` | `()` (opens in the default app) |
| `agent_send` | `{ workspaceId, agent, text, context }` | `{ runId }` (stream follows by events) |
| `agent_stop` | `{ runId }` | `()` |
| `agent_history` | `{ workspaceId, agent }` | `ChatMessage[]` |
| `agent_check` | `{ agent }` | `{ installed, version, loggedIn? }` |
| `video_import` | `{ workspaceId, url, writeNotes, keepContext, agent }` | `{ jobId }` |
| `video_cancel` | `{ jobId }` | `()` |
| `search` | `{ workspaceId?, query }` | `SearchHit[]` |
| `mcp_reply` | `{ callId, result }` | `()` (the UI answers a relayed MCP call) |
| `reveal_in_finder` | `{ path }` | `()` |

**Events (core → UI):**

| Event | Payload |
|---|---|
| `board-changed` | `{ workspaceId, tabId, rev }` |
| `workspace-changed` | `{ workspaceId }` (tab added or removed externally) |
| `chat-delta` | `{ runId, kind: text \| tool \| done \| error, … }` |
| `video-progress` | `{ jobId, step, status, detail }` |
| `mcp-call` | `{ callId, tool, args }` |
| `menu-action` | `{ id }` |

## 7. Key flows

### 7.1 Save (immediate)

1. A tldraw `store.listen` callback (`source: 'user'` or `'remote'`, `scope: 'document'`) fires.
2. `persistence.ts` marks the tab dirty. If no write is in flight, it sends `board_save` with `editor.store.getStoreSnapshot('document')` and `rev + 1`. If a write is in flight, it sets `pending = true`. When the in-flight write resolves and `pending` is set, it sends the latest snapshot.
3. The core writes `tabs/<slug>.board.json.tmp`, runs fsync, and renames it over the target (`atomic.rs`). It records `(path, sha256)` in the self-write filter. It then regenerates the Markdown mirror, updates the search index, and every 10 minutes per tab copies a backup to `.inkboard/history/`.
4. The UI save indicator shows `Saving…` until the promise resolves, then `Saved`.

### 7.2 External change (agent edited the file, iCloud sync, a text editor)

1. The watcher sees a change. If its sha256 equals the last self-write, it is ignored.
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

## 8. Security model

| Surface | Control |
|---|---|
| MCP server | Binds `127.0.0.1` only on a random port. A per-launch 256-bit bearer token is required. The `Host` header must be `127.0.0.1:<port>` and the `Origin` header must be absent (DNS-rebinding defense). The server is scoped to the open workspace. All paths are resolved through `paths::safe_join`, which rejects `..`, absolute paths, and symlinks that leave the workspace |
| Agent processes | cwd = workspace. **Claude:** `--permission-mode acceptEdits` with an explicit `--allowedTools` list and no Bash unless enabled in Settings. **Codex:** `--sandbox workspace-write`, which already confines writes. The environment is passed through, so existing logins work. No secrets are stored by Inkboard |
| URLs | Only YouTube URLs are accepted, matched by a strict regex on `youtube.com/watch?v=`, `youtu.be/`, and `youtube.com/shorts/` with an 11-character id. The canonical URL is rebuilt from the id before it is passed to yt-dlp |
| File import | The file is copied into `assets/` with a sanitized name. The original is never modified. Text extraction runs on the copy |
| Webview | Strict CSP: `default-src 'self'; img-src 'self' asset: blob: data: https://i.ytimg.com; connect-src ipc: http://ipc.localhost`. No remote scripts. External links open in the default browser |
| Tauri capabilities | Only the needed plugin permissions. `fs` is scoped to the root folder and the app data directory |
