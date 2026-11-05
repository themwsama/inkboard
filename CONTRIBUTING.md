# Contributing to Inkboard

Inkboard is a personal project with one maintainer. Contributions are welcome, but the plan in [docs/](README.md#plan) decides behavior, so read the relevant document before changing it.

## Setup

Requirements are listed in the [README](README.md#requirements). Then:

```sh
corepack enable
pnpm install --frozen-lockfile
cargo install cargo-nextest --locked   # needed for pnpm test and pnpm test:rust
./scripts/fetch-sidecars.sh            # sidecar binaries, needed before a build (docs/08 §4)
```

The repo's `rust-toolchain.toml` pins the channel to `stable` with `clippy` and `rustfmt`. Rustup installs it on the first `cargo` call inside the repo, so the same toolchain is used locally and in CI. The channel is not pinned to a version. The minimum supported version is `rust-version = "1.85"` in `src-tauri/Cargo.toml`.

## The gate

Before you open a PR, these must pass:

```sh
pnpm test                                          # the fast tier, from the repo root
cd src-tauri
cargo fmt --check
cargo clippy --all-targets -- -D warnings
```

`pnpm test` runs the fast tier defined in `scripts/test-fast.mjs`. It runs in two phases:

1. In parallel: the UI checks (ESLint with zero warnings, the CSS literal check, `prettier --check`, `tsc --noEmit`, and Vitest with coverage), the Rust suite (`cargo nextest`, minus the `perf_links` test), and the Playwright E2E projects `chromium` and the feature-flag projects.
2. Alone, so it does not skew timings: the `perf_links` Rust test and the Playwright `perf` project.

The target run time is 5 minutes and the hard cap is 8 minutes. If a phase fails, the later phase does not run.

## Design rules

These come from [CLAUDE.md](CLAUDE.md) and the [design system](design-system/README.md):

- Do not hard-code colors, shadows, radii, spacing, durations or easings. Use the CSS custom properties in `src/app/tokens.css`. The CSS literal check in `pnpm lint` enforces this.
- Change token values only in `design-system/tokens.json`, then run `node design-system/scripts/build.mjs` (or `pnpm tokens`, which also copies the output into `src/app`).
- Read `design-system/IMPLEMENTATION.md` before building or styling any UI.

## Code conventions

- Keep files under about 800 lines. Split a file by responsibility before it grows past that.
- Follow `.editorconfig`, `.prettierrc.json` and `src-tauri/rustfmt.toml` (120 columns in both TypeScript and Rust).
- Write the failing test first for any module with logic, as described in [docs/09](docs/09-testing.md).

## Commits and pull requests

- Use conventional commit prefixes: `feat`, `fix`, `docs`, `test`, `chore`, `refactor`, `perf`, `ci`. Example: `fix(board): keep the newest pending save`.
- Open PRs against the latest phase branch, or against `main` when no phase branch is active.
- Fill in the [pull request template](.github/PULL_REQUEST_TEMPLATE.md). Attach screenshots for visual changes, and update the affected files in `docs/` in the same PR.

## Security

Do not report security issues in public issues or PRs. See [SECURITY.md](SECURITY.md).
