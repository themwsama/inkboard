# 11 · Risks and open questions

## Risks

| # | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| R1 | Click-to-type on a tldraw custom shape conflicts with tldraw's select-tool state machine | Medium | High (core UX) | Spike S1 first. Fallback: an overlay capture div over the writing area. **Phase 0: green** without the fallback ([S1](spikes/S1.md)) |
| R2 | Splitting rich text across fixed pages is fiddly (caret jumps, re-flow loops) | High | High | Spike S2. Re-flow only on block boundaries first, split inside a paragraph second. Debounce re-flow to `requestAnimationFrame`. Cap the iterations per update. **Phase 0: green**, splitting inside a paragraph at a line; rejoining a split paragraph is Phase 1 work ([S2](spikes/S2.md)) |
| R3 | tldraw API changes between majors (prop names in this plan written against 5.x) | Medium | Medium | Pin the exact version (5.5.2). Verify the names in Phase 0. Keep all tldraw-specific code in `canvas/` and `shapes/`. **Phase 0:** names checked; `getIndicatorPath`, `createTLStore({ assets })`, and the `tools` prop replace what the plan first assumed ([04 §1](04-canvas-and-editor.md#1-mounting-tldraw)) |
| R4 | tldraw license terms change or the watermark is unacceptable | Low | Medium | Personal use only. Fallback canvas: Excalidraw (MIT), at the cost of rebuilding sheet text editing. **Phase 0:** a hobby key's watermark is a 96 × 32 px badge at the canvas's bottom-right corner, outside the sheets ([T1](spikes/T1.md)) |
| R5 | YouTube changes break yt-dlp | High (recurring) | Medium | Daily self-update outside the bundle. A clear error with retry. Captions-only mode still works for most videos |
| R6 | yt-dlp requires a JS runtime (Deno) and its flags change | Medium | Medium | Bundle deno. Phase 0 check V1. Keep the yt-dlp args in one module |
| R7 | Agent CLI flags or stream formats change | Medium | Medium | Drivers check `--version`. Parsers ignore unknown events. Fixture tests. Version notes in `agents/README` |
| R8 | Agents edit `*.board.json` directly despite instructions | Medium | Low | The watcher merges by record and backups exist. Instructions repeat "use MCP" in three places. Mirrors are labeled "do not edit" |
| R9 | Agent permission prompts block non-interactive runs | Medium | Medium | Explicit `--permission-mode` and `--allowedTools` for Claude. `--sandbox workspace-write` for Codex. A blocked tool surfaces as an error bubble naming the permission |
| R10 | A Finder-launched app has a minimal PATH, so the CLIs are not found | High | Medium | Resolve the login-shell PATH at startup plus a fallback search list |
| R11 | iCloud Drive as the root delays file materialization | Low | Low | The watcher tolerates late files. Open shows a placeholder until the download finishes |
| R12 | Large boards slow down WKWebView | Low | Medium | tldraw culling. Memory and speed smoke in every fast-tier run, soak tier before release ([09 §5](09-testing.md)) |
| R13 | ffmpeg static build licensing (GPL) | Low | Low | Personal use only, no distribution |
| R14 | Linked files break when the user moves an inkboard to another Mac, copies files across volumes, or cleans up Downloads | Medium | Medium | Bookmark plus path plus file identity, and `relPath` for files inside the inkboard ([07 §2](07-file-import.md)). A missing file never blocks a tab: the item shows "deleted or moved" with Locate… and Remove. **Phase 0 (F1):** an app's atomic save followed by a move loses the link, because the save gives the file a new id ([F1](spikes/F1.md), Q9) |
| R15 | Bookmark and `fsgetpath` APIs are awkward from Rust | Medium | Low | Spike F1. Keep them behind a trait in `links/bookmark.rs`. Fallback: path plus identity only, which still detects missing files. **Phase 0: green** with `objc2-foundation` 0.3 and a hand-declared `fsgetpath` ([F1](spikes/F1.md)) |
| R16 | Feature-flag combinations multiply test time | Medium | Medium | Dependency rules plus a linear matrix (all on, all off, each off alone). The 9 states run in parallel in the fast tier ([09 §4](09-testing.md)) |
| R17 | Memory leaks in long sessions (store cache, TipTap editors, listeners, child processes) | Medium | Medium | Bounded store cache. Memory bounds asserted in the fast tier and a 60 min soak run before release ([09 §5](09-testing.md)) |
| R18 | The design system's visuals conflict with functional constraints (sheet metrics, legibility of ink, region sizes at the minimum window) | Low | Medium | The handoff table in [01 §1.2](01-ux-spec.md) lists what the design must keep. E2E asserts behavior, not pixels, so visuals can change freely |
| R19 | Memory and timing measurements are too noisy to enforce in a quick run | Medium | Medium | Spike P1. GC before heap reads, minimum of several samples, 2× latency tolerance in the fast tier, real budgets in soak. **Phase 0: green** within ±5 % for heap, DOM counters, WebContent footprint, and core `phys_footprint`; core RSS is too noisy and is no longer a budget ([P1](spikes/P1.md)) |
| R20 | The tldraw key in the captain's vault is an evaluation license that expires on 2026-11-04. After that date a production build hides the canvas, with no grace period | High (dated) | High | Install the requested hobby (non-commercial) key in the vault as `tldraw_key` before 2026-11-04 and rebuild. The build reads the key only at build time ([08 §6](08-mac-setup-build-distribution.md#6-build-and-install-no-apple-developer-account)), so a key change needs no code change ([T1](spikes/T1.md)) |

## Open questions to settle during Phase 0 (defaults chosen)

| # | Question | Default if not decided |
|---|---|---|
| Q1 | Should agents be allowed to run shell commands? | Off. Toggle in Settings → General |
| Q2 | Should chat history be visible across agents (one shared thread) or separate per agent? | Separate per agent, per inkboard |
| Q3 | Should the Hand font be Caveat or another OFL handwriting font? | Caveat, chosen by the design system and bundled in `design-system/fonts/` |
| Q4 | Should whisper use the `base.en` or `small.en` model (quality vs. a 466 MB download)? | `base.en`. Model choice in settings later |
| Q5 | Should notes generation default to the inkboard's default agent or always Claude? | The inkboard default agent |
| Q6 | When a sheet is resized smaller, should text stay visually scaled (current plan) or reflow? | Scaled (the page is a page) |
| Q7 | Should the app offer to copy a linked file into the inkboard (for example before moving the inkboard to another Mac)? | No in v1. Files are linked only; a missing file is relocated with Locate… |
| Q8 | Should feature flags apply live instead of on the next launch? | Next launch. It keeps every session in one known flag state |
| Q9 | Should linking set the `UF_TRACKED` file flag on the original, so its bookmark keeps following it through other apps' atomic saves ([F1](spikes/F1.md))? It changes the original's file flags (not its content), against the read-only rule in [02 §8](02-architecture.md#8-security-model) | No. An atomic save in place still resolves by path; a save followed by a move needs Locate… |

## Verified facts (as of 2026-10-21, target Mac)

- macOS 26.5.2, arm64.
- Claude Code 2.1.306: the `-p`, `--output-format stream-json`, `--verbose`, `--include-partial-messages`, `--resume`, `--mcp-config`, `--strict-mcp-config`, `--permission-mode` (includes `acceptEdits`), `--allowedTools`, `--disallowedTools`, `--setting-sources`, and `--append-system-prompt-file` flags are present. `claude mcp add --transport http` is supported. Phase 0 ran the full argv against an MCP server ([A1](spikes/A1.md)).
- codex-cli 0.163.0: `exec --json`, `exec resume`, `--cd`, `--skip-git-repo-check`, `--ignore-user-config`, `--sandbox read-only|workspace-write|danger-full-access`, and `-c key=value` are present. `exec resume` does not take `--cd` or `--sandbox`. MCP tools need `default_tools_approval_mode="approve"` under `exec` ([A2](spikes/A2.md)). `codex mcp add --url` supports streamable HTTP servers.
- npm: `tldraw` 5.5.2 (peer React 18 or 19, license "SEE LICENSE IN LICENSE.md"; `@tiptap/*` `^3.12.1`), `@tldraw/assets` 5.5.2, `@tauri-apps/cli` 2.12.4, `@tauri-apps/api` 2.12.4, `@tiptap/core` 3.32.0, React 19.3.1, Vite 8.3.4, Playwright 1.64.1. crates.io: `rmcp` 3.6.0, `axum` 0.8.9, `objc2-foundation` 0.3.2, `libc` 0.2.191. Rust 1.97.1.
- yt-dlp 2026.08.19 with deno 2.9.7 (`--js-runtimes deno:<path>`). whisper.cpp v1.9.5 builds with Metal in about 20 s and transcribes 60 s of audio in 1.4 s warm ([V1](spikes/V1.md), [V2](spikes/V2.md)).
