# 08 · Mac setup, build, distribution

Everything here works **without an Apple Developer account**. The app is built on the same Mac that runs it, ad-hoc signed, and copied to `/Applications`.

## 1. One-time machine setup

```sh
# 1. Xcode Command Line Tools (compiler, linker, codesign)
xcode-select --install

# 2. Homebrew (if missing): https://brew.sh
# 3. Node 22 LTS + pnpm
brew install node@22 && corepack enable && corepack prepare pnpm@latest --activate

# 4. Rust (stable) with the Apple Silicon target
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
rustup target add aarch64-apple-darwin      # add x86_64-apple-darwin only if an Intel build is wanted

# 5. Build tools for whisper.cpp
brew install cmake

# 6. Agent CLIs (already present on the target Mac: Claude Code 2.1.x, codex-cli 0.163.x)
npm i -g @anthropic-ai/claude-code @openai/codex
claude            # log in once
codex login       # log in once
```

## 2. Project bootstrap (Phase 1 first commit)

```sh
pnpm create tauri-app@latest inkboard -- --template react-ts --manager pnpm
cd inkboard
pnpm add tldraw@5.5.2 @tldraw/assets@5.5.2 @tiptap/core @tiptap/react @tiptap/pm @tiptap/starter-kit \
  @tiptap/extension-text-style @tiptap/extension-highlight @tiptap/extension-list \
  @tiptap/extension-text-align zustand elkjs pdf-lib
pnpm add -D vitest @testing-library/react @playwright/test typescript eslint prettier
pnpm tauri add shell && pnpm tauri add dialog && pnpm tauri add fs && pnpm tauri add opener \
  && pnpm tauri add window-state && pnpm tauri add single-instance && pnpm tauri add clipboard-manager
cd src-tauri && cargo add tokio --features full && cargo add serde --features derive \
  && cargo add serde_json thiserror anyhow notify notify-debouncer-full sha2 uuid chrono \
  && cargo add rusqlite --features bundled && cargo add trash pdf-extract image schemars \
  && cargo add axum subtle && cargo add rmcp --features server,macros,transport-streamable-http-server \
  && cargo add specta tauri-specta --features derive \
  && cargo add objc2 objc2-foundation libc \
  && cargo add --dev rstest dhat
cargo install cargo-nextest --locked
```

Pin every version in the first commit. Use `pnpm-lock.yaml`, `Cargo.lock`, and exact versions in `package.json`.

The tldraw version must match its TipTap major. Install the TipTap packages at the versions tldraw lists as dependencies (`npm view tldraw dependencies`), not newer ones, so there is a single TipTap copy. tldraw 5.5.2 asks for `@tiptap/*` `^3.12.1`; Phase 0 ran TipTap 3.32.0 with it ([S3](spikes/S3.md)). TipTap 3 moved `TaskList` and `TaskItem` into `extension-list`, `Color` and `FontSize` into `extension-text-style`, and `Underline` and `Link` into `starter-kit`.

**Vite config** ([T1](spikes/T1.md)):

- `build.assetsInlineLimit: 0`. tldraw `fetch()`es its self-hosted assets, and the CSP's `connect-src` does not allow inlined `data:` URLs.
- `optimizeDeps.exclude: ['@tldraw/assets']`. The dev pre-bundler cannot follow the `?url` imports in `@tldraw/assets/imports.vite`.

## 3. `tauri.conf.json` essentials

```json
{
  "productName": "Inkboard",
  "identifier": "app.inkboard.local",
  "build": { "frontendDist": "../dist", "devUrl": "http://localhost:1420",
             "beforeDevCommand": "pnpm dev", "beforeBuildCommand": "pnpm build" },
  "app": {
    "windows": [{ "title": "Inkboard", "width": 1280, "height": 800, "minWidth": 900, "minHeight": 600,
                  "titleBarStyle": "Overlay", "hiddenTitle": true, "dragDropEnabled": true }],
    "security": {
      "csp": "default-src 'self'; img-src 'self' asset: http://asset.localhost inklink: blob: data: https://i.ytimg.com; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self' ipc: http://ipc.localhost",
      "assetProtocol": { "enable": true, "scope": ["$HOME/Notes/**"] }
    }
  },
  "bundle": {
    "active": true,
    "targets": ["app", "dmg"],
    "category": "Productivity",
    "icon": ["icons/icon.icns"],
    "resources": ["resources/**/*"],
    "externalBin": ["binaries/yt-dlp", "binaries/deno", "binaries/ffmpeg", "binaries/ffprobe", "binaries/whisper-cli"],
    "macOS": { "minimumSystemVersion": "13.0", "signingIdentity": "-", "hardenedRuntime": false }
  }
}
```

