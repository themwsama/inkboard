# 03 · Data model

All persistent data is plain files. JSON files carry a `version` field. Migrations run on load, and the old file is first copied to `.inkboard/migrations/`.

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
~/Notes/
  Physics 101/                       # workspace folder (name = workspace name)
    workspace.json
    AGENTS.md                        # how agents work with this workspace (generated, editable)
    CLAUDE.md                        # one line: @AGENTS.md
    tabs/
      lecture-1.board.json           # tldraw document snapshot + metadata
      lecture-1.md                   # generated mirror (do not edit)
      video-entropy-explained.board.json
      video-entropy-explained.md
    assets/
      img-2026-10-21-1f3a.png
      lecture-slides.pdf
      lecture-slides.pdf.txt         # extracted text for agents
      essay-draft.docx
      essay-draft.docx.txt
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

Workspace and tab names may contain any characters except `/` and `:`. Slugs are lowercase ASCII with `-` and are unique within a workspace (`-2`, `-3` on collision). Renaming a tab never renames its file, so paths that agents reference stay valid.

## 3. `settings.json`

```json
{
  "version": 1,
  "rootFolder": "/Users/me/Notes",
  "openLastWorkspace": true,
  "lastWorkspace": "Physics 101",
  "defaultAgent": "claude",
  "allowAgentShell": false,
  "keymap": { "select": "v", "pen": "p", "eraser": "e", "text": "t", "shape": "s", "arrow": "a", "sheet": "l" },
  "inkColors": ["#1d1d1f", "#d64545", "#3366cc", "#2e8b57", "#e0892b"],
  "whisperModel": "base.en",
  "ytDlpAutoUpdate": true
}
```

Validation:

- `rootFolder` must be an existing, writable directory.
- Keymap values are single letters a–z, and they must be unique.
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
  "board": { "background": "#fbfbfa", "pattern": "dots" },
  "agent": "claude"
}
```

`pattern` is one of `dots | grid | plain`. The order of `tabs` is the sidebar order.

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
- **Assets.** Image assets use `src: "asset://assets/<file>"`. The UI resolves this through Tauri's asset protocol to the workspace's `assets/` folder. Images are never embedded as base64.

### Custom shape records

**Sheet** (`type: "sheet"`):

```ts
props: {
  w: number            // rendered width; height = w * 1056/816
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
  w: number, h: number
  kind: 'pdf' | 'docx' | 'other'
  name: string
  path: string         // "assets/lecture-slides.pdf"
  size: number         // bytes
  textPath?: string    // "assets/lecture-slides.pdf.txt"
}
```

Built-in tldraw shapes used:

- `draw`: pen strokes.
- `geo`: `ellipse`, `rectangle`, `diamond`, `triangle`.
- `arrow`: with bindings.
- `text`: rich text.
- `image`: images.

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
- (image:i1) assets/img-2026-10-21-1f3a.png 240×160
- (filecard:f1) assets/lecture-slides.pdf (text: assets/lecture-slides.pdf.txt)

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

## 7. Videos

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

`sessions.json` stores the session id for each agent (`{ "claude": "<session_id>", "codex": "<thread_id>" }`) so the conversation resumes across messages and launches.

## 9. Backups and recovery

- Backups go to `.inkboard/history/<slug>/`: on the first save after opening, every 10 minutes while editing, and before any external merge. The last 20 per tab are kept.
- A corrupt tab file (failed parse) is renamed `*.corrupt-<ts>.json`, and the UI offers to restore the newest backup.
