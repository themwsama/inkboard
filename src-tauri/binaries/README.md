# Sidecars

`scripts/fetch-sidecars.sh` downloads or builds the helper binaries into this folder, named
`<name>-aarch64-apple-darwin`. They are not committed. Phase 1 bundles none of them; the video
import (Phase 5) adds them to `externalBin` in `tauri.conf.json`.
