# 03 · Data model

All persistent data is plain files. Each inkboard the user creates is exactly one folder under the root (a *workspace* in code and in file names such as `workspace.json`). JSON files carry a `version` field. Migrations run on load, and the old file is first copied to `.inkboard/migrations/`.

## 1. Locations

| What | Path |
|---|---|
| App settings | `~/Library/Application Support/Inkboard/settings.json` |
| Updatable sidecars | `~/Library/Application Support/Inkboard/bin/` (`yt-dlp`, `deno`) |
| Whisper model | `~/Library/Application Support/Inkboard/models/ggml-base.en.bin` |
| Logs | `~/Library/Logs/Inkboard/inkboard.log` (rotating, 5 × 2 MB) |
| Search index | `~/Library/Caches/Inkboard/search.sqlite` (rebuildable) |
| Window state | Managed by `tauri-plugin-window-state` |
| Notes | `<root>/` (default `~/Notes/`) |

## 2. Root folder layout

```
~/Notes/                             # root folder: one subfolder per inkboard, nothing else
  Physics 101/                       # one inkboard = one folder (name = inkboard name)
    workspace.json                   # inkboard manifest: tab list, board settings
    links.json                       # references to user files elsewhere on the Mac (§10)
    AGENTS.md                        # how agents work with this inkboard (generated, editable)
    CLAUDE.md                        # one line: @AGENTS.md
    tabs/                            # flat list of tabs, one file each
      lecture-1.board.json           # tldraw document snapshot + metadata
      lecture-1.md                   # generated mirror (do not edit)
      video-entropy-explained.board.json
      video-entropy-explained.md
    assets/                          # files Inkboard generated (never user originals)
      pasted/img-2026-10-21-1f3a.png # image data pasted from the clipboard
      converted/l_7d21.jpg           # display copy of a linked HEIC image
      text/l_3f2a.txt                # extracted text of a linked PDF/DOCX, for agents
      previews/l_9c1e.jpg            # downscaled copy of a linked image, for agents
      pages/l_b81c.pdf               # a linked Word document's pages, drawn for the board
    videos/
      dQw4w9WgXcQ/
        meta.json
        transcript.vtt               # raw captions or whisper output
        transcript.md                # timestamped, cleaned
        frames/00-12-40.jpg …
        frames.json                  # frame list + optional agent descriptions
        context.md                   # single file agents read
    .inkboard/                       # app-private, safe to delete
      history/lecture-1/2026-10-21T10-00-00.board.json
      chat/claude.jsonl
      chat/codex.jsonl
      sessions.json                  # agent session ids
      previews/                      # diagram previews for agents
      migrations/
```

**Generated vs. linked.** Every file Inkboard creates is generated and lives inside the inkboard folder: tab files, mirrors, `assets/`, `videos/`, and `.inkboard/`. Files the user drops or pastes from elsewhere are **linked**: they stay where they are, and the inkboard records them in `links.json`. Deleting an inkboard's linked item never touches the original.

Inkboard names may contain any characters except `/` and `:` (an inkboard is a folder, and Finder shows `:` as `/`). Tab titles may also contain `:`, as in `Video: <title>`, since a tab's file is named by its slug. Slugs are lowercase ASCII with `-` and are unique within a workspace (`-2`, `-3` on collision). Renaming a tab never renames its file, so paths that agents reference stay valid.

## 3. `settings.json`

```json
{
  "version": 1,
  "rootFolder": "/Users/me/Notes",
  "openLastWorkspace": true,
  "lastWorkspace": "Physics 101",
  "recentWorkspaces": ["w_3f9a1c20", "w_81b2d4e7"],
  "defaultAgent": "claude",
  "allowAgentShell": false,
  "keymap": { "select": "v", "pen": "p", "eraser": "e", "text": "t", "shape": "s", "arrow": "a", "sheet": "l" },
  "features": { "search": false },
  "whisperModel": "base.en",
  "ytDlpAutoUpdate": true
}
```

