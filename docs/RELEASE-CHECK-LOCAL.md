# Release checks on the Mac

These checks need the real app on an Apple silicon Mac: real CLIs, real YouTube, WebKit, the
`.app` bundle. The cloud and Linux runs cover everything else through the fast tier
([09 §5.4](09-testing.md)). Work through this list before each release, next to the manual
checklist in [09 §7](09-testing.md#7-manual-release-checklist-real-app-every-release).

## Build and install

```sh
pnpm install --frozen-lockfile
pnpm app:build      # scripts/build-app.sh: fetches the sidecars if missing, builds Inkboard.app
pnpm app:install    # scripts/install-local.sh: copies it to /Applications and opens it
```

- [x] `pnpm test` passes on the Mac in under 5 min (macOS also runs the `sips`, `textutil` and APFS
      tests that are skipped on Linux).
- [ ] The installed app opens from `/Applications` without a Gatekeeper prompt.
- [x] `Inkboard.app/Contents/MacOS/` holds `yt-dlp`, `deno`, `ffmpeg`, `ffprobe` and `whisper-cli`,
      and `codesign --verify --deep --strict /Applications/Inkboard.app` passes.

## Phase 4: agents draw

- [ ] With Claude Code logged in: "Make a mind map of my notes" draws a mind map, the preview PNG
      appears in `.inkboard/previews/`, and one ⌘Z removes the whole diagram.
- [ ] The same with Codex.
- [x] `~/Library/Application Support/Inkboard/run/mcp-claude.json` is mode 0600, and the token
      appears in no log under `~/Library/Logs/Inkboard/` and nowhere in the inkboard folder.
- [x] With "Agents draw on the canvas" off (Settings, restart), no MCP port is listening
      (`lsof -iTCP -sTCP:LISTEN -P | grep -i inkboard` shows nothing).

## Phase 5: YouTube import

- [ ] Import a 10-minute video with captions: the notes tab opens within 2 minutes, with the
      caption "Imported from YouTube · context saved for chat" and the toast.
- [ ] Import a video without captions: the speech model downloads once (progress in the dialog)
      and whisper transcribes it.
- [ ] With "Speech-to-text fallback" off, the same video fails at "Getting transcript" with
      "No captions, and speech-to-text is turned off".
- [ ] Cancel during "Extracting keyframes": within a few seconds no `yt-dlp` or `ffmpeg` process
      remains (`pgrep -fl 'yt-dlp|ffmpeg'`) and `videos/<id>/` holds no `video.*` or `scores.txt`.
- [ ] After a whole import the core's `phys_footprint` is within 20 MB of its value before it
      (Activity Monitor → Memory, or `footprint -p <pid>`).
- [ ] Ask chat "What did the video say about …" on the notes tab: the answer cites `[mm:ss]` times.

## Phase 6: search, polish and the soak tier

- [ ] ⌘F on a tab with many items: the count reads "n of m", Enter steps, Esc closes.
- [ ] ⌘⇧F finds words in a tab, in a linked PDF's text, and in a video transcript; a result opens
      its tab and selects the item. The index is `~/Library/Caches/Inkboard/search.sqlite`;
      deleting it is harmless (it rebuilds).
- [ ] With "Search" off, ⌘F and ⌘⇧F do nothing and Edit has no Find items.
- [ ] System Settings → Accessibility → Display → Reduce motion: tab changes, menus and
      checkmarks only fade; the canvas zoom buttons jump without animating.
- [ ] Dark mode: walk the window, Settings, the import dialog and ⌘⇧F; every text is readable.
- [ ] VoiceOver (⌘F5): every toolbar button, swatch and zoom control reads a name; the tab list
      reads as tabs.
- [ ] Startup: with the app quit and a 2 MB last tab, the canvas is usable in under 1.5 s.
- [ ] Open a 2 MB tab of notes cold (not one of the last 5 tabs): it shows in under 400 ms.
- [ ] Pinch zoom on a tab with 2,000 shapes stays smooth (60 fps in Quartz Debug, or no stutter).

### The 60 min memory run (09 §5.1)

```sh
pnpm test:soak                  # 60 min mixed scenario + 30 min editing in Chromium, then visual regression
pnpm exec playwright install webkit
SOAK=1 pnpm exec playwright test --project=webkit                # E2E in WebKit
```

- [x] `pnpm test:soak` passes (slope ≤ 1 MB / 10 min over the last 30 min, peak ≤ baseline + 60 MB).
- [x] E2E passes in WebKit.
- [ ] The same 60 min with the real app: sample both processes every 30 s while working normally
      (`footprint -p <Inkboard pid>` and `footprint -p <WebContent pid>`; the WebContent process
      is the `com.apple.WebKit.WebContent` that appeared after launch). The same bounds hold.
- [x] Idle, 60 s after launch on Welcome with chat closed: core `phys_footprint` ≤ 60 MB, WebContent
      ≤ 250 MB, no sidecar running.
- [x] Visual regression baselines are approved for this design (`pnpm test:visual --update-snapshots`
      after checking the diffs by eye).

## v1 hardening (fm/inkboard-v1)

- [ ] File → Open Recent lists the last opened inkboards, opens one, and Clear Menu empties it
      (a native menu, so it needs the real app).
- [ ] Settings → Board → "Clean up unused files…": after deleting a linked document's item, the
      dialog counts the unused files, and Move to Trash puts them in the macOS Trash (check
      Finder's Trash).
- [ ] Agent chat: a reply citing a tab (`[label](inkboard:tab/<id>)`) opens the tab; a `[mm:ss]`
      on a video notes tab opens YouTube at that time in the browser.
- [ ] Agents: with an inkboard folder whose `.claude/settings.json` defines a hook, sending a chat
      message does NOT run the hook (Claude runs with `--setting-sources ""`).
- [ ] Codex: check whether `codex exec --ignore-user-config` loads an inkboard's
      `.codex/config.toml` (see [12 · Needs the owner](12-v1-hardening.md#needs-the-owner)).
- [ ] Keyboard: ⌥⌘↑ and ⌥⌘↓ move a tab, F2 renames it, and Tab stays inside dialogs; VoiceOver
      reads the tab list as tabs.
- [ ] Release: after setting the `TLDRAW_LICENSE_KEY` secret, push a `v*` tag. The release workflow
      publishes a zip and a `.sha256`, and the downloaded app opens after right-click → Open.

## Full manual checklist

- [ ] Every item of [09 §7](09-testing.md#7-manual-release-checklist-real-app-every-release).
