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

- [ ] `pnpm test` passes on the Mac in under 5 min (macOS also runs the `sips`, `textutil` and APFS
      tests that are skipped on Linux).
- [ ] The installed app opens from `/Applications` without a Gatekeeper prompt.
- [ ] `Inkboard.app/Contents/MacOS/` holds `yt-dlp`, `deno`, `ffmpeg`, `ffprobe` and `whisper-cli`,
      and `codesign --verify --deep --strict /Applications/Inkboard.app` passes.

## Phase 4: agents draw

- [ ] With Claude Code logged in: "Make a mind map of my notes" draws a mind map, the preview PNG
      appears in `.inkboard/previews/`, and one ⌘Z removes the whole diagram.
- [ ] The same with Codex.
- [ ] `~/Library/Application Support/Inkboard/run/mcp-claude.json` is mode 0600, and the token
      appears in no log under `~/Library/Logs/Inkboard/` and nowhere in the inkboard folder.
- [ ] With "Agents draw on the canvas" off (Settings, restart), no MCP port is listening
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
