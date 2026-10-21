# Inkboard design system

The visual design for Inkboard: tokens, fonts, icons, logo, and 44 reference React components with live previews. The plan in [docs/](../docs/) fixes behavior; this folder fixes looks. Where they meet, follow [docs/01-ux-spec.md §1.2](../docs/01-ux-spec.md): the spec owns behavior, copy and required metrics, this system owns every visual value.

- **Building the app from this?** Read [IMPLEMENTATION.md](IMPLEMENTATION.md) first.
- **See it:** open [previews/index.html](previews/index.html) in a browser (works from disk, light and dark).

| Path | What |
|---|---|
| `tokens.json` | Source of truth for every color (light + dark), type style, spacing, radius, shadow, size, duration and easing |
| `tokens.css` | Generated CSS custom properties from `tokens.json` — becomes `src/app/tokens.css` |
| `fonts/` | Caveat 400–700 (woff2, SIL OFL — license in `fonts/OFL.txt`) |
| `assets/icons/`, `assets/logos/` | The 34 hand-drawn icons and the logo / app icon as SVG |
| `components/src/` | Reference component source (`index.jsx`, `icons.js`) |
| `components/bundle.css` | All component styles, tokens only |
| `components/bundle.js`, `components/lib/` | Built bundle (`window.Inkboard`) and React 18 for the previews |
| `components/index.d.ts` | Props of every component |
| `components/<Name>/README.md` | Usage guidelines per component |
| `components/<Name>/preview.html`, `previews/` | Preview snippets and standalone preview pages |
| `scripts/build.mjs` | Rebuilds `tokens.css` and `components/bundle.js` |

## Brand book

Inkboard is a quiet Mac notebook on an endless canvas: lined Letter sheets you type on like a doc, with pen, shapes and arrows around them, and an agent in the side panel. The chrome is paper and ink — calm, warm, a little hand-drawn — and it comes alive only where your hand is: tools wiggle when you pick them, ink rings loop around the chosen color, a highlighter swipes behind the tab you're on.

### Principles