- `lastWorkspace` belongs to the core, which sets it when an inkboard opens. `settings_set` keeps the core's value and ignores the one the UI sends.
- `recentWorkspaces` (File → Open Recent) is the core's too: inkboard ids, newest first, at most 8, no duplicates. Every successful `workspace_open` moves its id to the front. `settings_get` and the menu leave out ids no longer in the notes root; Clear Menu empties the list. `settings_set` keeps the core's value.
- `features` holds only overrides. The effective set is the build-time defaults in `config/features.json`, then these overrides, then the dependency rules ([09 §4](09-testing.md)). Keys: `chat`, `mcpCanvasTools`, `youtubeImport`, `whisperFallback`, `fileImport`, `search`, `export`. Changes apply on the next launch.
- Ink, highlight, and background colors are not stored as hex values anywhere. Documents store color names (`black`, `red`, …) and preset ids, and the design system maps them to values.

Validation:

- `rootFolder` must be an existing, writable directory.
- Keymap values are single letters a–z, and they must be unique.
- Unknown `features` keys are ignored and logged. Non-boolean values fall back to the default.
- Invalid values fall back to the defaults, and the problem is logged.

## 4. `workspace.json`

```json
{
  "version": 1,
  "id": "6f1c2e7a-…",
  "name": "Physics 101",
  "createdAt": "2026-10-21T09:00:00Z",
  "tabs": [
    { "id": "t_8c1d", "title": "Lecture 1", "file": "tabs/lecture-1.board.json" },
    { "id": "t_2b9e", "title": "Formulas", "file": "tabs/formulas.board.json" }
  ],
  "lastTabId": "t_8c1d",
  "board": { "background": "bg-1", "pattern": "dots" },
  "agent": "claude"
}
```

`background` is one of the preset ids `bg-1` … `bg-5`, whose colors come from the design system. `pattern` is one of `dots | grid | plain`. The order of `tabs` is the sidebar order. `tabs` is never empty.

## 5. Tab file `tabs/<slug>.board.json`

```json
{
  "version": 1,
  "tabId": "t_8c1d",
  "rev": 42,
  "savedAt": "2026-10-21T10:03:11.512Z",
  "tldraw": { "schema": { "…": "…" }, "store": { "shape:…": { "…": "…" } } }
}
```

