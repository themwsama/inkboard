#!/bin/sh
# Installs the locally built Inkboard.app into /Applications and opens it (08 §6).
# A build copied locally carries no quarantine attribute, so Gatekeeper opens it without a warning.
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
APP="$ROOT/src-tauri/target/aarch64-apple-darwin/release/bundle/macos/Inkboard.app"
DEST=/Applications/Inkboard.app
BUNDLE_ID=app.inkboard.local
QUIT_TIMEOUT_S=10

if [ ! -d "$APP" ]; then
  echo "No build at $APP. Run scripts/build-app.sh first." >&2
  exit 1
fi

# Only ever replace an Inkboard install, never some other app that shares the name.
if [ -d "$DEST" ]; then
  existing=$(defaults read "$DEST/Contents/Info" CFBundleIdentifier 2>/dev/null || echo unknown)
  if [ "$existing" != "$BUNDLE_ID" ]; then
    echo "$DEST belongs to $existing, not $BUNDLE_ID. Leaving it alone." >&2
    exit 1
  fi
fi

echo "Quitting Inkboard if it is running."
osascript -e 'quit app "Inkboard"' >/dev/null 2>&1 || true
waited=0
while pgrep -x Inkboard >/dev/null 2>&1; do
  if [ "$waited" -ge "$QUIT_TIMEOUT_S" ]; then
    echo "Inkboard did not quit within ${QUIT_TIMEOUT_S} s. Quit it and run this again." >&2
    exit 1
  fi
  sleep 1
  waited=$((waited + 1))
done

echo "Copying to $DEST."
rm -rf "$DEST"
ditto "$APP" "$DEST"

echo "Verifying the signature."
codesign --verify --deep --strict "$DEST"

echo "Opening Inkboard."
open "$DEST"