**Notes:**

- `externalBin` entries are resolved as `binaries/<name>-aarch64-apple-darwin`. Tauri appends the target triple, so the files must be named that way.
- The asset protocol scope is updated at runtime with `app.asset_protocol_scope().allow_directory(root, true)` when the root folder changes, because the static scope above is only the default. It covers generated files only.
- Linked files elsewhere on the Mac are **not** added to the asset scope. The core registers the `inklink` scheme with `register_asynchronous_uri_scheme_protocol` and serves only resolved links that have an entry in `links.json` and pass the entry checks (absolute path, regular file, at most 200 MB). `links.json` is untrusted workspace content, so this is not a sandbox; the accepted risk is stated in [02 §8](02-architecture.md).
- `connect-src 'self'` lets tldraw fetch its self-hosted translations. Phase 0 verified this CSP, without the `i.ytimg.com` thumbnail source, in a production bundle ([F2](spikes/F2.md), [T1](spikes/T1.md)). tldraw's license tracking pixel on `cdn.tldraw.com` is blocked by it, which does not affect the license check.
- `signingIdentity: "-"` asks Tauri to **ad-hoc sign** the bundle. Apple Silicon requires every executable to be signed at least ad-hoc, and the Rust linker already ad-hoc signs sidecars built locally.
- **Hardened runtime is off.** It is only required for notarization, which is not used.

## 4. Sidecars (`scripts/fetch-sidecars.sh`)

The script downloads or builds each binary, verifies its SHA-256 against values stored in the script, renames it to `<name>-aarch64-apple-darwin`, `chmod +x`es it, and ad-hoc signs it with `codesign -s - -f <file>`. Run it once before the first build, and again when bumping versions.

| Binary | Source |
|---|---|
| yt-dlp | GitHub release `yt-dlp_macos` (universal) |
| deno | GitHub release `deno-aarch64-apple-darwin.zip` |
| ffmpeg, ffprobe | Martin Riedl's static arm64 build of ffmpeg 9.0.2 (`ffmpeg.martin-riedl.de`); it links only system frameworks. The URL and hashes are in the script |
| whisper-cli | Built from a pinned whisper.cpp tag with `-DGGML_METAL=ON -DGGML_METAL_EMBED_LIBRARY=ON -DBUILD_SHARED_LIBS=OFF` |

The binaries are **not committed** to git: `src-tauri/binaries/` is git-ignored except for a `README.md`.

## 5. Develop

```sh
./scripts/fetch-sidecars.sh
pnpm tauri dev          # hot-reload UI + Rust rebuild
pnpm test               # fast tier: everything required for every change (09 §5.4)
pnpm test:soak          # soak tier: on demand and before every release
pnpm e2e                # playwright only
pnpm e2e:flags          # feature-flag smoke, one project per flag state
```

**Feature flag defaults** live in `config/features.json`. `build.rs` validates it and embeds it in the core; Vite imports the same file. A local build can change a default by editing that file; a user changes flags in Settings → General ([09 §4](09-testing.md)).

`INKBOARD_ROOT=/tmp/inkboard-dev pnpm tauri dev` uses a throwaway notes folder during development.

## 6. Build and install (no Apple Developer account)

```sh
'/Applications/Automic Vault.app/Contents/MacOS/av' inject +tldraw_key -- \
  sh -c 'VITE_TLDRAW_LICENSE_KEY="$tldraw_key" pnpm tauri build --target aarch64-apple-darwin'
# output:
#   src-tauri/target/aarch64-apple-darwin/release/bundle/macos/Inkboard.app
#   src-tauri/target/aarch64-apple-darwin/release/bundle/dmg/Inkboard_<ver>_aarch64.dmg
./scripts/install-local.sh
```

**tldraw license key** ([T1](spikes/T1.md)). The UI reads `import.meta.env.VITE_TLDRAW_LICENSE_KEY` and passes it to `<Tldraw licenseKey>`. Vite inlines it into the bundle at build time, so the key must be present when building:

