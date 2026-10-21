# Inkboard

Inkboard is a minimal macOS notebook built on an endless canvas, in the spirit of Jamboard. It holds:

- Letter-size lined sheets you type on like Google Docs.
- Freehand ink, vector shapes, arrows, images, and PDF/Word file cards.
- Notes generated from YouTube videos (transcript plus keyframes).

Everything lives as plain files in a local folder. A chat panel sends messages to **Claude Code** or **Codex**. Both run inside the current workspace, read its files, and draw diagrams on the canvas through a local MCP server.

> **Status: planning.** This repository currently contains only the implementation plan. No application code exists yet.

## Target

| | |
|---|---|
| Platform | macOS 13 Ventura or newer, Apple Silicon first (Intel optional) |
| Use | Personal, single user, local only |
| Distribution | Built locally, ad-hoc signed, no Apple Developer account |
| Agents | Claude Code and Codex CLIs already installed and logged in on the Mac |

## Plan

Read the documents in order. Each one is self-contained enough to implement its area.

| # | Document | Covers |
|---|---|---|
| 00 | [Overview](docs/00-overview.md) | Goals, non-goals, every product decision made so far |
| 01 | [UX specification](docs/01-ux-spec.md) | Window, toolbar, keys, sheets, typing, menus, settings, every interaction |
| 02 | [Architecture](docs/02-architecture.md) | Layers, processes, modules, repository layout, IPC |
| 03 | [Data model](docs/03-data-model.md) | On-disk layout and every file schema |
| 04 | [Canvas and editor](docs/04-canvas-and-editor.md) | tldraw setup, custom shapes, lined sheets, rich text, Docs-style typing |
| 05 | [Agents and MCP](docs/05-agents-and-mcp.md) | Chat panel, Claude Code and Codex drivers, MCP tools, diagram generation |
| 06 | [YouTube import](docs/06-video-import.md) | yt-dlp, transcript, whisper fallback, keyframes, generated notes |
| 07 | [File import](docs/07-file-import.md) | Drag and drop of images, PDF, and Word files |
| 08 | [Mac setup, build, distribution](docs/08-mac-setup-build-distribution.md) | Toolchain, sidecar binaries, unsigned build, install |
| 09 | [Testing](docs/09-testing.md) | Unit, integration, and end-to-end strategy, plus the release checklist |
| 10 | [Roadmap](docs/10-roadmap.md) | Phases, task breakdown, acceptance criteria |
| 11 | [Risks and open questions](docs/11-risks-and-open-questions.md) | Known risks, mitigations, and items to verify in Phase 0 |
