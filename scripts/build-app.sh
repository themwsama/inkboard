#!/bin/sh
# Builds Inkboard.app for Apple silicon with the tldraw license key injected at build time (08 §6, spikes/T1.md).
# Preferred: the captain's vault (av inject). Fallback: a git-ignored .env.local with VITE_TLDRAW_LICENSE_KEY.
# The key is never printed or written anywhere by this script.
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
AV='/Applications/Automic Vault.app/Contents/MacOS/av'
TARGET=aarch64-apple-darwin

# The video import's sidecars (08 §4) are bundled through a config overlay, so plain dev and test builds
# don't need them. Fetch them once when any is missing.
CONFIG=src-tauri/tauri.bundle.conf.json
cd "$ROOT"
for tool in yt-dlp deno ffmpeg ffprobe whisper-cli; do
  if [ ! -x "src-tauri/binaries/$tool-$TARGET" ]; then
    echo "Sidecar $tool is missing; fetching the sidecars (scripts/fetch-sidecars.sh)."
    sh scripts/fetch-sidecars.sh
    break
  fi
done
if [ -x "$AV" ]; then
  echo "Building with the license key from the vault (approve the access request if it appears)."
  "$AV" inject +tldraw_key -- sh -c 'VITE_TLDRAW_LICENSE_KEY="$tldraw_key" pnpm tauri build --target aarch64-apple-darwin --config src-tauri/tauri.bundle.conf.json'
elif [ -f .env.local ] && grep -q '^VITE_TLDRAW_LICENSE_KEY=.' .env.local; then
  echo "Building with the license key from .env.local."
  pnpm tauri build --target "$TARGET" --config "$CONFIG"
else
  echo "No tldraw license key: install Automic Vault or add VITE_TLDRAW_LICENSE_KEY to .env.local." >&2
  echo "Without a key the installed app hides the canvas about 5 s after launch." >&2
  exit 1
fi
echo "Built src-tauri/target/$TARGET/release/bundle/macos/Inkboard.app"
