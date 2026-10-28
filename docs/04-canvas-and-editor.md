# 04 · Canvas and editor

## 1. Mounting tldraw

```tsx
<Tldraw
  key={tabId}
  store={store}                       // from storeCache: createTLStore({ shapeUtils, bindingUtils, assets: inkAssetStore }) + loadSnapshot
  licenseKey={TLDRAW_LICENSE_KEY}     // import.meta.env.VITE_TLDRAW_LICENSE_KEY, set at build time (spikes/T1.md)
  assetUrls={getAssetUrlsByImport()}  // self-hosted fonts, icons, translations from @tldraw/assets/imports.vite
  shapeUtils={customShapeUtils}       // SheetShapeUtil, FileCardShapeUtil, InkImageShapeUtil (replaces image)
  overrides={uiOverrides(keymap)}     // tool kbd shortcuts, action shortcuts
  components={{
    Background: BoardBackground,      // color + dots/grid/plain from workspace.json
    Grid: null,
    ...hiddenDefaultUi,               // hide stock toolbar, menus, style panel, page menu, nav panel
  }}
  textOptions={{ tipTapConfig: { extensions: inkboardExtensions } }}  // rich text for text shapes
  cameraOptions={{ zoomSteps: [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4], wheelBehavior: 'pan' }}
  onMount={onEditorMount}
/>
```

