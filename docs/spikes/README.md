# Phase 0 spike results

Results of the Phase 0 spikes in [10 · Roadmap](../10-roadmap.md), run on the target Mac (macOS 26.5.2, arm64, Apple M4) on 2026-10-21. Every spike is green or green with a recorded plan change, and the affected plan docs are updated in the same change. Reference code that is worth reading in Phase 1 is kept under [`spikes/`](../../spikes/README.md). It is throwaway code and is not built.

| ID | Spike | Result | Note |
|---|---|---|---|
| S1 | Click-to-type on a custom tldraw 5.x shape | Green, plan changed (caret by `posAtCoords`, focus guard, `getIndicatorPath`) | [S1](S1.md) |
| S2 | Sheet overflow with TipTap | Green, plan changed (line-level split, `canCull` off, caret handoff, latency metric) | [S2](S2.md) |
| S3 | tldraw rich-text extension hook | Green, plan changed (TipTap 3 package names) | [S3](S3.md) |
| S4 | Cross-store paste | Green, plan changed (`asset://link/<linkId>` source, `tldraw` paste handler) | [S4](S4.md) |
| T1 | tldraw license | Green. The vault key is an evaluation key that expires 2026-11-04; the hobby key is still pending | [T1](T1.md) |
| A1 | Claude Code CLI | Green. The argv works as planned; fixture recorded | [A1](A1.md) |
| A2 | Codex CLI | Green, plan changed (MCP tool approval mode, `exec resume` flags). No bridge needed | [A2](A2.md) |
| M1 | rmcp streamable HTTP | Green. Reached from both CLIs | [M1](M1.md) |
| V1 | yt-dlp + deno | Green, plan changed (caption file choice, avc1 480p selector) | [V1](V1.md) |
| V2 | whisper.cpp Metal build | Green. A 60 s clip takes 5.9 s cold and 1.4 s warm | [V2](V2.md) |
| F1 | File links from Rust | Green with fallback: an atomic save changes the file id, so the last known path covers it | [F1](F1.md) |
| F2 | `inklink://` scheme | Green | [F2](F2.md) |
| P1 | Memory measurement | Green, plan changed (core budget uses `phys_footprint`, not RSS) | [P1](P1.md) |

Recorded agent streams for parser tests are in [`fixtures/`](fixtures/). Tokens, session ids, local paths, and local setup are redacted.

## Open items for the captain

- **tldraw key.** The key in the vault (`tldraw_key`) is an evaluation license that expires on 2026-11-04. After that date the production canvas is hidden. The hobby (non-commercial) key must replace it before then ([T1](T1.md)).
- **Tracking files across atomic saves.** Setting the `UF_TRACKED` flag on a linked file would let its bookmark follow a file that an app saved atomically and that the user then moved. It changes the original's file flags, which the read-only rule in [02 §8](../02-architecture.md#8-security-model) does not allow today. The default is to leave originals untouched ([F1](F1.md), [11 Q9](../11-risks-and-open-questions.md#open-questions-to-settle-during-phase-0-defaults-chosen)).
