# 06 · YouTube import

**Input:** a YouTube URL. **Output**, all generated and all saved **inside the current inkboard's folder**:

1. `videos/<id>/` with metadata, transcript, keyframes, and `context.md`.
2. Optionally, a new tab `Video: <title>` holding formatted notes on lined sheets, written by the chosen agent.

Nothing is written outside the inkboard folder except temporary files in the job's own `videos/<id>/` directory, which are deleted at the end. There is no video player or card on the canvas.

**Feature flags** ([09 §4](09-testing.md)):

| Flag | Effect |
|---|---|
| `youtubeImport` off | The Import video button, menu item, ⌘⇧I, and the MCP tools `import_video` and `get_video_context` are absent. `video_import` returns `feature_disabled`. Existing `Video:` tabs and `videos/` folders still open and are still readable by agents |
| `whisperFallback` off | Step 2b is skipped. A video with no captions fails at step 2 with "No captions, and speech-to-text is turned off". The model is never downloaded |
| `chat` or `mcpCanvasTools` off | Step 9 is unavailable (the agent writes the notes through the canvas tools): the "Write notes" checkbox is hidden and the import produces context only |

## 1. Job pipeline (`video/job.rs`)

Jobs run one at a time, and the rest wait in a queue. Each step emits `video-progress`. A failed step can be retried, and finished steps are skipped on retry because their output files already exist. An existing `context.md` is kept as it is, because the agent may have added frame descriptions to it.

The dialog's four rows (01 §11) group the steps: "Fetching title and chapters" is step 1, "Getting transcript" steps 2–3, "Extracting keyframes" steps 4–8 and the notes row step 9. The implementation is `src-tauri/src/video/` (pipeline, sidecars, URL, transcript, keyframes, `context.md`) and `src-tauri/src/core/video.rs` (queue, cancel, retry, notes).