Phase 0 checked these props against tldraw 5.5.2 ([S1](spikes/S1.md), [S3](spikes/S3.md), [S4](spikes/S4.md), [T1](spikes/T1.md)). With a `store` prop, tldraw ignores `<Tldraw assets>`, so the asset store goes to `createTLStore`. The custom select tool is passed through the `tools` prop (§3.2). `assetUrls` needs `build.assetsInlineLimit: 0` in the Vite config, and the dev server needs `optimizeDeps.exclude: ['@tldraw/assets']` ([08 §2](08-mac-setup-build-distribution.md#2-project-bootstrap-phase-1-first-commit)).

### `onEditorMount`

- `editor.user.updateUserPreferences({ isSnapMode: true })` turns on snapping to other items.
- Set the default style for new shapes: `editor.setStyleForNextShapes(DefaultColorStyle, 'black')`. Map Inkboard's 5 ink colors to tldraw colors: black, red, blue, green, orange. Documents store only these names. Override `DefaultColorThemePalette` once at startup with the values from the design-system tokens, so a palette change never touches stored data.
- Restore the camera saved in the tab, otherwise zoom to fit the first sheet at 100 %.
- Register `editor.sideEffects` handlers for sheet chains (§3.5) and for selection context (chat chips).

### Navigation

- tldraw already does pinch zoom, two-finger pan, and space + drag, and it shows no scroll bars.
- `wheelBehavior: 'pan'` makes a two-finger scroll pan. Pinch (ctrl + wheel) zooms.
- Clamp zoom to 0.25–4 through `cameraOptions.zoomSteps` and constraints.
- `ZoomControl.tsx` calls `editor.zoomIn()`, `editor.zoomOut()`, and `editor.resetZoom()`. It shows `Math.round(editor.getZoomLevel() * 100)`.

### Hidden stock UI

Inkboard renders its own minimal chrome (`Toolbar`, `ZoomControl`, `ContextMenu`, `FormatBar`) using editor APIs:

- `editor.setCurrentTool(id)`
- `editor.undo()` and `editor.redo()`, with `editor.getCanUndo()` and `getCanRedo()` reactive through `useValue`
- `editor.copy`, `cut`, `paste`, `duplicateShapes`, `bringToFront`, and `deleteShapes`

## 2. Tools and keys

| Inkboard tool | tldraw tool id | Default key |
|---|---|---|
| Select | `select` | V |
| Pen | `draw` | P |
| Eraser | `eraser` | E |
| Text | `text` | T |
| Shape | `geo` (plus `editor.setStyleForNextShapes(GeoShapeGeoStyle, kind)`) | S, which cycles ellipse → rectangle → diamond → triangle while the shape tool is active |
| Arrow | `arrow` | A |
| Lined sheet | custom `sheet` tool (click to place) | L |
| Ink colors | `DefaultColorStyle` | 1–5 |

### `keymap.ts`

- Builds `overrides.tools` with `kbd` set from `settings.keymap`.
- Strips tldraw's default single-letter shortcuts that Inkboard does not use, so stray keys do nothing. For example, tldraw binds `r`, `o`, `d`, `x`, `n`, `f`, and `k`.
- Applies only when no text is being edited, which tldraw already enforces.
- Settings → Keyboard writes `settings.keymap`. The canvas host re-creates overrides through a memoized key, so a remount is cheap.

### Sheet tool (`SheetTool extends StateNode`)

`onPointerDown` creates a sheet at the pointer (top-left), selects it, and returns to `select`. The right-click menu item "Add lined sheet here" calls the same `createSheetAt(point)`.

## 3. Sheet shape (`SheetShapeUtil`)

### 3.1 Geometry and rendering

- `getGeometry`: a `Rectangle2d` of `w × w·(1056/816)`.
- `component` renders an `HTMLContainer`, with `pointerEvents: all` for the writing area:
  - An inner `.paper` div of 816 × 1056 is scaled with `transform: scale(w/816)` from the top-left, so resizing scales the page uniformly and never reflows text.
  - **Lines:** `background-image: repeating-linear-gradient(to bottom, transparent 0 15px, var(--sheet-rule) 15px 16px)`. The 16px pitch is fixed; the color token comes from the design system.
  - **Padding:** `96px 96px 64px`.
  - A page label at the bottom right.
  - An optional caption above the sheet.
- **Typography:**

  | Element | Font size | Line height |
  |---|---|---|
  | Body | 13px | 16px |
  | `h1` | 26px | 32px |
  | `h2` | 17px | 32px |

  Lists use 20px padding. Bullet styles cycle by level.
- `canResize: true`. `isAspectRatioLocked: true`, enforced in `onResize` with a minimum width of 240. Resizing one sheet of a chain applies the same width to every sheet in the chain (§10).
- `getIndicatorPath()` returns a `Path2D` rect for the selection outline. tldraw 5 has no `indicator()` method on shape utils.
- `canCull()` returns false. tldraw hides culled shapes with `display: none`, and the overflow code must measure off-screen sheets ([S2](spikes/S2.md)).
- **Lazy editors (Phase 6):** a sheet renders its stored doc as static HTML (the same markup, made once per doc) until it comes within one view's size of the viewport, starts editing, or receives a caret handoff. From then on it keeps a live TipTap editor. A stored doc is already flowed, so a sheet out of view needs no editor; mounting one per sheet made a 2 MB tab take seconds to open. Overflow treats a static neighbour like one created this frame (the caret handoff path), and pulls underflow from it once it is live.
- `toSvg` renders lines and text for PNG/PDF export (see §6).

### 3.2 Editing model: click to type

tldraw normally enters edit mode on double-click. Sheets need Google-Docs behavior instead, set up as follows:

1. `canEdit = () => true`.
2. `InkSelectTool`, a `SelectTool` subclass passed through the `tools` prop, replaces the `idle` and `editing_shape` children with versions whose `onPointerDown` checks sheets first. When the pointer hits a sheet **inside its writing rect** (the page minus margins, converted to page space), it:
   - calls `editor.setEditingShape(sheetId)`
   - sends the screen point to that sheet's `SheetEditor`
   - the `SheetEditor` places the caret with ProseMirror's `view.posAtCoords({ left, top })` and focuses the editor synchronously, in the same event.

   While a sheet is editing, a `focusin` guard on the tldraw container hands focus back to ProseMirror, because the browser's default `mousedown` action can focus the container after the pointer handler ran. Sheet TipTap editors pass `enableCoreExtensions: { textDirection: false }`, because tldraw already registers a text-direction extension.
3. A pointer down on the sheet **margin** follows the normal select-and-drag path.
4. `SheetEditor` renders a TipTap `EditorContent` that is read-only when not editing and editable while `editor.getEditingShapeId() === id`.
5. Each TipTap `update` writes `props.doc` through `editor.updateShape`, which saves immediately through the store listener. Typing bursts are coalesced into one history entry with `editor.markHistoryStoppingPoint()` on blur or on 1 s idle, so ⌘Z undoes per word or burst rather than per keystroke.
6. Esc or a click outside sets `editor.setEditingShape(null)`.

**Phase 0 spike S1** proved points 2 and 3 with tldraw 5.5.2 for mouse, trackpad, and pen input; the caret is ready 7–28 ms after `pointerdown` ([S1](spikes/S1.md)). The overlay fallback is not needed.

### 3.3 Rich text extensions (`richtext/extensions.ts`)

Shared by sheets and tldraw text shapes:

TipTap 3 package layout ([S3](spikes/S3.md)): `TaskList` and `TaskItem` come from `@tiptap/extension-list`; `TextStyle`, `FontSize`, and `Color` from `@tiptap/extension-text-style`; `Underline` and `Link` are part of `@tiptap/starter-kit`.

- **StarterKit:** paragraph, heading levels 1–2, bold, italic, strike, underline, bulletList, orderedList, listItem, hardBreak, and link (options below). `undoRedo: false` (tldraw owns undo). For text shapes, turn `trailingNode` off or strip a trailing empty paragraph: even with tldraw's `notAfter` list it appends a blank last line ([S3](spikes/S3.md)).
- **TextStyle** plus the built-in **FontSize** (`fontSize: '13px'`). Commands are `setFontSize(px)` and `unsetFontSize`, with bigger and smaller stepping ±1 px and a range of 6–96.
- **Color**, limited to the 5 ink colors.
- **Highlight** with `multicolor: true`, limited to the 4 highlight colors.
- **TaskList** and **TaskItem** (`nested: true`). The checkbox is drawn by CSS, and a click toggles `checked`.
- **Link**: `autolink: true`, `openOnClick: false`. ⌘-click opens the link in the browser.
- **TextAlign**: left, center, right.
- **DocsInputRules** and **DocsKeymap** (below).

### 3.4 Google-Docs typing (`docsInputRules.ts`, `docsKeymap.ts`)

**Input rules** (ProseMirror `InputRule`, matched at the start of a textblock after the space):

| Pattern | Action |
|---|---|
| `/^\s*([-*])\s$/` | `wrappingInputRule` → bulletList |
| `/^(1)[.)]\s$/` | orderedList |
| `/^\[( ?)\]\s$/` | taskList |
| `/^#\s$/` | heading level 1 |
| `/^##\s$/` | heading level 2 |
| `/->$/` | replace with `→` (tldraw's Typography extension already does this) |
| `/--$/` | replace with `—` (not inside code; also from tldraw's Typography extension) |

StarterKit's own markdown rules (for example `>` for blockquote and backticks) are disabled so only the rules above fire.

**Keymap:**

| Key | Action |
|---|---|
| `Tab` | In a list: `sinkListItem`. Otherwise insert 4 spaces (`insertContent('    ')`). Always `preventDefault`, so focus never leaves the editor |
| `Shift-Tab` | `liftListItem` |
| `Backspace` at offset 0 of a list item | `liftListItem`, which removes the bullet |
| `Enter` in an empty list item | `liftListItem`, which ends the list |
| `Mod-Shift-7` / `Mod-Shift-8` | `toggleOrderedList` / `toggleBulletList` |
| `Mod-Shift-h` | `toggleHighlight({ color: yellow })` |
| `Mod-Shift-x` | `toggleStrike` |
| `Mod-Shift-.` / `Mod-Shift-,` | font size +1 / −1 |
| `Mod-k` | link prompt |
| `Mod-\` | `unsetAllMarks` and `clearNodes` |
| `Mod-Shift-l` / `e` / `r` | align left / center / right |

### 3.5 Overflow and sheet chains (`overflow.ts`, `chain.ts`)

1. After each doc update, measure the content height: `editorDom.scrollHeight` against the writing-area height (`1056 − 96 − 64 = 896px`).
2. If it overflows, find the split position with a binary search over document positions using `view.coordsAtPos`, which works for sheets outside the viewport (`posAtCoords` does not). Split the doc there:
   - A block that starts more than one line (16px) above the limit is split at the first line below the limit. A block that starts lower moves whole.
   - This sheet keeps the content before the split.
   - The rest is prepended to the next sheet in the chain (same `chainId`, `index + 1`).
   - If no next sheet exists, create one 40px below this sheet's bottom with the same width and font.
3. A paragraph split across two sheets carries a continuation attribute on its second half, so underflow rejoins the halves into one paragraph. S2 did not build this; it is Phase 1 work.
4. **Underflow.** When content shrinks, pull blocks back from the next sheet while they fit. Delete an empty trailing sheet in the chain (never index 0, and never a sheet that holds the caret or is the target of a caret handoff).
5. **Caret continuity.** When the caret's block moves to the next sheet, move editing to that sheet and restore the caret at the same relative position. The new sheet's editor mounts a frame later; keys typed in that gap are buffered and replayed through ProseMirror's `handleTextInput`, so input rules still fire.
6. **Moving a chain.** When the user drags the first sheet, a side effect (`editor.sideEffects.registerAfterChangeHandler('shape', …)`) translates the following sheets by the same delta. Dragging a later sheet moves only that sheet.
7. All of this runs inside `editor.run(() => …, { history: 'record' })` so one undo reverts the whole re-flow.

**Phase 0 spike S2** proved this algorithm on 4 or more pages of mixed content (lists, headings, a long paragraph) with no caret loss or lost keys in Chromium and WebKit ([S2](spikes/S2.md)).

### 3.6 Font per sheet

`props.font` maps to a design-system font token. The faces below are placeholders; the design system may replace them as long as each fits the 16px line pitch and bundled fonts use an open license.

| Value | Token | Placeholder face |
|---|---|---|
| `sans` | `--font-sheet-sans` | `-apple-system, "SF Pro Text", system-ui` |
| `serif` | `--font-sheet-serif` | `"New York", "Iowan Old Style", Georgia, serif` |
| `hand` | `--font-sheet-hand` | bundled **Caveat** in `resources/fonts` (OFL) |

## 4. File card and document shapes

### File card (`FileCardShapeUtil`)

- A 240 × 64 default card showing a type badge (`PDF`, `DOCX`, or `FILE`; badge colors from the design system), the name with ellipsis, and `size · text readable by chat`.
- `props.ref` points at a linked file or a generated asset ([03 §5](03-data-model.md)). Double-click calls `asset_open` with that target.
- It resizes freely (minimum 160 × 48, §10). When its file is missing it renders the placeholder in §11.
- v1.1: show a `qlmanage` thumbnail when the card is taller than 160px.
- New drops make cards only for files that are not PDF or Word. A PDF or Word card from an older inkboard has **Show pages** in its context menu, which replaces it with a document shape at the same position as one undo step.

### Document (`shapes/document/`)

A linked PDF or Word file shown as its pages ([07 §6](07-file-import.md#6-pages-on-the-board)); the design system's `DocumentView`.

- Props: `w`, `h`, `kind` (`pdf` · `docx`), `name`, `ref`, `size`, `textPath?`, `mode` (`paged` · `scroll`), `page` (from 1). `ref` is always a link.
- `DocumentShapeUtil` renders `DocumentView` (the pages) and `DocBar` (badge, name, pager, mode switch). `pdfDocuments.ts` opens the PDF from `inklink://localhost/<linkId>` with PDF.js and keeps open documents in a small shared cache (`DOC_CACHE_SIZE`).
- Pages are drawn to canvases at the zoom rounded up to a power of two times the screen density, capped at `DOC_MAX_RENDER_PX`, off screen first so a redraw never flashes blank. Scroll mode draws only the pages near the view.
- A new item is 320 wide (`DOCUMENT_W`) and takes its first page's height once, without an undo step.
- The page bar's controls stop pointer events, so they never start a drag. The number box marks its keys as handled for tldraw (`editor.markEventAsHandled` on a native listener), because tldraw listens on its container below React's root: without it, Esc would clear the selection and digits would switch tools.
- In scroll mode the item takes wheel events only while it is selected and no modifier is held; otherwise the board pans or zooms.
- Double-click calls `asset_open`. A missing or offline file renders the placeholder (§11); over 200 MB, "Too large to display".

## 5. Board background (`background.tsx`)

The `Background` component paints the color the design system assigns to the preset id in `workspace.board.background`. The pattern is drawn in page space so it zooms with the canvas:

| Pattern | Drawing |
|---|---|
| `dots` | radial dots (size, spacing, and color from tokens; placeholder 20px spacing) |
| `grid` | thin lines (weight, spacing, and color from tokens; placeholder 20px spacing) |
| `plain` | nothing |

It uses a CSS background on the canvas container, with `background-position` and `background-size` derived from the camera (`x`, `y`, `z`) so the pattern stays aligned while panning and zooming. The design system decides whether a preset changes in dark chrome; sheets always read as paper.

## 6. Export

Available only when the `export` feature is on ([09 §4](09-testing.md)). A missing image exports as its placeholder.

- **PNG:** `editor.toImage(shapeIds, { format: 'png', scale: 2, background: true })`.
- **Word:** **Export as Word…** on a sheet writes its chain as one `.docx` ([07 §7](07-file-import.md#7-word-documents-and-sheets)): `chainDoc.ts` joins the chain's documents, then `files/docx/write.ts` builds the file and the core writes it where the save dialog says.
- **PDF:** each sheet in tab order becomes one Letter page.
  1. Render each sheet with `toSvg` at 816 × 1056.
  2. Rasterize at 2× (or embed the SVG).
  3. Assemble with `pdf-lib` in the UI, then save through the `dialog` plugin.
  4. Non-sheet content is exported as one extra "Canvas" page fitted to Letter.

## 7. Drag and drop and paste (`dropFiles.ts`)

- Registered only when the `fileImport` feature is on. With it off, drops and file pastes do nothing and no drop zone appears.
- tldraw's external content handlers are overridden with `editor.registerExternalContentHandler('files', handler)`. The handler:
  1. Calls `link_add` for each file that has a path. The core records a link and extracts text into the inkboard; the file is not copied ([07](07-file-import.md)). Image data without a path (a screenshot) goes to `asset_save` instead and becomes a generated file.
  2. Creates an `image` shape (with an asset record whose `src` is `asset://link/<linkId>` with `meta.linkId`, or `asset://assets/pasted/…`), a `document` shape for a PDF or Word file, or a `filecard` shape at the drop point, cascading 28px per file. tldraw accepts only `http:`, `https:`, `data:`, and `asset:` sources, so a linked image is never stored as `inklink://`; the asset store resolves it to `inklink://localhost/<linkId>` ([S4](spikes/S4.md)).
- **Accepted types:**
  - Images: `png`, `jpg`, `jpeg`, `gif`, `webp`, `heic` (HEIC is converted to JPEG by the core using `sips`).
  - Documents: `pdf`, `docx`, `doc`.
  - Other files become a generic card.
- Linking has no size limit. Files over 200 MB get no extraction and are not served through `inklink://`: an image shows a "Too large to display" state, and a card reads "too large to read" instead of "text readable by chat" and still opens with `asset_open`.
- Pasting text from outside goes to the focused editor. Pasting tldraw content from another tab or inkboard works through tldraw's own clipboard format; Phase 0 spike S4 verified cross-tab paste between separate stores. tldraw's copy inlines image assets as `data:` URLs, so a `registerExternalContentHandler('tldraw', …)` handler restores `src` from `meta.linkId` before the shapes are created. For linked items the clipboard payload also carries the source link record (`name`, `kind`, `path`, `bookmark`, `identity`). A paste into another inkboard calls `link_add { workspaceId, record }` in the target for each linked item, rewrites the pasted `ref.linkId`, `textPath`, and `asset://link/` asset `src` to the returned link, and copies generated files ([07 §4](07-file-import.md#4-copy-and-paste-between-inkboards)).

## 8. Undo and redo

- tldraw history is per store, which makes it per tab.
- **Toolbar ↶ ↷** and **⌘Z / ⌘⇧Z** call `editor.undo()` and `editor.redo()`.
- **Inside a sheet** while editing, ⌘Z goes to tldraw (TipTap history is disabled), so all undo has one source of truth.
- **MCP edits, imports, and re-flows** each create one history mark, so one undo reverts each. **Edit as sheets** is one mark too.
- **Document page turns** (arrows, the number box, scrolling) and a new document's first fit run with `history: 'ignore'`, so undo never steps through pages. Switching between paged and scroll is an undo step.
- **History is in memory.** It is kept for the 5 cached tabs and lost on quit (as in Google Docs offline).

## 9. Performance budgets

| Metric | Budget |
|---|---|
| Tab switch (cached) | < 100 ms to first paint, plus the design system's transition (at most 300 ms) |
| Tab switch (cold, 2 MB file) | < 400 ms |
| Typing latency in a sheet | < 16 ms input handling time per keystroke with 5 sheets in a chain (time to the next frame is reported, not budgeted; [S2](spikes/S2.md)) |
| Save of a 2 MB snapshot | < 50 ms (off the main thread in the core) |
| Pinch zoom | 60 fps with 2,000 shapes |

Memory and startup budgets, and how every budget here is measured and enforced, are in [09 §5](09-testing.md).

## 10. Resize rules (`canvas/resizePolicy.ts`)

The behavior is specified in [01 §7.1](01-ux-spec.md). The implementation keeps it in one place:

- `resizePolicy.ts` exports one policy per shape type: `{ handles, aspect: 'locked' | 'free', content: 'scale' | 'reflow' | 'layout', min: { w, h } }`. Each shape util's `onResize` and `isAspectRatioLocked` read from it, and so does the MCP `update_shape` handler, so agents and the pointer obey the same rules.
- Every registered shape util must have `canResize: () => true` and a policy entry. A unit test walks `customShapeUtils` plus the built-in utils in use and fails if any type lacks either, so a new item type cannot ship unresizable.
- **Sheet:** `isAspectRatioLocked: true`. `onResize` clamps `w ≥ 240`. A side effect then sets the same `w` on every sheet in the chain and moves each following sheet to `previous.y + previous.h + 40 · (w / 816)`, inside the same `editor.run` so it is one undo step.
- **Text:** tldraw's text shape already scales from corners (`scale` prop) and changes wrap width from the side handles (`autoSize: false`). Keep that, with a minimum width of 32px.
- **Geo:** tldraw resize; the label's font size is unchanged and it rewraps. Minimum 24 × 24.
- **Arrow:** tldraw handles endpoints and bindings. Selection-box resize scales unbound points only. Minimum length 24px.
- **Draw:** scale the points; keep the `size` style, so the stroke weight does not change. Minimum 8px on the longer side.
- **Image** (`InkImageShapeUtil`): free, Shift locks. The asset file is never resampled.
- **File card:** free. Below the size that fits all details, hide the details line, then truncate the name.
- **Document:** free, minimum 160 × 120. The pages refit (`content: 'layout'`) and redraw at the new size; the page bar drops the name below 400 wide and the mode switch below 240.
- **Group and multi-selection:** tldraw scales children proportionally. Each child's policy is then applied, so sheets stay Letter and minimums hold.
- Shift locks the aspect ratio for every `free` policy; tldraw provides this during resize.

## 11. Missing-file rendering (`shapes/missing/`)

- `linkStatusStore.ts` holds the status of every link and generated asset in the open inkboard, filled by `link_resolve` and `link-status-changed` ([02 §7.5](02-architecture.md)).
- `InkImageShapeUtil`, `DocumentShapeUtil` and `FileCardShapeUtil` read that store. For `missing` or `offline` they render `MissingFilePlaceholder` inside the shape's own bounds instead of the content. The shape record is unchanged, so the item keeps its position, size, bindings, and history.
- The placeholder shows the file name, the reason ("Item deleted or moved" with the last known location, or "On a drive that isn't connected"), and the **Locate…** and **Remove** actions. Below 160 × 64 it shows an icon and the name only, and the actions move to the context menu ([01 §12.2](01-ux-spec.md)).
- **Locate…** opens the `dialog` plugin's file picker in the last known folder (if it still exists) and calls `link_relocate`. For a missing generated file, Locate… links the chosen file instead, turning the item's `ref` into a link.
- **Remove** calls `editor.deleteShapes` as one history mark.
- The placeholder is the item's look in PNG and PDF export too.
