# Sidecars

`scripts/fetch-sidecars.sh` downloads or builds the helper binaries into this folder, named
`<name>-aarch64-apple-darwin`. They are not committed.

The video import (Phase 5) runs them. `scripts/build-app.sh` fetches them when one is missing and
bundles them through `src-tauri/tauri.bundle.conf.json` (`externalBin`), so they land next to the
app's executable in `Contents/MacOS/`. Dev and test builds do not need them: the tests use the fakes
in `src-tauri/tests/bin/video/`, and a debug build finds fetched binaries here by their full name.
On first use the app copies yt-dlp to `~/Library/Application Support/Inkboard/bin/`, where
`yt-dlp -U` can update it without breaking the bundle's signature.