- **CI:** `VITE_TLDRAW_LICENSE_KEY` already set in the environment. `scripts/build-app.sh` uses it first (§9).
- **Preferred locally:** the captain's vault. `av inject +tldraw_key` exposes the secret `tldraw_key` as `$tldraw_key` to the one command it wraps, which maps it to `VITE_TLDRAW_LICENSE_KEY` (above). The vault asks the captain to approve each access, so run the build in the foreground.
- **Fallback:** a git-ignored `.env.local` in the project root with `VITE_TLDRAW_LICENSE_KEY=<key>`, then a plain `pnpm tauri build --target aarch64-apple-darwin`. A variable already set in the environment takes precedence over the file.
- Never commit the key, `.env.local`, or a built bundle, and never print the key in logs. Without a valid key, a production build shows the canvas for about 5 s and then tldraw hides it.

`scripts/install-local.sh` does the following:

1. Quits a running Inkboard (`osascript -e 'quit app "Inkboard"'`).
2. Copies `Inkboard.app` to `/Applications` with `ditto`.
3. Verifies the signature with `codesign --verify --deep --strict /Applications/Inkboard.app`.
4. Opens the app.

**Gatekeeper:**

- An app built and copied locally carries **no quarantine attribute**, so it opens normally with no warning.
- If the `.dmg` is ever downloaded or AirDropped to another Mac, the first open needs right-click → Open (or System Settings → Privacy & Security → Open Anyway). Alternatively run `xattr -dr com.apple.quarantine /Applications/Inkboard.app`.

**Updates:** rebuild and re-run `install-local.sh`. User data lives outside the bundle, so nothing is lost.

## 7. Permissions the app touches

| Resource | How |
|---|---|
| Notes folder under `~` | Normal file access (not sandboxed; the App Sandbox is off for local builds) |
| Files the user links from elsewhere | Read-only, through stored bookmarks. Because the app is not sandboxed, plain bookmarks work and no security-scoped access is needed. Files on removable drives are reported `offline` while unmounted |
| iCloud Drive root | Works if chosen as the root folder. Files may download lazily, so the watcher handles late appearances |
| Network | yt-dlp, the whisper model download, and the agents' own traffic |
| Microphone and camera | Never used |
| Automation | Only `osascript` in the install script, not in the app |

## 8. Logs and diagnostics

- **Rust:** the `tracing` crate writes to `~/Library/Logs/Inkboard/inkboard.log` at `info` level, or `debug` with `INKBOARD_LOG=debug`.
- **UI:** errors are forwarded to the core log through `console` capture.
- **Help → Reveal Logs** opens the folder in Finder.
- **Help → Diagnostics** copies the app version, macOS version, sidecar versions, agent CLI versions, the effective feature flags, and the root folder path (no content) to the clipboard.
- **Perf build:** `INKBOARD_PERF=1` enables memory sampling to `~/Library/Logs/Inkboard/perf.jsonl` and the scripted scenarios used by the soak tier ([09 §5](09-testing.md)). It is off in normal builds.

## 9. CI and releases

**CI** (`.github/workflows/ci.yml`) runs on every pull request and push to `main`. `lint`, `typecheck`, `unit` and `e2e` run on `ubuntu-latest`: the E2E specs drive Chromium against the fake core, so they need no Mac. `unit` is Vitest with the 80 % line gate; it writes a coverage table to the job summary and uploads `coverage/` as an artifact. `rust` runs on `macos-latest` with `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings` and `cargo nextest run`, because the watcher, trash, `hdiutil` and Tauri shell code only builds there. Only `main` saves the Rust cache. The final `ci-ok` job fails if any other job failed or was cancelled.

`docs.yml` (Markdown lint and offline link check) has no path filter on purpose: it is cheap, and a filtered workflow leaves a required check pending on pull requests that do not touch docs.

**Branch protection** (suggested for `main`): require pull requests, and require the checks `ci-ok` and `docs / check`. Do not require the individual CI jobs.

**Releases** (`.github/workflows/release.yml`): set the same version in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`, commit, and push a tag `vX.Y.Z`. The workflow runs on `macos-14`, fails if the tag differs from those three versions, runs `scripts/build-app.sh`, and publishes `Inkboard-vX.Y.Z-arm64.zip` and its `.sha256` as a release with generated notes and the Gatekeeper instructions from §6. The build is unsigned. Running the workflow by hand on a branch is a dry run that keeps the zip as an artifact.

The repository needs the Actions secret **`TLDRAW_LICENSE_KEY`**. The workflow passes it to `scripts/build-app.sh` as `VITE_TLDRAW_LICENSE_KEY`, which the script uses before the vault and `.env.local`. It is never printed.
