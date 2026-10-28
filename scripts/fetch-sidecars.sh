#!/bin/sh
# Downloads or builds the helper binaries for the video import into src-tauri/binaries/ (08 §4).
# Each download is checked against the SHA-256 below, renamed <name>-aarch64-apple-darwin and signed ad hoc.
# Run once before the first build and again after bumping a version. scripts/build-app.sh runs it when one is
# missing and bundles them through src-tauri/tauri.bundle.conf.json.
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
OUT="$ROOT/src-tauri/binaries"
TRIPLE=aarch64-apple-darwin

# yt-dlp and deno: spikes/V1.md. whisper.cpp: spikes/V2.md. ffmpeg: Martin Riedl's static arm64 builds.
YTDLP_URL=https://github.com/yt-dlp/yt-dlp/releases/download/2026.08.19/yt-dlp_macos
YTDLP_SHA256=0f192b7ec147ab6288885d6351d9ab67367640029b4377576ef46dd79cf7b202
DENO_URL=https://github.com/denoland/deno/releases/download/v2.9.7/deno-aarch64-apple-darwin.zip
DENO_SHA256=5cd46d6268f6f78f5d88bdc7159d20bd44cdaa4b3303474839f87ec6fe7ae25c
FFMPEG_BASE=https://ffmpeg.martin-riedl.de/download/macos/arm64/1789931890_9.0.2
FFMPEG_SHA256=c8ed4c4e6978a03c485edbfe4e0a5dc2380f8a30bba5150531b31b094492d924
FFPROBE_SHA256=fcbe839537485eaee7a7a8bc5cbc0f90d53617e80943e8a5b2e31cb851197ea6
WHISPER_REPO=https://github.com/ggml-org/whisper.cpp.git
WHISPER_TAG=v1.9.5
WHISPER_COMMIT=d1be6fde11ac6e0407606b4e42fe72d34add8037

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$OUT"

fetch() { # url sha256 dest
  curl -fsSL --retry 3 -o "$3" "$1"
  actual=$(shasum -a 256 "$3" | cut -d' ' -f1)
  if [ "$actual" != "$2" ]; then
    echo "SHA-256 mismatch for $1: expected $2, got $actual" >&2
    exit 1
  fi
}

install_bin() { # source name
  dest="$OUT/$2-$TRIPLE"
  cp "$1" "$dest"
  chmod +x "$dest"
  codesign -s - -f "$dest" 2>/dev/null
  echo "  $2-$TRIPLE"
}

echo "Fetching sidecars into $OUT"

fetch "$YTDLP_URL" "$YTDLP_SHA256" "$WORK/yt-dlp"
install_bin "$WORK/yt-dlp" yt-dlp

fetch "$DENO_URL" "$DENO_SHA256" "$WORK/deno.zip"
unzip -q -o "$WORK/deno.zip" -d "$WORK/deno"
install_bin "$WORK/deno/deno" deno

for tool in ffmpeg ffprobe; do
  if [ "$tool" = ffmpeg ]; then sha=$FFMPEG_SHA256; else sha=$FFPROBE_SHA256; fi
  fetch "$FFMPEG_BASE/$tool.zip" "$sha" "$WORK/$tool.zip"
  unzip -q -o "$WORK/$tool.zip" -d "$WORK/$tool"
  install_bin "$WORK/$tool/$tool" "$tool"
done

if ! command -v cmake >/dev/null 2>&1; then
  echo "whisper-cli needs CMake: brew install cmake" >&2
  exit 1
fi
git clone -q --depth 1 --branch "$WHISPER_TAG" "$WHISPER_REPO" "$WORK/whisper" 2>/dev/null
commit=$(git -C "$WORK/whisper" rev-parse HEAD)
if [ "$commit" != "$WHISPER_COMMIT" ]; then
  echo "whisper.cpp $WHISPER_TAG is $commit, expected $WHISPER_COMMIT" >&2
  exit 1
fi
# Static and with the Metal shaders embedded, so the binary carries no dylibs (spikes/V2.md).
cmake -S "$WORK/whisper" -B "$WORK/whisper/build" -DGGML_METAL=ON -DGGML_METAL_EMBED_LIBRARY=ON \
  -DBUILD_SHARED_LIBS=OFF -DCMAKE_BUILD_TYPE=Release >/dev/null
cmake --build "$WORK/whisper/build" -j --config Release --target whisper-cli >/dev/null
install_bin "$WORK/whisper/build/bin/whisper-cli" whisper-cli

echo "Done."
