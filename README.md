# Inkboard

[![ci](https://github.com/themwsama/inkboard/actions/workflows/ci.yml/badge.svg)](https://github.com/themwsama/inkboard/actions/workflows/ci.yml)
[![docs](https://github.com/themwsama/inkboard/actions/workflows/docs.yml/badge.svg)](https://github.com/themwsama/inkboard/actions/workflows/docs.yml)

Inkboard is a minimal macOS notebook built on an endless canvas, in the spirit of Jamboard. It holds:

- Letter-size lined sheets you type on like Google Docs.
- Freehand ink, vector shapes, arrows, images, and PDF/Word file cards.
- Notes generated from YouTube videos (transcript plus keyframes).

Each inkboard the user creates is one plain folder on disk, with a flat list of tabs inside it. Files Inkboard generates are saved in that folder. Files the user drops in stay where they are and are linked; if one goes missing, the board shows it as deleted or moved. A chat panel sends messages to **Claude Code** or **Codex**. Both run inside the current inkboard folder, read its files, and draw diagrams on the canvas through a local MCP server.

The visual design lives in [design-system/](design-system/README.md): tokens, fonts, icons, logo, and reference components with live previews. This plan fixes behavior; the design system fixes looks. Agents building the UI start with [design-system/IMPLEMENTATION.md](design-system/IMPLEMENTATION.md).

> **Status: Phases 1–6 are built.** Inkboards, tabs, lined sheets with rich text and overflow, ink, shapes, the clipboard, settings, the Markdown mirror, export, a first-launch tour, linked files with their pages, chat with Claude Code and Codex, the MCP canvas tools agents draw with, YouTube import, and search (⌘F, ⌘⇧F). The checks that need the real app on a Mac are in [RELEASE-CHECK-LOCAL](docs/RELEASE-CHECK-LOCAL.md) ([roadmap](docs/10-roadmap.md)).
>
> Build and install on this Mac: `pnpm install`, then `pnpm app:build` (reads the tldraw license key from the vault or `.env.local`), then `pnpm app:install`. Run the tests with `pnpm test`.

## Requirements

- Apple-silicon Mac (macOS 13 or newer)
- Xcode Command Line Tools (`xcode-select --install`)
- Rust stable, 1.85 or newer (`rustup`; the repo's `rust-toolchain.toml` selects stable)
- Node 24 (see `.nvmrc`)
- pnpm 11, enabled through corepack: `corepack enable`

Full machine setup, including sidecar binaries and the agent CLIs, is in [docs/08](docs/08-mac-setup-build-distribution.md).

## Develop

| Command | What it does |
| --- | --- |
| `pnpm dev` | Vite dev server for the UI alone (`pnpm tauri dev` runs the full app with hot reload) |
| `pnpm test` | Fast tier: lint, format, types, unit, Rust, E2E and the perf smoke |
| `pnpm test:unit` | Vitest unit and component tests |
| `pnpm test:rust` | Rust tests with cargo-nextest |
| `pnpm e2e` | Playwright end-to-end tests in Chromium |
| `pnpm e2e:flags` | Playwright feature-flag smoke, one project per flag state |
| `pnpm perf` | Playwright latency budgets |
| `pnpm test:visual` | Visual regression screenshots, light and dark |
| `pnpm test:soak` | The 60 min memory soak, then visual regression (release tier) |
| `pnpm tokens` | Rebuild design tokens and copy them into `src/app/tokens.css` |
| `pnpm app:build` | Build the ad-hoc signed `Inkboard.app` |
| `pnpm app:install` | Copy the built app to `/Applications` and open it |
| `pnpm lint` | ESLint (zero warnings) and the CSS literal check |
| `pnpm typecheck` | TypeScript type check, no emit |
| `pnpm format` | Prettier, write all files |

Contribution workflow, the test gate and design rules are in [CONTRIBUTING.md](CONTRIBUTING.md).

## Architecture

The Tauri Rust core owns everything that touches the disk and the outside world: inkboard folders, the file watcher, linked files, agent processes (Claude Code and Codex), the local MCP server on `127.0.0.1`, and the sidecar binaries. The React and TypeScript UI, built on tldraw and TipTap, renders the canvas and talks to the core through Tauri commands and events. E2E tests run the real UI in Chromium against an in-memory fake core, so they do not need the Rust side. The module layout is in [docs/02](docs/02-architecture.md).

## Install the app

```sh
pnpm install
pnpm app:build     # reads the tldraw license key from the vault or .env.local (docs/08 §6)
pnpm app:install
```

The app is built on your Mac and not signed with an Apple Developer ID, so there is no notarization. A build copied to `/Applications` on the same Mac opens normally. If you copy the `.app` (or a release zip) to another Mac, the first launch is blocked by Gatekeeper. Either right-click the app and choose **Open**, or run:

```sh
xattr -dr com.apple.quarantine /Applications/Inkboard.app
```

## Security

To report a vulnerability, follow [SECURITY.md](SECURITY.md). Do not open a public issue for it.

## License

Not yet chosen. All rights reserved for now.

## Target

| | |
| --- | --- |
| Platform | macOS 13 Ventura or newer, Apple Silicon first (Intel optional) |
| Use | Personal, single user, local only |
| Distribution | Built locally, ad-hoc signed, no Apple Developer account |
| Agents | Claude Code and Codex CLIs already installed and logged in on the Mac |

## Plan

Read the documents in order. Each one is self-contained enough to implement its area.

| # | Document | Covers |
| --- | --- | --- |
| 00 | [Overview](docs/00-overview.md) | Goals, non-goals, every product decision made so far |
| 01 | [UX specification](docs/01-ux-spec.md) | Design handoff (required vs. design-system owned), window, inkboards and tabs, toolbar, keys, resizing, sheets, typing, missing files, menus, settings |
| 02 | [Architecture](docs/02-architecture.md) | Layers, processes, modules, repository layout, IPC |
| 03 | [Data model](docs/03-data-model.md) | On-disk layout (one folder per inkboard), generated vs. linked files, every file schema |
| 04 | [Canvas and editor](docs/04-canvas-and-editor.md) | tldraw setup, custom shapes, lined sheets, rich text, Docs-style typing, resize rules, missing-file rendering |
| 05 | [Agents and MCP](docs/05-agents-and-mcp.md) | Chat panel, Claude Code and Codex drivers, MCP tools, diagram generation |
| 06 | [YouTube import](docs/06-video-import.md) | yt-dlp, transcript, whisper fallback, keyframes, generated notes |
| 07 | [File import](docs/07-file-import.md) | Drag and drop and paste of images, PDF, and Word files; linking in place, re-resolving, missing files |
| 08 | [Mac setup, build, distribution](docs/08-mac-setup-build-distribution.md) | Toolchain, sidecar binaries, unsigned build, install |
| 09 | [Testing](docs/09-testing.md) | Unit, integration, end-to-end, feature-flag matrix, memory and speed tests, test tiers, code review, release checklist |
| 10 | [Roadmap](docs/10-roadmap.md) | Phases, task breakdown, acceptance criteria |
| 11 | [Risks and open questions](docs/11-risks-and-open-questions.md) | Known risks, mitigations, and items to verify in Phase 0 |
| 12 | [v1 hardening and polish](docs/12-v1-hardening.md) | The post-Phase 6 review: audit findings, work packages, owner actions |