- `tldraw` is `getSnapshot(editor.store).document`, which holds the store records and the schema. Load it with `loadSnapshot`. tldraw's own schema migrations handle upgrades of tldraw itself.
- **Image sources.** An image asset record's `src` is either:
  - `asset://assets/<path>` for a generated file inside the inkboard (for example `asset://assets/pasted/img-….png`), or a workspace-relative generated file such as a keyframe (`asset://videos/<id>/frames/00-12-40.jpg`), or
  - `asset://link/<linkId>` for a linked file ([§10](#10-linked-files-linksjson)), with `meta.linkId` set to the same id. tldraw rejects other protocols such as `inklink:`.

  The UI's `TLAssetStore` resolves both: a linked file resolves to `inklink://localhost/<linkId>` ([02 §7.5](02-architecture.md#75-linked-and-generated-files)). Images are never embedded as base64.

### Custom shape records

**Sheet** (`type: "sheet"`):

```ts
props: {
  w: number            // rendered width; height = w * 1056/816; min 240
  chainId: string      // sheets that flow into each other
  index: number        // 0 = first sheet in the chain
  font: 'sans' | 'serif' | 'hand'
  doc: TipTapJSON      // ProseMirror JSON document
  caption?: string     // e.g. "Imported from YouTube · context saved for chat"
}
```

**File card** (`type: "filecard"`):

```ts
props: {
  w: number, h: number // min 160 × 48
  kind: 'pdf' | 'docx' | 'other'
  name: string         // display name at the time it was added
  ref: { type: 'link', linkId: string }       // "l_3f2a", a file elsewhere on the Mac (§10)
     | { type: 'asset', path: string }        // a generated file inside the inkboard
  size: number         // bytes, last known
  textPath?: string    // "assets/text/l_3f2a.txt"
}
```

**Document** (`type: "document"`): a linked PDF or Word file shown as its pages ([07 §6](07-file-import.md#6-pages-on-the-board)).

```ts
props: {
  w: number, h: number // min 160 × 120; new items are 320 wide
  kind: 'pdf' | 'docx'
  name: string
  ref: { type: 'link', linkId: string }       // always linked
  size: number
  textPath?: string
  mode: 'paged' | 'scroll'
  page: number         // the page shown, from 1
}
```

**Missing state.** Whether a file is missing is not stored in the shape. It is derived at runtime from link resolution (§10) or the existence of the generated file, so a file that comes back recovers with no edit to the tab.

Built-in tldraw shapes used:

- `draw`: pen strokes.
- `geo`: `ellipse`, `rectangle`, `diamond`, `triangle`.
- `arrow`: with bindings.
- `text`: rich text.
- `image`: images, rendered by `InkImageShapeUtil` so it can show the missing-file placeholder.
- `group`: groups, including diagrams an agent groups.

Every shape type, built-in or custom, is resizable with the rules in [01 §7.1](01-ux-spec.md).

## 6. Mirror `tabs/<slug>.md`

The mirror is generated on every save and is read-only for humans and agents. Its format:

```markdown
<!-- inkboard mirror · generated · do not edit · tab t_8c1d · rev 42 -->
# Lecture 1

## Sheet 1 (sheet:abc) — chain c1, page 1
# Entropy — Lecture 1
**Second law:** entropy of an isolated system ==never decreases==.
- S = k ln Ω (Boltzmann)
- *Reversible* process ⇒ ΔS = 0
- [ ] Review Carnot cycle
- [x] Read chapter 4

## Shapes
- (geo:h1) ellipse "Hot bath" at (960,120) 140×76 black
- (geo:e1) rectangle "Engine" at (970,280) 120×60
- (arrow:a1) "Hot bath" → "Engine" red

## Text boxes
- (text:t1) "remember units!"

## Images and files
- (image:i1) generated assets/pasted/img-2026-10-21-1f3a.png 240×160
- (image:i2) linked ~/Pictures/carnot.png 320×200 (preview: assets/previews/l_9c1e.jpg)
- (document:d1) linked ~/Documents/lecture-slides.pdf (text: assets/text/l_3f2a.txt)
- (filecard:f2) MISSING (deleted or moved) essay-draft.docx · last seen ~/Downloads/essay-draft.docx
- (image:i3) MISSING (drive not connected) scan.png · last seen /Volumes/USB/scan.png

## Ink
- 3 freehand strokes (not transcribed)
```

Rich text to Markdown rules:

| Rich text | Markdown |
|---|---|
| Bold | `**x**` |
| Italic | `*x*` |
| Underline | `<u>x</u>` |
| Strikethrough | `~~x~~` |
| Highlight | `==x==` |
| Link | `[x](url)` |
| Heading | `#` / `##` |
| Lists | `-`, `1.`, `- [ ]` / `- [x]` |

Indentation is 2 spaces per nesting level. Colors and sizes are dropped.

Paths under the home folder are written with `~`. A missing item keeps its line, marked `MISSING` with the reason, so agents never cite a file that is gone.

## 7. Videos

Everything under `videos/<id>/` is generated by the import and stays inside the inkboard folder.

**`videos/<id>/meta.json`**

```json
{
  "version": 1,
  "id": "dQw4w9WgXcQ",
  "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  "title": "Entropy explained",
  "channel": "…",
  "durationSec": 1440,
  "chapters": [{ "start": 0, "title": "Intro" }],
  "transcriptSource": "captions | auto-captions | whisper",
  "language": "en",
  "frames": 48,
  "importedAt": "2026-10-21T10:00:00Z",
  "notesTabId": "t_9a0b"
}
```

**`videos/<id>/context.md`.** This is the one file agents read:

```markdown
# Entropy explained
Source: https://www.youtube.com/watch?v=… · 24:00 · channel …

## Chapters
- 00:00 Intro
- 02:15 Microstates

## Frames
- 00:12:40 frames/00-12-40.jpg — (description added by agent when notes are written)

## Transcript
[00:00:00] Today we're talking about entropy…
[00:00:07] …
```

## 8. Chat history `.inkboard/chat/<agent>.jsonl`

Each line is one message:

```json
{"id":"m_1","role":"user","text":"Make a mind map…","context":{"tabId":"t_8c1d","selection":["geo:h1"]},"at":"…"}
{"id":"m_2","role":"assistant","text":"Drew a mind map…","activity":["add_diagram · mindmap · 6 shapes · 5 arrows"],"runId":"r_…","at":"…"}
```

**New chat** renames the agent's file to `chat/<agent>-<yyyymmddhhmmss>.jsonl` (with `-1`, `-2`, … for a second one in the same second) and removes the agent's entry from `sessions.json`. The archived files are kept and never loaded.

`sessions.json` stores the session id for each agent (`{ "claude": "<session_id>", "codex": "<thread_id>" }`) so the conversation resumes across messages and launches.

## 9. Backups and recovery

- Backups go to `.inkboard/history/<slug>/`: on the first save after opening, every 10 minutes while editing, and before any external merge. The last 20 per tab are kept.
- A corrupt tab file (failed parse) is renamed `*.corrupt-<ts>.json`, and the UI offers to restore the newest backup.
- A missing linked or generated file never blocks loading a tab. Its items render as placeholders ([01 §12.2](01-ux-spec.md)).

## 10. Linked files `links.json`

One file per inkboard. It maps a `linkId` to a file the user brought in from elsewhere on the Mac. Shapes reference the `linkId`, so one file used by several items, on several tabs, is resolved once.

```json
{
  "version": 1,
  "links": {
    "l_3f2a": {
      "name": "lecture-slides.pdf",
      "kind": "pdf",
      "path": "/Users/me/Documents/lecture-slides.pdf",
      "relPath": null,
      "bookmark": "<base64 NSURL bookmark data>",
      "identity": { "volumeUuid": "6A1B…", "fileId": 31457280, "size": 482113, "mtime": "2026-10-20T18:02:11Z" },
      "derived": { "text": "assets/text/l_3f2a.txt" },
      "status": "ok",
      "addedAt": "2026-10-21T09:12:00Z",
      "resolvedAt": "2026-10-21T10:03:00Z"
    }
  }
}
```

| Field | Meaning |
|---|---|
| `kind` | `image`, `pdf`, `docx`, or `other`, from magic bytes |
| `path` | Absolute path at the last successful resolution |
| `relPath` | Set when the file is inside the inkboard folder, so the link survives moving the whole folder |
| `bookmark` | macOS bookmark data (`NSURL bookmarkDataWithOptions`, not security-scoped because the app is not sandboxed). Tracks the file across moves and renames on the same volume. Re-created whenever it resolves as stale, which happens after every move or rename. An atomic save by another app breaks it ([07 §2](07-file-import.md#2-links-that-survive-moves-and-renames)) |
| `identity` | Volume UUID, file id (inode), size, and modification time. Used as a fallback lookup and to detect content changes. An atomic save gives the file a new file id, so the id is updated whenever the file is found by path |
| `derived` | Generated files made from the original (`text`, `preview`, `converted`, and `pages` for a Word document drawn as PDF), all inside `assets/`. `pagesFailed: true` records that a Word document could not be drawn, so drawing is tried again only when the file changes |
| `status` | `ok`, `missing`, or `offline` (the volume is not mounted), as of `resolvedAt`. Used by the mirror; the UI always re-resolves |

Rules:

- Resolution order and recovery are defined in [07 §2](07-file-import.md).
- When a file is found at a new location, `path`, `bookmark`, and `identity` are updated.
- When `size` or `mtime` changed, the derived files are regenerated.
- Entries no item references any more are kept, together with their derived files, so a tab restored from the Trash, a restored backup, or an undo still finds its links. Only "Clean up unused files…" (Settings → Board) removes them ([07 §8](07-file-import.md#8-deleting)).
- Pasting a linked item into another inkboard goes through `link_add` in the target with the source link record carried on the clipboard: the same file (volume and file id) reuses the target's existing `linkId`, otherwise a new `linkId` is created, and derived files are generated inside the target ([07 §4](07-file-import.md)).
- `links.json` is ordinary workspace content and is treated as untrusted input like any other file in the inkboard folder: agents and folders added from Finder can edit it. Before serving an entry through `inklink://` or extracting from it, the core checks that the resolved path is absolute and is a regular file. An entry whose file is over 200 MB is not served through `inklink://` and gets no extraction ([07 §1](07-file-import.md)). A forged entry can still point at any file the user can read; that risk is accepted for this personal, single-user app because the local agents already have read access beyond the inkboard folder ([02 §8](02-architecture.md)).
