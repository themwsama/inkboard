# Implementing the design system in the app

This is the guide for an agent (Claude Code, Codex) building Inkboard's UI. Follow it with the plan in [docs/](../docs/): the docs decide **what** each control does, this folder decides **how it looks and moves**. Match the previews pixel for pixel, but build with the stack in [docs/02-architecture.md §3](../docs/02-architecture.md) (React 19, TypeScript, plain CSS with custom properties and CSS modules, tldraw, TipTap, Zustand).

## 0. Look first

1. Open `design-system/previews/index.html` in a browser. Toggle dark mode. Each card links to a standalone page (`previews/<Name>.html`).
2. Read `design-system/README.md` (the brand book) and the `components/<Name>/README.md` of whatever you are building.
3. The props of every reference component are in `components/index.d.ts`. The reference source is `components/src/index.jsx`; the styles are `components/bundle.css`.

The reference components are **visual references with demo state** (they keep their own `useState` so the previews are clickable). In the app, the same markup and class names become **controlled** components driven by the Zustand stores and the tldraw editor.

## 1. Tokens (do this first)

- Copy `design-system/tokens.css` to `src/app/tokens.css` (the path [docs/02 §4](../docs/02-architecture.md) reserves) and import it once in `src/main.tsx`. Never edit it by hand: change `tokens.json`, run `node design-system/scripts/build.mjs`, copy again.
- Theme: `tokens.css` follows `prefers-color-scheme` when `<html>` has no `data-theme`, but `bundle.css` has a few `[data-theme="dark"]` rules. So set `document.documentElement.dataset.theme` to `light` or `dark` from `matchMedia('(prefers-color-scheme: dark)')`, and update it on `change`, so the chrome follows macOS appearance.
- Every visual value in app CSS is a `var(--token)`. No hex, px shadows or durations as literals. The only exceptions are the **required functional values** from the spec (sheet 816 × 1056, margins 96/96/96/64, 16px rule pitch, 13/16, 26/32 and 17/32 type, resize minimums, the 40px chain gap, the 24px duplicate offset, the 28px cascade). They live in `src/app/constants.ts`, not in tokens.
- Token names the spec already uses exist with exactly those names: `--sheet-rule`, `--font-sheet-sans`, `--font-sheet-serif`, `--font-sheet-hand`.
- Stored documents name colors, never values: ink `black | red | blue | green | orange` → `--ink-<name>`; highlights `yellow | green | blue | pink` → `--hl-<name>`; board `bg-1 … bg-5` → `--bg-N`.

## 2. Fonts and icons

- Fonts: copy `design-system/fonts/*.woff2` and `OFL.txt` to `src-tauri/resources/fonts/` (or `src/assets/fonts/` if Vite serves them). Fix the `@font-face` `url()`s at the end of your copied `tokens.css` to the new path. Chrome uses the system face (`--font-ui`); Caveat is only for `--font-doodle` and `--font-sheet-hand`.
- Icons: port `components/src/icons.js` to `src/ui/icons.ts` and the `Icon` component to `src/ui/Icon.tsx` (an inline SVG, 24 viewBox, `stroke="currentColor"`, width 1.75, round caps and joins). Do not swap in another icon library. The SVG files in `assets/icons/` are the same glyphs for anything outside React.
- Logo: the `Logo` component for the sidebar footer; `assets/logos/inkboard-app-icon.svg` is the source for the macOS app icon (render it to the `.icns` sizes Tauri needs).

## 3. Where each component goes

Shared primitives go in a new `src/ui/` folder (an addition to the layout in docs/02 §4; it holds only presentational pieces). Everything else lands where the architecture already puts it.

