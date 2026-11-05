# 05 · Agents and MCP

Inkboard does not ship a model. It drives the **Claude Code** and **Codex** CLIs already installed and logged in on the Mac, with the current inkboard's folder as their working directory. Agents get context in two ways:

1. **Files.** They read `tabs/*.md` mirrors, `videos/*/context.md`, frames, and the generated text and previews in `assets/text/` and `assets/previews/` directly. They never need to leave the inkboard folder: linked originals elsewhere on the Mac are represented by those generated files.
2. **MCP tools.** They change the canvas through Inkboard's local MCP server, so edits land in the live editor with undo.

**Feature flags** ([09 §4](09-testing.md)): this whole document applies only when `chat` is on. The MCP server (§5–7) runs only when `mcpCanvasTools` is also on. With `mcpCanvasTools` off, agents still chat and read files, the MCP config flags are omitted from the argv, and the system prompt drops its canvas lines.

## 1. Agent driver abstraction (`agents/mod.rs`)

```rust
pub trait AgentDriver: Send + Sync {
    fn id(&self) -> AgentId;                                    // Claude | Codex
    fn args(&self, run: &RunRequest) -> Vec<String>;            // argv only, no shell
    fn env(&self, run: &RunRequest) -> Vec<(String, String)>;   // extra child env (Codex MCP token)
    fn parse_line(&self, line: &str, workspace: &str) -> Vec<StreamEvent>;  // JSONL -> events
    fn login_args(&self) -> Vec<String>;                        // prints the login state
    fn logged_in(&self, success: bool, stdout: &str) -> Option<bool>;
    fn account(&self, stdout: &str, stderr: &str) -> Option<String>;  // shown in Settings → Agents
    fn sign_in_args(&self) -> Vec<String>;                      // the CLI's interactive login
}

pub enum StreamEvent {
    TextStart,                  // a new text block; set apart from earlier text by a blank line
    TextDelta(String),
    ToolUse { summary: String },
    Session(String),            // the session or thread id, as soon as the CLI reports it
    Final { text: String, session_id: Option<String> },
    Error { message: String },
}
```

The runner (`agents/run.rs`) is plain threads: one reads stdout, one keeps the stderr tail, and a watchdog enforces the timeout. `agent_check` (installed, version, logged in) lives in `core/agents.rs` and uses the driver's `login_args`.

### Run lifecycle

1. `agent_send` builds the prompt (§4), resolves the driver, and spawns the child with:
   - `cwd = workspace`
   - `PATH` from the user's login shell. A Tauri app launched from Finder has a minimal `PATH`, so `agents/discovery.rs` resolves the user's login-shell `PATH` once by running `/bin/zsh -lic 'echo $PATH'` on the first agent call and caches it. The probe has a 5 s deadline, and a background job left by the shell profile does not hold it up.
   - an allowlisted environment, not the app's: `HOME`, `USER`, `LOGNAME`, `SHELL`, `TMPDIR`, `LANG`, `TERM`, `TZ`, `LC_*`, `XDG_*`, the proxy and CA variables, the provider's own `ANTHROPIC_*`, `CLAUDE_*`, `OPENAI_*`, `CODEX_*`, and `AWS_PROFILE`/`AWS_REGION`/`GOOGLE_CLOUD_PROJECT` for cloud-hosted models (`PASSED_ENV` in `agents/run.rs`). Everything else stays out: `VITE_*` build keys such as the tldraw license, `INKBOARD_*`, and other tools' tokens. The driver adds back only what the agent needs. `agent_check` starts the CLI the same way.
   - a new process group, so Stop can kill the whole tree. When the CLI exits, whatever is left in its group is killed, so a background job cannot outlive the run or keep its output pipe open.
