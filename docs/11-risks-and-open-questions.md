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
| R12 | Large boards slow down WKWebView | Low | Medium | tldraw culling. Performance budgets in Phase 6 |
| R13 | ffmpeg static build licensing (GPL) | Low | Low | Personal use only, no distribution |

## Open questions to settle during Phase 0 (defaults chosen)

| # | Question | Default if not decided |
|---|---|---|
| Q1 | Should agents be allowed to run shell commands? | Off. Toggle in Settings → General |
| Q2 | Should chat history be visible across agents (one shared thread) or separate per agent? | Separate per agent, per workspace |
| Q3 | Should the Hand font be Caveat or another OFL handwriting font? | Caveat |
| Q4 | Should whisper use the `base.en` or `small.en` model (quality vs. a 466 MB download)? | `base.en`. Model choice in settings later |
| Q5 | Should notes generation default to the workspace's default agent or always Claude? | The workspace default agent |
| Q6 | When a sheet is resized smaller, should text stay visually scaled (current plan) or reflow? | Scaled (the page is a page) |

## Verified facts (as of 2026-10-21, target Mac)

- macOS 26.5.2, arm64.
- Claude Code 2.1.306: the `-p`, `--output-format stream-json`, `--verbose`, `--include-partial-messages`, `--resume`, `--mcp-config`, `--strict-mcp-config`, `--permission-mode` (includes `acceptEdits`), `--allowedTools`, and `--disallowedTools` flags are present. `claude mcp add --transport http` is supported.
- codex-cli 0.163.0: `exec --json`, `exec resume`, `--cd`, `--skip-git-repo-check`, `--sandbox read-only|workspace-write|danger-full-access`, and `-c key=value` are present. `codex mcp add --url` supports streamable HTTP servers.
- npm: `tldraw` 5.5.2 (peer React 18 or 19, license "SEE LICENSE IN LICENSE.md"), `@tauri-apps/cli` 2.12.3, `@tauri-apps/api` 2.12.4, `@tiptap/core` 3.32.0. crates.io: `rmcp` 3.6.0.
