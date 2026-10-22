#!/bin/sh
# Builds Inkboard.app for Apple silicon with the tldraw license key injected at build time (08 §6, spikes/T1.md).
# Preferred: the captain's vault (av inject). Fallback: a git-ignored .env.local with VITE_TLDRAW_LICENSE_KEY.
# The key is never printed or written anywhere by this script.
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
AV='/Applications/Automic Vault.app/Contents/MacOS/av'
TARGET=aarch64-apple-darwin

cd "$ROOT"
if [ -x "$AV" ]; then
  echo "Building with the license key from the vault (approve the access request if it appears)."
  "$AV" inject +tldraw_key -- sh -c 'VITE_TLDRAW_LICENSE_KEY="$tldraw_key" pnpm tauri build --target aarch64-apple-darwin'
elif [ -f .env.local ] && grep -q '^VITE_TLDRAW_LICENSE_KEY=.' .env.local; then
  echo "Building with the license key from .env.local."
  pnpm tauri build --target "$TARGET"
else
  echo "No tldraw license key: install Automic Vault or add VITE_TLDRAW_LICENSE_KEY to .env.local." >&2
  echo "Without a key the installed app hides the canvas about 5 s after launch." >&2
  exit 1
fi
echo "Built src-tauri/target/$TARGET/release/bundle/macos/Inkboard.app"