2. A reader task reads stdout line by line, parses events, and emits `chat-delta`. stderr is captured to the log, and its last 20 lines are shown in an error bubble.
3. On `Final`, the session id is stored in `.inkboard/sessions.json` and both messages are appended to `.inkboard/chat/<agent>.jsonl`.
   - **Lost session:** a resumed run that fails without the CLI ever confirming the session (no Claude `system/init`, no Codex `thread.started`) and not for a login reason means the CLI no longer knows it (deleted after 30 days, or made on another Mac). The same message is sent once more in a new session under the same run id, and the new session replaces the stored one only once the CLI reports it. A failure after the session was confirmed (overloaded API, rate limit, network) keeps the session and shows the error bubble.
4. **Stop** sends `SIGINT` to the process group, then `SIGKILL` after 3 s. A Stop clicked before `agent_send` returns the run id is kept and sent once the id arrives. A Stop that lands between a lost-session failure and its retry ends the run instead of starting the retry.
   - **Quit** stops every run the same way (no retry starts), sends `SIGKILL` after 300 ms, then waits up to about 2 s for each run to save its messages before the app exits.
5. **Timeout:** 15 minutes per run (configurable later). One run per workspace at a time: while a run is active the composer still takes typing, but Enter does not send and the send button is Stop.
6. Before each run the core makes sure `AGENTS.md` and `CLAUDE.md` exist in the inkboard (§8). The system prompt is written to `<app support>/run/system-<runId>.md` and removed when the run ends.

### Locating the binaries