- **The notes are the color.** Chrome is warm neutrals and ink. Hue comes only from what the person draws or chooses: the five inks, four highlights and five board presets. The one chrome accent is `marker`, the highlighter yellow, and it marks exactly one thing per group (the active tab, the active tool's scribble).
- **One hand, lightly.** The doodle character lives in three places only: the icon set's loose strokes, the `doodle` face (Caveat) for the inkboard name and hand-written hints, and the marker swash. Never set UI labels, buttons or menus in `doodle`.
- **Alive, not busy.** Motion answers a touch and settles in under 300ms. Nothing loops except to say "waiting" (typing dots, the save pencil, a breathing drop zone, the bobbing reopen-chat robot).
- **Simple first.** One floating toolbar, no ribbons, no nested menus. Every tool shows its key.

### Voice

- Labels are short, sentence case, and use the spec's exact words: "New tab", "Add lined sheet here", "Import video", "Locate…".
- Messages are plain and specific: "Added 3 files · linked from their current location", "Switched to Codex. Same inkboard, separate conversation."
- Hand-written hints (set in `doodle-note`) can be a touch warmer and lowercase: "drop it anywhere ↴", "ask me anything about this inkboard". One per view at most.
- No emoji, no exclamation marks. Use `·` to join facts, `→` and `—` as the editor auto-formats them.

### Color

- Chrome: `surface` for the sidebar, chat and title bar; `surface-raised` for anything floating (toolbar, format bar, menus, dialogs, toasts); `surface-sunken` for inputs, hovered rows and chips. Divide regions with `line`; use `line-strong` only where a border must read (focused composer, dashed drop zone and missing-file outlines).
- Text: `ink` on every chrome surface; `ink-muted` for key hints, metadata and activity lines; `ink-faint` only for disabled controls.
- Active state: `active` fill (an alias of `ink`) with `on-active` icon — the active tool, pressed format marks, primary buttons, switches that are on.
- Accent: `marker` behind the active tab and settings section, and under the active tool; `marker-soft` behind the user's chat bubble and hovered suggestions. Text on `marker` is `ink-black` in both themes.
- Focus and selection: `focus` as a solid 2px ring with a 2px offset on every focusable control; `selection` (alias of `focus`) for canvas outlines, handles and the marquee, `selection-fill` for its tint.
- Status: `success` for finished steps and Saved; `danger` with `danger-soft` for failed steps and the Delete menu item. Each also carries an icon or word.
- Paper and ink are the same in both themes: `paper`, `sheet-rule`, `sheet-margin`, `sheet-label`, `ink-black` … `ink-orange` and `hl-yellow` … `hl-pink`. Store ink, highlight and board colors by name (`blue`, `bg-3`), never by value.
- Board: presets `bg-1` Paper (default) · `bg-2` Mist · `bg-3` Sage · `bg-4` Blush · `bg-5` Butter, each darkening with dark chrome; patterns in `board-dot` and `board-grid` on a `space-5` pitch.

### Type

- Chrome is the Mac's own face (`ui`): `ui-title` for the title bar and dialog titles, `ui-label` for rows and buttons, `ui-body` for messages and copy, `ui-small` for toasts and metadata, `ui-key` for key hints.
- The inkboard name in the sidebar switcher is `doodle-name`; empty states use `doodle-display`; captions and hints use `doodle-note`. That is all the hand face does in the chrome.
- Sheets: body `sheet-body` 13/16 on the 16px rules, `sheet-h1` 26/32 and `sheet-h2` 17/32 (two rules tall), `sheet-page` for the `Letter · N` label. A sheet's font is one of `sheet-sans`, `sheet-serif` (New York) or `sheet-hand` (Caveat, bundled from `fonts/`, OFL).

### Space, shape and depth

- Spacing steps `space-1` … `space-8`; the toolbar sits `space-4` below the canvas top, the zoom control `space-4` from the bottom-left corner.
- Radii grow with the size of the thing: `radius-xs` key hints and badges, `radius-sm` tools, rows and inputs, `radius-md` menus, cards and bubbles, `radius-lg` the toolbar, format bar and toasts, `radius-xl` dialogs, `radius-pill` swatches, chips, toggles and the zoom control.
- Depth: `shadow-float` for chrome over the canvas, `shadow-pop` for menus and dialogs, `shadow-paper` for a sheet at rest, `shadow-lift` while a sheet or card is hovered or dragged. Chrome regions themselves are flat, divided by `line`.
- Regions: `sidebar-width`, `chat-width`, `titlebar-height`; tool hit area `tool-size`, ink dot `swatch-size`. The window never goes below 900 × 600.

### Motion

- Durations: `dur-tap` for the press squash, `dur-fast` for hover and fades, `dur-base` for menus, swatches and tool wiggles, `dur-slow` for panels, dialogs, tab switches and strokes drawing in. Nothing exceeds 300ms.
- Curves: `ease-out` for arrivals, `ease-spring` (a small overshoot) for anything the hand just touched — tools, swatches, toasts, new sheets — and `ease-in-out` for strokes drawing in and panel widths.
- Signature moves: a pressed tool squashes to 88% and springs back, its icon wiggles once and a marker `Scribble` draws beneath; the chosen ink dot pops and a hand-drawn ring loops around it; the active tab's swash swipes in from the left; checks and the Saved tick draw themselves; menu rows cascade in 14ms apart.
- With `prefers-reduced-motion` every transform drops and only short fades remain (the styles do this for you).

### Iconography

- Use Inkboard's own set (`Inkboard.ICONS`, or the SVGs in `assets/icons/`): 24px grid, 1.75 stroke, round caps and joins, no fills, drawn slightly loose. 20px in the toolbar, 16px in menus and buttons.
- Icons take `currentColor`; the SVG files are drawn in `ink-black` for use outside CSS.
- No emoji in the interface. Format marks (B I U S) are letters, not icons.

### Logo

- The mark is one continuous ink loop with a `marker` dot; the wordmark is "inkboard", lowercase, set in `doodle` 600. Use `Inkboard.Logo` or `assets/logos/inkboard-mark.svg`; the app icon is `assets/logos/inkboard-app-icon.svg` (ruled paper, blue ink loop).
- In the app it appears once, small, in the sidebar footer in `ink-muted`.

### Using the components

`components/bundle.js` defines `window.Inkboard` and expects React 18 on the page; `components/bundle.css` styles everything from the tokens. The window is composed as `AppWindow` shows: `TitleBar` over `Sidebar` | canvas (`BoardBackground` with `Toolbar` top-center, `Sheet`s, `ZoomControl` bottom-left, `ChatReopenButton` when chat is hidden) | `ChatPanel`. Components render state they are given (or keep their own for the demo); the app owns the data, the shortcuts and the canvas engine.

### Origin

The plan in this repository has no styles or component code yet. Required values (sheet metrics and type, the counts and names of inks, highlights and board presets, copy, keys) come from [docs/01-ux-spec.md](../docs/01-ux-spec.md) and [docs/04-canvas-and-editor.md](../docs/04-canvas-and-editor.md). Every other value, the icon set, the logo and the reference components were designed for this system.
