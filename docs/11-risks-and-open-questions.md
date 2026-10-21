# 11 · Risks and open questions

## Risks

| # | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| R1 | Click-to-type on a tldraw custom shape conflicts with tldraw's select-tool state machine | Medium | High (core UX) | Spike S1 first. Fallback: an overlay capture div over the writing area |
| R2 | Splitting rich text across fixed pages is fiddly (caret jumps, re-flow loops) | High | High | Spike S2. Re-flow only on block boundaries first, split inside a paragraph second. Debounce re-flow to `requestAnimationFrame`. Cap the iterations per update |
| R3 | tldraw API changes between majors (prop names in this plan written against 5.x) | Medium | Medium | Pin the exact version. Verify the names in Phase 0. Keep all tldraw-specific code in `canvas/` and `shapes/` |
| R4 | tldraw license terms change or the watermark is unacceptable | Low | Medium | Personal use only. Fallback canvas: Excalidraw (MIT), at the cost of rebuilding sheet text editing |
| R5 | YouTube changes break yt-dlp | High (recurring) | Medium | Daily self-update outside the bundle. A clear error with retry. Captions-only mode still works for most videos |
| R6 | yt-dlp requires a JS runtime (Deno) and its flags change | Medium | Medium | Bundle deno. Phase 0 check V1. Keep the yt-dlp args in one module |
| R7 | Agent CLI flags or stream formats change | Medium | Medium | Drivers check `--version`. Parsers ignore unknown events. Fixture tests. Version notes in `agents/README` |
| R8 | Agents edit `*.board.json` directly despite instructions | Medium | Low | The watcher merges by record and backups exist. Instructions repeat "use MCP" in three places. Mirrors are labeled "do not edit" |
| R9 | Agent permission prompts block non-interactive runs | Medium | Medium | Explicit `--permission-mode` and `--allowedTools` for Claude. `--sandbox workspace-write` for Codex. A blocked tool surfaces as an error bubble naming the permission |
| R10 | A Finder-launched app has a minimal PATH, so the CLIs are not found | High | Medium | Resolve the login-shell PATH at startup plus a fallback search list |
| R11 | iCloud Drive as the root delays file materialization | Low | Low | The watcher tolerates late files. Open shows a placeholder until the download finishes |
| R12 | Large boards slow down WKWebView | Low | Medium | tldraw culling. Memory and speed smoke in every fast-tier run, soak tier before release ([09 §5](09-testing.md)) |
| R13 | ffmpeg static build licensing (GPL) | Low | Low | Personal use only, no distribution |
| R14 | Linked files break when the user moves an inkboard to another Mac, copies files across volumes, or cleans up Downloads | Medium | Medium | Bookmark plus path plus file identity, and `relPath` for files inside the inkboard ([07 §2](07-file-import.md)). A missing file never blocks a tab: the item shows "deleted or moved" with Locate… and Remove. Spike F1 |
| R15 | Bookmark and `fsgetpath` APIs are awkward from Rust | Medium | Low | Spike F1. Keep them behind a trait in `links/bookmark.rs`. Fallback: path plus identity only, which still detects missing files |
| R16 | Feature-flag combinations multiply test time | Medium | Medium | Dependency rules plus a linear matrix (all on, all off, each off alone). The 9 states run in parallel in the fast tier ([09 §4](09-testing.md)) |
| R17 | Memory leaks in long sessions (store cache, TipTap editors, listeners, child processes) | Medium | Medium | Bounded store cache. Memory bounds asserted in the fast tier and a 60 min soak run before release ([09 §5](09-testing.md)) |
| R18 | The design system's visuals conflict with functional constraints (sheet metrics, legibility of ink, region sizes at the minimum window) | Low | Medium | The handoff table in [01 §1.2](01-ux-spec.md) lists what the design must keep. E2E asserts behavior, not pixels, so visuals can change freely |
| R19 | Memory and timing measurements are too noisy to enforce in a quick run | Medium | Medium | Spike P1. GC before heap reads, minimum of several samples, 2× latency tolerance in the fast tier, real budgets in soak |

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

## Verified facts (as of 2026-10-21, target Mac)

- macOS 26.5.2, arm64.
- Claude Code 2.1.306: the `-p`, `--output-format stream-json`, `--verbose`, `--include-partial-messages`, `--resume`, `--mcp-config`, `--strict-mcp-config`, `--permission-mode` (includes `acceptEdits`), `--allowedTools`, and `--disallowedTools` flags are present. `claude mcp add --transport http` is supported.
- codex-cli 0.163.0: `exec --json`, `exec resume`, `--cd`, `--skip-git-repo-check`, `--sandbox read-only|workspace-write|danger-full-access`, and `-c key=value` are present. `codex mcp add --url` supports streamable HTTP servers.
- npm: `tldraw` 5.5.2 (peer React 18 or 19, license "SEE LICENSE IN LICENSE.md"), `@tauri-apps/cli` 2.12.3, `@tauri-apps/api` 2.12.4, `@tiptap/core` 3.32.0. crates.io: `rmcp` 3.6.0.
