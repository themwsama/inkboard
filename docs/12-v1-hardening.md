# 12 · v1 hardening and polish

The self-review run after Phase 6 (branch `fm/inkboard-v1`). Five read-only audits (Rust core, UI, spec conformance, CI/CD, security) produced the findings below; each was checked against the code before it was planned. Work runs in packages that do not share files, each in its own worktree, and every package passes the full gate before it is merged.

## Status

Every package below is merged into `fm/inkboard-v1` ([PR #13](https://github.com/themwsama/inkboard/pull/13)). A final cross-package review (lock order, error paths that used to be silent, focus handling, the CI workflows) found two defects, both fixed with tests: the tab on screen could be evicted from the board cache after a failed save recovered, and a release dry run on a branch named its zip with a slash. Overlapping tab-order writes from a held ⌥⌘↓ were serialized too. Wave 3 then closed the remaining audit items:

- `links.json` parsed once and cached for read-only callers (`inklink://`, the mirror).
- Backup listing ignores names that aren't backup stamps (no panic on odd file names).
- Text color, highlight and size marks accept only design-token values.
- Unique keys in the ⌘⇧F results.
- A chat reply the core never ends is closed after the run timeout.
- A weekly `cargo audit` and `pnpm audit` workflow.
- The Mac-only checks for this work in [RELEASE-CHECK-LOCAL](RELEASE-CHECK-LOCAL.md).

## Gate (every package)

- `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test:unit` (coverage ≥ 80 %)
- `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo nextest run`
- `pnpm exec playwright test` (E2E, flag states, perf smoke)
- New behavior comes with a test that fails without the change.

## Done before the packages

| Item | Commit |
|---|---|
| Security: Claude runs loaded the inkboard's `.claude/settings.json`, so a shared folder's hook ran as the user. Runs now use `--setting-sources ""` (verified against the CLI) | `fix(agents): load no settings files in Claude runs` |
| Clippy clean with `-D warnings` | `chore(rust): fix the clippy findings` |

## Wave 1 · fixes

| Package | Scope | Size | Model |
|---|---|---|---|
| R1 · core state | The write probe runs on every call and races (unique name, off the hot path); renaming an inkboard during an agent run or video import (refuse with `conflict`); manifest read-modify-write lock shared with MCP `create_tab`; MCP `list_tabs` without rendering mirrors, one corrupt tab no longer fails the call | M | Sonnet |
| R2 · data safety | `board_restore` backs up the current file first, takes the save lock and refreshes the mirror; `links::store::load` errors on anything but a missing file so a read error cannot wipe `links.json`; `trim_context` skips when the board can't be read; the video worker flag is cleared by a drop guard; MCP previews pruned; search signatures no longer re-extract every tab on a manifest change | M | Sonnet |
| U1 · UI bugs | Chat auto-scroll only when at the bottom, no live region on the body; changing to an empty notes folder closes the old inkboard; a tab with failing saves is not evicted; ⌘⇧F state reset per inkboard and open errors shown; double Enter in New inkboard; failures shown as toasts (switcher, board settings with rollback, keys); Esc on the import dialog hides instead of cancelling; serialized settings updates; export picks the path first, guards repeats, says "Nothing to export" | M | Sonnet |
| U2 · keyboard and a11y + tab reorder | Focus trap in dialogs; focus returns to the trigger after menus and the switcher; tabs: Space, arrow keys, F2 rename; no `aria-live` on the save indicator; drag to reorder tabs (v1.1 backlog; the core already supports `tabOrder`) | M | Sonnet |
| C1 · CI/CD | Clippy and fmt in CI; E2E on Ubuntu (runs on Linux already) to cut macOS minutes; Node 24 action majors; Playwright browser cache; coverage summary; `ci-ok` aggregate job; release workflow on `v*` tags (unsigned `.app` zip, generated notes); `build-app.sh` reads the tldraw key from the environment | M | Sonnet |
| C2 · repo hygiene | README (badges, setup, scripts, architecture, Gatekeeper note), CONTRIBUTING, SECURITY, PR and issue templates, CODEOWNERS, Dependabot, `.editorconfig`, `.nvmrc`, `rust-toolchain.toml`, `.claude/` in `.gitignore` | S | Haiku |

## Wave 2 · features (after wave 1 merges)

| Package | Scope | Size | Model |
|---|---|---|---|
| F1 · Recent inkboards | File → Open Recent (last 8, Clear Menu), kept in settings | S–M | Sonnet |
| F2 · Clean up unused assets | v1.1 backlog: scan every tab's references against `links.json` and `assets/`, confirm dialog with counts and size, move generated files to the Trash, drop unreferenced link entries | M | Sonnet |
| F3 · Clickable chat citations | `[mm:ss]` and tab titles in agent replies open the tab (and the item when known), reusing the ⌘⇧F open path | M | Sonnet |

## Not planned

- Per-tab persistent undo (L, unclear semantics with agent and watcher edits) and an Intel/universal build (personal Apple-silicon use).
- Rust save-path restructuring to shorten the `tab_states` lock (M, risk to a path that works; revisit with profiling data on a Mac).

## Needs the owner

- **tldraw license key.** [R20](11-risks-and-open-questions.md) says the evaluation key expired on 2026-11-04. Put the hobby or commercial key in `.env.local` (or the vault) and rebuild, or production builds will hide the canvas.
- **License.** No `LICENSE` file until the owner picks one; the README says so.
- **Codex project config.** Check on the Mac whether `codex exec --ignore-user-config` loads an inkboard's `.codex/config.toml` (for example a planted `mcp_servers` entry that would start a process). If it does, Codex runs need the same treatment as Claude's `--setting-sources ""`. The Codex CLI could not be installed in the cloud session to check.
- Mac-only checks in [RELEASE-CHECK-LOCAL.md](RELEASE-CHECK-LOCAL.md).