- Look up `claude` and `codex` on the cached login `PATH`, then in `~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin`, and the npm global prefix.
- `check()` runs `claude --version` and `codex --version`.
- **Login state:** Claude runs `claude auth status --json` and reads `loggedIn`, plus `email` and `subscriptionType` for the account. Codex runs `codex login status` (exit 0 when logged in); its "Logged in using ChatGPT" line, which it prints to stderr, names the login method. A run that fails with an auth error also means "not logged in".
- **Login:** `agent_login` writes `run/login-<agent>.command` (mode 0700: `PATH` set to the agent's, then `claude auth login` or `codex login`, every word quoted) and opens it in Terminal. The CLI's own flow connects the account; nothing passes through Inkboard.
- Missing or unauthenticated CLIs produce the bubbles defined in [01 §15](01-ux-spec.md).

## 2. Claude Code driver (`agents/claude.rs`)

```
claude -p "<prompt>"
  --output-format stream-json --verbose --include-partial-messages
  --resume <session_id>                       # omitted on first message
  --mcp-config <app-data>/run/mcp-claude.json --strict-mcp-config
  --permission-mode bypassPermissions
  --tools "Read" "Glob" "Grep" "Edit" "Write" "ToolSearch" ["Bash"]   # the only built-in tools
  --settings '<edit guard hook>'              # see below
  --setting-sources ""                         # no settings files: neither the user's nor the inkboard's .claude/
  --allowedTools "Read" "Glob" "Grep" "Edit" "Write" "mcp__inkboard__*"
  [--allowedTools "Bash"]                     # only if Settings → allow agent shell
  [--disallowedTools "Bash"]                  # otherwise
  --append-system-prompt-file <app-data>/run/system-claude.md
```

**No settings files:** `--setting-sources ""` loads neither the user's settings nor the inkboard folder's `.claude/settings.json` or `settings.local.json`. An inkboard can come from a shared or synced folder, and a hook in its `.claude/` would otherwise run a shell command as the user on the first chat message (checked against Claude Code 2.1.318: with `project,local` a planted `UserPromptSubmit` hook ran, with `""` it did not, and the `--settings` hook below still ran).

**Edit guard:** `acceptEdits` refuses every edit under a folder whose name ends in a dot, such as the home folder `/Users/name./`, as a "suspicious Windows path pattern". No allow rule, `--add-dir` or allowing hook overrides that check, so runs use `bypassPermissions` instead. `--tools` limits the built-in tools to the ones `acceptEdits` allowed, and `--disallowedTools "Bash"` still applies. The `--settings` JSON adds a `PreToolUse` hook for `Edit|Write|MultiEdit|NotebookEdit` that runs the app binary as `inkboard --agent-edit-guard <workspace>`. The hook denies any change whose path, resolved by the file system (symlinks first, then `..`), is outside the workspace or inside its `.claude/` folder, whose settings could add hooks to later runs (`agents/edit_guard.rs`). The guard always exits 0, so the hook command ends in `|| exit 2`: if the binary cannot run, Claude blocks the change instead of going on. If the app cannot find its own binary, the run falls back to `acceptEdits`.

The child is spawned with its working directory set to the workspace and stdin set to null. With stdin open, the CLI waits 3 s for piped input first. Without `--model`, the CLI uses the user's default model.

**MCP config file:** written at app start with mode 0600 and rewritten when the port or token changes.

```json
{ "mcpServers": { "inkboard": {
    "type": "http",
    "url": "http://127.0.0.1:<port>/mcp",
    "headers": { "Authorization": "Bearer <token>" } } } }
```

**Stream parsing** reads `stream-json` lines with `type` equal to `system` (subtype `init`, which contains `session_id`, `mcp_servers`, and `tools`; other subtypes such as `status` and `thinking_tokens` are ignored), `assistant` (text and tool_use blocks), `stream_event` (partial text deltas when `--include-partial-messages` is on), `user` (tool results), and `result` (final, which contains `result`, `session_id`, `is_error`, and `permission_denials`). Unknown types, including `rate_limit_event`, are ignored. Tool uses become activity lines such as `read tabs/lecture-1.md` or `✓ add_diagram · mindmap · 6 shapes · 5 arrows`. Calls to Claude's `ToolSearch`, which it uses to load the deferred MCP tool schemas before the first MCP call, are not shown.

**Phase 0 check A1 (done, [A1](spikes/A1.md)):** the flags work on Claude Code 2.1.306, including `--append-system-prompt-file` and `--resume`. A real stream is recorded in [`spikes/fixtures/claude-stream.jsonl`](spikes/fixtures/claude-stream.jsonl); Phase 1 copies it to `src-tauri/tests/fixtures/` for the parser tests.

## 3. Codex driver (`agents/codex.rs`)

```
codex exec --json
  --cd <workspace> --skip-git-repo-check --ignore-user-config
  --sandbox workspace-write
  -c 'mcp_servers.inkboard.url="http://127.0.0.1:<port>/mcp"'
  -c 'mcp_servers.inkboard.bearer_token_env_var="INKBOARD_MCP_TOKEN"'
  -c 'mcp_servers.inkboard.default_tools_approval_mode="approve"'
  "<prompt>"
# follow-ups (spawned with the workspace as working directory):
codex exec resume <thread_id> --json --skip-git-repo-check --ignore-user-config
  -c 'sandbox_mode="workspace-write"'
  <every other -c setting from the first run again, including the shell-off one>
  "<prompt>"
```

- `default_tools_approval_mode="approve"` is required. Without it, `codex exec` rejects every MCP call with "MCP tool call requires approval, but approval policy is never".
- `exec resume` does not accept `--cd` or `--sandbox`, so the working directory comes from the spawn and the sandbox from `-c sandbox_mode`. `-c` settings apply only to the invocation they are given to, so each follow-up repeats every `-c` setting from the first run, including the conditional shell-off `sandbox_workspace_write.network_access=false`.
- `--ignore-user-config` keeps the user's own `~/.codex/config.toml` (other MCP servers, model settings) out of agent runs. The login from `CODEX_HOME` still applies, and so do the user's global Codex instructions (`AGENTS.md`), as A2 found.

- `INKBOARD_MCP_TOKEN` is set in the child's environment only.
- `--skip-git-repo-check` is needed because inkboard folders are not git repos.
- Shell access in Codex is governed by its sandbox: `workspace-write` allows commands but confines writes to the workspace. If "allow agent shell" is off, add `-c 'sandbox_workspace_write.network_access=false'` and the system prompt rule "do not run shell commands except to read files".
- **Stream parsing:** `--json` emits JSONL events: `thread.started` (`thread_id`), `turn.started`, `item.started` and `item.completed` (item types `agent_message` with `text`, and `mcp_tool_call` with `server`, `tool`, `arguments`, `result`, `error`, and `status`), and `turn.completed` (`usage`) or `turn.failed`. Map them to `StreamEvent`. A resumed run emits `thread.started` again with the same `thread_id`.

**Phase 0 check A2 (done, [A2](spikes/A2.md)):** on codex-cli 0.163.0, streamable-HTTP MCP with `bearer_token_env_var` works and `exec resume` continues the thread, so the stdio bridge fallback is not needed. A real stream is recorded in [`spikes/fixtures/codex-stream.jsonl`](spikes/fixtures/codex-stream.jsonl).

## 4. Prompt assembly (`agents/prompt.rs`)

**System prompt file** (both agents; Codex receives it as a preamble inside the prompt):

```
You are helping inside Inkboard, a canvas notebook. The current directory is the
inkboard "<name>": one folder, with one file per tab. Read AGENTS.md first. Tabs are
mirrored as Markdown in tabs/*.md. Imported videos are in videos/<id>/context.md with
frames in videos/<id>/frames/. Documents the user linked have extracted text in
assets/text/ and images have previews in assets/previews/; the mirror names them.
Items marked MISSING in a mirror point at a file that was deleted or moved: say so,
do not guess its content.
Never edit *.board.json or *.md mirrors directly: change the canvas only through the
inkboard MCP tools. Keep answers short; the user reads them in a small chat panel.
```

**Per-message header**, prepended to the user's text:

```
[context]
active_tab: Lecture 1 (tabs/lecture-1.md, id t_8c1d)
selection: geo:h1 ellipse "Hot bath"; sheet:abc (first 300 chars…)
videos: videos/dQw4w9WgXcQ (Entropy explained)
[/context]
<user text>
```

## 5. MCP server (`mcp/`)

**Transport:** rmcp streamable HTTP, mounted at `/mcp` on axum, bound to `127.0.0.1:0` (random port).

**Auth middleware** runs on every request and rejects with 401 or 403 when:

- `Authorization: Bearer <token>` does not match the constant-time comparison
- `Host` is not exactly `127.0.0.1:<port>`
- an `Origin` header is present (browsers send one; CLIs do not)

**Server info:** name `inkboard`, plus `instructions` set to the diagram guide (§7), which MCP clients show to the model.

**Lifecycle:** started at launch only when `chat` and `mcpCanvasTools` are on. Tools that belong to another feature are registered only when that feature is on: `import_video` and `get_video_context` need `youtubeImport`, and `search` needs `search`. An unregistered tool is simply absent from `tools/list`.

**Scope:** the server always acts on the **currently open inkboard**. Tab references are a tab id, a tab title, or a mirror path, resolved within that inkboard.

**Relay:** tools that touch the canvas emit `mcp-call` to the UI and await `mcp_reply` (30 s timeout, then an error "Inkboard UI did not respond"). A call for a tab other than the one on screen switches the user to that tab first, so its live editor records the edit as one undo step. Calls run one at a time. Switching or closing the inkboard ends every waiting call with "The open inkboard changed". Read-only tools (`list_tabs`, `read_tab`, `search`) and `create_tab` are answered by the core without the UI.

### 5.1 Tools

All inputs are validated (`serde` + `schemars` JSON Schema). Errors return MCP tool errors with a readable message.

| Tool | Input | Result |
|---|---|---|
| `list_tabs` | `{}` | `[{ id, title, mirror, items, missing, error? }]` |
| `read_tab` | `{ tab }` | The mirror Markdown plus a list of shape ids with labels, bounds, and for images and file cards `file: { source: generated\|linked, path, status: ok\|missing\|offline }` |
| `create_tab` | `{ title }` | `{ id, title }` (does not switch the user's view) |
| `add_sheet` | `{ tab, markdown, near?, font? }` | `{ ids }`. Markdown is converted to TipTap JSON (headings, bold, italic, `==highlight==`, lists, task lists, links). It overflows into chained sheets automatically |
| `append_to_sheet` | `{ tab, sheet, markdown }` | `{ ids }` |
| `add_text` | `{ tab, text, near?, color? }` | `{ id }` |
| `add_shape` | `{ tab, kind: ellipse\|rectangle\|diamond\|triangle, label?, near?, w?, h?, color?, fill?: none\|semi\|solid }` | `{ id }` |
| `add_arrow` | `{ tab, from, to, label?, color? }` (`from`/`to` = shape ids) | `{ id }` (bound arrow) |
| `add_drawing` | `{ tab, strokes: [{ points: [[x, y], …], closed?, smooth?, color?, size?, fill?: none\|semi\|solid }], near?, x?, y?, color?, size?: s\|m\|l\|xl }` (points in canvas units; `x`, `y` (both or neither, not with `near`) put point [0, 0] at that canvas position, else the drawing's top left goes where `near` places it; 1–300 strokes of 1–1000 points, 20 000 points in all, each coordinate within ±4000; `fill` needs `closed`; a stroke's `color`/`size` override the drawing's) | `{ ids, x, y, preview? \| previewError? }` (`x`, `y`: where point [0, 0] landed, for later calls that continue the drawing, so a drawing split over calls stays together while the person pans): one pen shape per stroke, like the pen tool's, as one undo step. Points are resampled 3 units apart (at most 4000 per stroke), as a Catmull-Rom curve through them unless `smooth: false`, so tldraw's freehand smoothing keeps the shape. The PNG preview is saved like `add_diagram`'s |
| `add_diagram` | see §6 | `{ ids: {nodeId: shapeId}, edges: [...], preview }` |
| `update_shape` | `{ tab, id, label?, color?, fill?, w?, h?, x?, y? }` | `{ id, w, h }`. Works on every item type. `w`/`h` follow the resize rules of [01 §7.1](01-ux-spec.md) (sheets keep Letter ratio, minimums are clamped), and the result reports the size actually applied |
| `delete_shape` | `{ tab, ids: [] }` | `{ deleted }` |
| `place_image` | `{ tab, path, near?, w? }` (`path` is a generated image inside the inkboard, e.g. a keyframe `videos/<id>/frames/00-12-40.jpg`) | `{ id }`. The image is referenced in place, not copied. A path outside the inkboard is rejected; a file that does not exist returns "File not found (deleted or moved)" |
| `import_video` | `{ url, writeNotes?: bool }` | `{ jobId }`, then use `get_video_context` |
| `get_video_context` | `{ video }` (id or title) | The `context.md` path and its first 20 KB. If the file is gone: "Video context deleted or moved" |
| `search` | `{ query }` | Up to 50 hits for every word of the query, across tabs, linked documents' text, and `videos/*/context.md`. Since Phase 6 it answers from the FTS5 index: `{ hits: [{ kind, path, tab, tabId, shape, title, text }] }`, the matched words in **bold** |

**Placement (`near`)** is a shape id, the keyword `"selection"` (right of the user's selection), `"viewport"` (center of the user's view), or `"empty"` (first free area right of existing content). The UI computes free space by scanning page bounds on a 40px grid. Agents never pass raw coordinates unless they explicitly set `x` and `y`.

**Missing files:** `list_tabs` adds a `missing` count per tab. Tools never fail because some other item on the tab is missing. A tab that cannot be read (corrupt file) is listed with an `error` message and does not fail the call.

**Every canvas mutation from one tool call:**

- is applied inside one `editor.run(…)` with one history mark, so a single ⌘Z reverts the call
- saves immediately
- shows a short flash highlight on the new shapes (600 ms)

## 6. `add_diagram`

**Input:**

```json
{
  "tab": "Lecture 1",
  "layout": "mindmap | flow | tree | timeline | cycle | grid",
  "direction": "right | down",
  "near": "selection",
  "nodes": [
    { "id": "s", "label": "Entropy", "shape": "ellipse", "color": "black", "fill": "semi" },
    { "id": "l2", "label": "Second law" }
  ],
  "edges": [ { "from": "s", "to": "l2", "label": "states" } ],
  "title": "optional caption text above the diagram"
}
```

**Limits:**

- 1–60 nodes and 0–120 edges.
- Labels are 1–60 characters, wrapped at about 18 characters per line.
- Unknown edge endpoints are rejected with a readable error.

**Layout** (`layout/diagramLayout.ts`, elkjs):

| Layout | ELK algorithm and options |
|---|---|
| flow | `layered`, direction from `direction` |
| tree | `mrtree` |
| mindmap | root at the center. Children are split left and right, each side laid out with `mrtree` |
| timeline | nodes on one horizontal axis, spaced evenly, with labels alternating above and below |
| cycle | nodes on a circle, with edges clockwise |
| grid | `box` packing, no edges |

- **Node size:** text measured with the canvas font, plus 24px padding. Minimum 120 × 44.
- **Spacing:** 40px between nodes, 60px between layers.
- **Result:** tldraw `geo` shapes with `richText` labels, plus `arrow` shapes bound to them with `editor.createBindings`. The whole diagram is offset to the `near` anchor and avoids overlap by shifting right until it is clear.
- **Preview:** `editor.toImage(ids, { format: 'png', scale: 1 })`, saved to `.inkboard/previews/<callId>.png`; the newest 20 previews per inkboard are kept and older ones are deleted after each write. The path is returned so the agent can look at its own diagram and fix it with `update_shape` or `delete_shape`.

## 7. Diagram guidance

The guidance appears in three places so agents draw well:

1. The MCP server `instructions`
2. The `add_diagram` tool description
3. The workspace `AGENTS.md`

The text:

```
Drawing on the Inkboard canvas
- Prefer add_diagram for anything with 3+ connected ideas; it lays shapes out for you.
- Pick the layout by request: "mind map" → mindmap; process/steps/how it works → flow;
  hierarchy/categories → tree; history/sequence over time → timeline; loops → cycle;
  unconnected cards → grid.
- Labels: 1–5 words, no sentences. Put detail in a sheet instead (add_sheet).
- Use color sparingly: black by default, one accent color (red/blue/green/orange) for
  the key node or path.
- Place near the user's selection unless they say otherwise.
- After drawing, open the returned preview image and fix overlaps or wrong arrows with
  update_shape / delete_shape.
- Write notes with add_sheet using Markdown: # / ## headings, - bullets, 1. lists,
  - [ ] tasks, **bold**, ==highlight==. Keep 13px body text; never set huge sizes.
```

## 8. Workspace `AGENTS.md` template (`resources/templates/AGENTS.md`)

This file is written when an inkboard is created (and before a chat run if it is missing). Users may edit it, and the app never overwrites a modified copy: it rewrites the file only when its sha256 still matches the one stored in `.inkboard/agents-md.sha256`.

```markdown
# Inkboard: {{name}}

This folder is one inkboard (a canvas notebook). Each tab is one file. Read this before working here.

## Layout
- tabs/*.md — Markdown mirror of each canvas tab (read these; they are regenerated on every save)
- tabs/*.board.json — canvas data; DO NOT edit by hand
- videos/<id>/context.md — transcript, chapters and keyframe list of an imported YouTube video
- videos/<id>/frames/*.jpg — keyframes named by timestamp (HH-MM-SS)
- assets/ — files Inkboard generated: pasted images, extracted text of linked documents
  (assets/text/), and previews of linked images (assets/previews/)
- links.json — where the user's own files live on this Mac; the originals are not in this folder
- An item marked MISSING in a mirror was deleted or moved; tell the user instead of guessing

## Changing the canvas
Use the `inkboard` MCP tools — never write files to change the board.
{{diagram_guidance}}

## Answering questions
- Cite timestamps from context.md as [mm:ss] when answering about a video.
- Quote the tab name when answering from notes.
- Keep chat answers short; long output belongs on a sheet (add_sheet).
```

`CLAUDE.md` contains the single line `@AGENTS.md`, so Claude Code loads it. Codex reads `AGENTS.md` natively.

## 9. Chat UI details (`chat/`)

- **Streaming:** text deltas are appended to the current bubble and rendered with lightweight Markdown (bold, italic, code, lists, links).
- **Citations** (F3 of [12](12-v1-hardening.md)): `AGENTS.md` teaches agents two forms, and `chat/markdown.ts` and `ChatMarkdown.tsx` turn them into buttons.
  - `[label](inkboard:tab/<tabId>)` and `[label](inkboard:tab/<tabId>#<shapeId>)` (`shape:` prefix optional). A click opens the tab and selects and centers the item, through the same `openTarget` as a ⌘⇧F hit. The tab must exist in the current inkboard, else the label shows as plain text; an unknown item just opens the tab. The `inkboard:` scheme is internal only: `safeLinkUrl` still lets only http, https and mailto out, and the webview never navigates.
  - `[mm:ss]` or `[h:mm:ss]` (not followed by `(`, not in code) is a button when the open tab is a `Video: …` notes tab or the reply itself links a YouTube video. A click opens `https://www.youtube.com/watch?v=<id>&t=<seconds>s` through `openExternal`; the id is the reply's own YouTube link, else the first YouTube link on the open tab (the notes' timeline links). With none, a toast says so. Everywhere else `[12:30]` stays text.
  - Both are real `<button>`s named "Open tab `<title>`" and "Play at 1:23".
- **Activity lines** come from tool events.
- **Context chips** read from editor state: the active tab and the selected shape count and type.
- **Suggestions:** two static prompts per context. Prompts that need drawing are hidden when `mcpCanvasTools` is off, and video prompts when `youtubeImport` is off. With a selection: "Explain this", "Make a diagram from this". With video context: "Summarize the video", "What did the video say about …". Otherwise: "Make a mind map of my notes", "Turn this tab into a study sheet".
- **History** loads the last 200 messages from JSONL when the inkboard opens.
- **New chat** (`agent_new_chat`) sets the conversation file aside and forgets the session ([03 §8](03-data-model.md)); the store then shows only the new-chat note.
- **Selection context:** each selected shape is sent with its id, type and text (a sheet's text from its document, others from tldraw's `getText`). The prompt clips each text to 300 characters and lists at most 20 items.
- **Drawing prompts** show when `mcpCanvasTools` is on (`MCP_SERVER_AVAILABLE` in `ChatPanel.tsx` marks that the server exists since Phase 4).
- **Errors** (CLI missing, not logged in, timeout, crash) end the run with an agent message whose text is the fix; the last 20 stderr lines sit under it in a closed "Details".
- **New inkboards** start with the Settings default agent; the picker changes the inkboard's `agent` in `workspace.json`.
- **Idle motion:** the empty state and the reopen robot stay still (no bob loop); only the typing dots move, and only while a reply streams.
- **E2E fake:** the browser E2E runs against the fake core, whose pretend agents live in `src/ipc/fake/fakeAgents.ts` (message keywords `FAKE_SLOW`, `FAKE_AUTH`). Integration test 3 runs the real runner against the shell fakes in `src-tauri/tests/bin/`, which replay the recorded JSONL fixtures.
