# Phase 0 spike code (reference only)

Throwaway code from the Phase 0 spikes, kept as a reference for Phase 1. It is not built, linted, or tested here. The results and the plan changes are in [`docs/spikes/`](../docs/spikes/README.md).

The web files come from one scratch Vite app and keep its import paths:

| Folder here | Scratch app path |
|---|---|
| `S2/sheet/` | `src/sheet/` (sheet shape, click-to-type select tool, overflow) |
| `S2/S1S2.tsx`, `S3/S3.tsx`, `S4/S4.tsx`, `T1/License.tsx`, `F2/F2.tsx` | `src/spikes/` |
| `S3/extensions.ts` | `src/richtext/extensions.ts` |
| `T1/main.tsx`, `T1/vite.config.ts`, `T1/package.json` | `src/main.tsx` and the app root |
| `*/tests/`, `*.spec.ts` | `tests/` (Playwright) |
| `F2/lib.rs`, `F2/tauri.conf.json` | `src-tauri/` |

`F1/` and `M1/` are standalone Cargo crates. `P1/p1-mem.py` samples the memory of a running spike app.