| Reference component | Target | Notes |
|---|---|---|
| `Icon`, `Logo`, `Scribble`, `Kbd`, `Button`, `IconButton`, `Tooltip`, `Toggle`, `Checkbox`, `Dialog`, `Toast` | `src/ui/` | Presentational, used everywhere |
| `TitleBar`, `SaveIndicator` | `src/shell/` | Overlay title bar; keep space for the native traffic lights (don't draw them; the reference only fakes them) |
| `Sidebar`, `InkboardSwitcher`, `TabList`, `TabItem` | `src/shell/Sidebar.tsx`, `WorkspaceSwitcher.tsx`, `TabList.tsx` | Tab right-click menu reuses the `ContextMenu` look in `TabContextMenu.tsx` |
| `SettingsModal`, `BoardPresetPicker`, `KeyRecorder` | `src/shell/settings/` (`SettingsModal`, `BoardPane`, `KeyboardPane`; General is the toggles list) | |
| `Toolbar`, `ToolButton`, `ColorSwatches` | `src/canvas/Toolbar.tsx` | Tool keys come from `keymap.ts` (remappable); Import video only when `youtubeImport` is on |
| `ShapePicker` | `src/canvas/ShapePicker.tsx` | The only popover in the toolbar |
| `ZoomControl` | `src/canvas/ZoomControl.tsx` | Bottom-left, `--space-4` inset |
| `ChatReopenButton` | `src/canvas/RobotButton.tsx` | Shown where the chat panel was |
| `ContextMenu` | `src/canvas/ContextMenu.tsx` | Item and canvas menus |
| `BoardBackground` | `src/canvas/background.tsx` | Draw the pattern in page space: set `background-size` to `20px × zoom` and `background-position` from the camera `x, y` |
| `Sheet` | `src/shapes/sheet/SheetShapeUtil.tsx` + `sheet.css` | The `.ib-sheet` styles are the `.paper` div from docs/04 §3.1; keep the `transform: scale(w/816)` model; selection outline and handles come from tldraw, styled with `--selection` |
| `FileCard` | `src/shapes/filecard/FileCardShapeUtil.tsx` | |
| `DocumentView` | `src/shapes/document/` (`DocumentShapeUtil.tsx`, `DocumentView.tsx`, `DocBar.tsx`, `document.css`) | Pages are drawn by pdf.js on canvases; the reference draws sketch pages instead |
| `MissingFile` | `src/shapes/missing/MissingFilePlaceholder.tsx` | Compact layout below 160 × 64 |
| `DropZone` | overlay rendered by `src/canvas/dropFiles.ts` | |
| `FormatBar` | `src/richtext/FormatBar.tsx` | Wire buttons to the TipTap commands |
| `ChatPanel`, `Bubble`, `SystemLine`, `TypingIndicator`, `Suggestions`, `ContextChips`, `Composer`, `AgentPicker` | `src/chat/` (`ChatPanel.tsx`, `Bubble.tsx`, `Composer.tsx`, `AgentPicker.tsx`) | Only when the `chat` feature is on |
| `ImportDialog`, `StepList` | `src/importVideo/ImportDialog.tsx` | Steps are driven by `importStore` |
| `AppWindow` | `src/app/App.tsx` + `layout.css` | Grid: sidebar \| canvas \| chat. Panels collapse by animating width (`--dur-slow`, `--ease-in-out`) |

## 4. Styles

- `components/bundle.css` is one file for the previews. In the app, split it per component into CSS modules next to each component (`Toolbar.module.css`, …), keeping the rules as they are. Put the shared `@keyframes`, the focus-ring rule and the `prefers-reduced-motion` block in `src/app/motion.css`, imported once after `tokens.css`.
- Keep the class structure (`.is-active`, `.is-open`, …) or the CSS-module equivalent, so state changes trigger the same transitions.
- The body styles and the `.ib-demo*` helpers at the top of `bundle.css` are only for previews. Don't port them.

## 5. tldraw integration

- Hide tldraw's own UI (`uiOverrides.ts`); Inkboard's toolbar, menus and zoom control replace it.
- Ink colors: at startup read `--ink-black` … `--ink-orange` with `getComputedStyle(document.documentElement)` and override `DefaultColorThemePalette` for both tldraw themes with those values (docs/04 §1). Use the same values in light and dark, because paper is the same in both themes.
- Selection: set tldraw's selection and handle colors to `--selection`, marquee fill to `--selection-fill`.
- The new-sheet drop-in (`ib-rise`) runs on the sheet container when it is created, never on the scaled `.paper` element. An animation that ends at `transform: none` would wipe out the scale.

## 6. Motion rules

- Curves and durations only from tokens: `--dur-tap`, `--dur-fast`, `--dur-base`, `--dur-slow` (max 280ms); `--ease-out`, `--ease-spring`, `--ease-in-out`. Nothing over 300ms (spec D32).
- Signature interactions to reproduce exactly (see `bundle.css`): tool press squash and spring back, icon wiggle and `Scribble` draw-in on activation; swatch pop plus hand-drawn ring; tab marker swash; drawn checkmarks (`stroke-dasharray: 1` with `pathLength="1"`); menu rows cascading 14ms apart; toast rise; typing dots.
- To re-run an animation on each activation, change the element's `key` (as `ToolButton` does).
- `prefers-reduced-motion: reduce` keeps only short fades. Keep that block.

## 7. Done means

- [ ] Each built component matches `previews/<Name>.html` in light **and** dark (screenshot both and compare).
- [ ] `grep` finds no hex colors or literal durations in `src/**/*.css` outside `tokens.css`.
- [ ] Every control has a visible `:focus-visible` ring (`--focus`, 2px, offset 2px).
- [ ] Text pairs hold 4.5:1 (the token `usage` notes in `tokens.json` name the surfaces each text color is meant for).
- [ ] Reduced motion leaves no movement except fades.
- [ ] Copy matches the spec's required wording.

## 8. Changing the design

Edit `tokens.json` or `components/src/` and `components/bundle.css` here, then run:

```sh
npm i -D esbuild@0.24.0   # once, only for rebuilding the bundle
node design-system/scripts/build.mjs
```

That regenerates `tokens.css` and `components/bundle.js`. Then copy `tokens.css` into `src/app/` again. The previews pick up the changes on reload.

The design system was authored in Claude as a hosted Design System artifact. This folder is the copy agents should use.