| # | Step | Tool | Output |
|---|---|---|---|
| 0 | Validate URL and extract the 11-character id | regex | `id`, canonical URL |
| 1 | Metadata | `yt-dlp --dump-single-json --skip-download --no-playlist <url>` | `meta.json` (title, channel, duration, chapters, subtitle availability) |
| 2a | Captions (preferred) | `yt-dlp --skip-download --write-subs --write-auto-subs --sub-langs "en.*,en" --sub-format vtt --convert-subs vtt -o "videos/<id>/transcript.%(ext)s" <url>` | One or more `transcript.en*.vtt` files. Keep `transcript.en.vtt` (uploaded captions) if it exists, else `transcript.en-orig.vtt` (automatic captions), else any other `transcript.en*.vtt`; delete the rest ([V1](spikes/V1.md)) |
| 2b | Whisper fallback (no captions; only when `whisperFallback` is on) | `yt-dlp -f bestaudio -x --audio-format wav --postprocessor-args "ffmpeg:-ar 16000 -ac 1" -o audio.%(ext)s <url>`, then `whisper-cli -m <models>/ggml-base.en.bin -f audio.wav -oj -of transcript` | `transcript.json`, which is converted to VTT from `transcription[].offsets` (milliseconds) and `text` (leading space trimmed). `audio.wav` is deleted afterwards |
| 3 | Clean transcript | Rust | `transcript.md` with `[hh:mm:ss] text` lines. Auto-caption rolling duplicates are merged and lines are joined into sentences |
| 4 | Low-res video for frames | `yt-dlp -f "bv*[height<=480][vcodec^=avc1]/bv*[height<=480][ext=mp4]/bv*[height<=480]" -o video.%(ext)s <url>` (H.264 first; without `vcodec^=avc1` YouTube's mp4 pick is often AV1) | `video.mp4` (temporary) |
| 5 | Scene scores | `ffmpeg -i video.mp4 -vf "scale=320:-1,select='gte(scene,0)',metadata=print:file=scores.txt" -an -f null -` | Per-frame `lavfi.scene_score` with `pts_time` |
| 6 | Pick keyframes | Rust (§2) | List of timestamps |
| 7 | Extract frames | For each t: `ffmpeg -ss <t> -i video.mp4 -frames:v 1 -vf scale=960:-1 -q:v 3 frames/HH-MM-SS.jpg` (run 4 at a time) | `frames/*.jpg`, `frames.json` |
| 8 | Context file | Rust | `context.md` ([03 §7](03-data-model.md)). `video.mp4` is deleted |
| 9 | Notes (if "Write notes" is checked) | Agent run (§3) | New tab with sheets, built through MCP `add_sheet` |

Every tool call uses the bundled sidecar path and an argument vector, with `--ffmpeg-location <sidecar dir>` and `--js-runtimes deno:<sidecar dir>/deno` passed to yt-dlp. A Cancel kills the current child process and keeps whatever outputs already exist.

## 2. Keyframe selection

```
slot      = 30 s
count     = clamp(ceil(duration / slot), 10, 240)
slotLen   = duration / count
for i in 0..count:
    window = [i*slotLen, (i+1)*slotLen)
    candidates = frames in window with pts_time >= window.start + 1s   # skip cut edge
    pick = argmax(scene_score) if max(scene_score) >= 0.12
           else frame nearest window midpoint                          # static talk: still sample
    also enforce >= 8 s gap from previous pick (move to next-best)
```

| Video length | Keyframes |
|---|---|
| 5 min | 10 |
| 20 min | 40 |
| 1 h | 120 |
| 3 h and longer | 240 (cap) |

**Blur guard:** compute the Laplacian variance on a 160px grayscale thumbnail with the `image` crate. If the pick scores below 60, try the neighbor frames ±0.5 s and keep the sharpest.

## 3. Notes generation (step 9)

1. The core creates the tab `Video: <title>` with `create_tab`, but does not switch the user's view until the job finishes.
2. The core starts an agent run with the chosen agent, the same driver as chat, and records it in the chat history as a system-initiated run. Prompt:

```
Write study notes for the video in videos/<id>/ onto the tab "<tab title>".
1. Read videos/<id>/context.md. Look at the frames listed there that show slides,
   diagrams, equations or code (open the images).
2. In context.md under "## Frames", add a one-line description after each frame you viewed.
3. Call add_sheet once with Markdown notes:
   # <video title>
   (gray line) YouTube · <duration> · notes by <agent>
   ## Key ideas — 4–8 bullets, ==highlight== the single most important phrase
   ## Timeline — one bullet per chapter or major moment: "[mm:ss](<url>&t=<sec>s) what happens"
   ## On screen — what the important frames show
   ## Questions to review — 2–4 questions
4. If there is a natural diagram (a process, a cycle, a hierarchy), call add_diagram next
   to the sheet.
Keep body text at the default size.
```

3. When the run finishes, the UI opens the new tab. The first sheet gets the caption "Imported from YouTube · context saved for chat". A toast reads "Notes ready · context.md saved for chat".
4. If "Write notes" is unchecked, only `context.md` is produced and the toast reads "Context saved for chat".
5. If "Keep context" is unchecked, `context.md`, `transcript.md`, `meta.json`, and the frames referenced by notes are kept, while frames not referenced and the raw VTT/JSON are deleted after the notes are written. Notes always link back to the source.

## 4. Sidecar specifics

- **yt-dlp:** use the official standalone `yt-dlp_macos` universal binary.
  - On first run, copy it from the app bundle to `~/Library/Application Support/Inkboard/bin/yt-dlp`, because updating inside the bundle would break the ad-hoc signature.
  - If `ytDlpAutoUpdate` is on, run `yt-dlp -U` in the background at launch, at most once a day.
- **JS runtime:** current yt-dlp needs a JavaScript runtime (Deno) for full YouTube support. Bundle the `deno` standalone binary and pass `--js-runtimes deno:<path>`. Phase 0 check V1 confirmed the flag on yt-dlp 2026.08.19 with deno 2.9.7 ([V1](spikes/V1.md)). Without it, yt-dlp warns that no JavaScript runtime was found and some formats may be missing.
- **ffmpeg / ffprobe:** static arm64 builds (LGPL/GPL static builds from a reputable source such as `ffmpeg.martin-riedl.de` or evermeet; record the URL and SHA-256 in `scripts/fetch-sidecars.sh`).
- **whisper-cli:** build whisper.cpp from source in `scripts/fetch-sidecars.sh` (`cmake -B build -DGGML_METAL=ON -DGGML_METAL_EMBED_LIBRARY=ON -DBUILD_SHARED_LIBS=OFF && cmake --build build -j --config Release`). Copy `build/bin/whisper-cli`. The static build links only system frameworks, and the Metal shaders are embedded; with shared libraries it would depend on dylibs in the build folder ([V2](spikes/V2.md)).
- **Whisper model:** `ggml-base.en.bin` (147,964,211 bytes, SHA-256 `a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002`), downloaded on first use from `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin` with progress in the dialog. The SHA-256 is verified.

## 5. Errors

| Failure | Message and recovery |
|---|---|
| URL not YouTube | Inline field error "Paste a YouTube link" |
| Private, removed, or age-gated video | "This video can't be downloaded (private or restricted)" |
| yt-dlp extractor broken | "YouTube changed something. Updating the downloader…", then run `yt-dlp -U` and retry once |
| No captions and whisper model missing offline | "No captions. Connect to the internet once to download the speech model" |
| No captions and `whisperFallback` off | "No captions, and speech-to-text is turned off" |
| Agent missing or not logged in | Context is saved, and the notes step shows the chat error bubble text with **Retry notes** |
| Disk full | Abort, delete temporary files, and show the reason |

## 6. Generated files that go missing

Everything under `videos/<id>/` is a generated file inside the inkboard ([03 §2](03-data-model.md)). If the user deletes one:

- A keyframe placed on a sheet or the canvas renders the missing-file placeholder ([01 §12.2](01-ux-spec.md)) and is marked `MISSING` in the mirror.
- A missing `context.md` makes `get_video_context` return "Video context deleted or moved". The notes tab itself is unaffected, because its text lives in the tab file.
- Re-importing the same URL regenerates the missing files (finished steps whose outputs still exist are skipped, §1).

## 7. Memory and cleanup

The pipeline must return the core to its steady state: after a job ends (success, failure, or cancel), no child process remains, `video.mp4`, `audio.wav`, and `scores.txt` are deleted, and the core's resident memory returns within the bound in [09 §5](09-testing.md). Large outputs (frames, transcripts) are streamed to disk, never held whole in memory.

## 8. Legal note

Downloading is for the user's personal study only, matching the personal-use scope. The app stores no video, only frames and text. The downloaded video and audio are deleted after processing.
