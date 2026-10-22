# 07 · File import (drag and drop, paste)

Inkboard keeps two kinds of files apart ([03 §2](03-data-model.md)):

- **Generated files** are files Inkboard creates. They are always saved inside the inkboard folder.
- **Linked files** are files the user brings in from elsewhere on the Mac. They are **not copied**. The item references the original where it lives, and the reference is designed to survive moves and renames.

This whole document applies only when the `fileImport` feature is on ([09 §4](09-testing.md)). With it off, drops and file pastes do nothing. Linked items created earlier still render, open, and re-resolve.

## 1. Flow

1. The user drags files over the canvas. A drop zone overlay appears, driven by tldraw's `onDragOver` or the window-level `dragenter`/`dragleave` counter.
2. On drop, `dropFiles.ts` collects the files with their paths. Tauri 2's webview drag-and-drop events provide real file paths; listen with `getCurrentWebview().onDragDropEvent`.
3. For each file, the UI calls `link_add { workspaceId, sourcePath }`. A paste from another inkboard calls `link_add { workspaceId, record }` instead ([§4](#4-copy-and-paste-between-inkboards)).
4. The core:
   1. Sniffs the type by magic bytes, not only by extension.
   2. Creates the link ([§2](#2-links-that-survive-moves-and-renames)): path, `relPath` when the file is inside the inkboard folder, bookmark, and identity. If the same file is already linked in this inkboard (same volume and file id), it reuses that `linkId`.
   3. Writes generated derivatives into the inkboard, never next to the original:
      - **PDF:** `pdf-extract` → `assets/text/<linkId>.txt`, capped at 2 MB of text.
      - **DOCX / DOC:** `/usr/bin/textutil -convert txt -stdout <file>` → `assets/text/<linkId>.txt`.
      - **Image:** a downscaled JPEG (longest side 1024px) → `assets/previews/<linkId>.jpg`, so agents can look at it without leaving the inkboard folder.
      - **HEIC:** `/usr/bin/sips -s format jpeg <file> --out assets/converted/<linkId>.jpg`, which the canvas displays.
      - Files over 200 MB get no extraction, preview, or conversion, and `inklink://` does not serve them. An image over 200 MB shows a "Too large to display" state; a file card shows "too large to read" and still opens with `asset_open`.
   4. Saves `links.json` and returns `LinkRef { linkId, kind, name, size, width?, height?, textPath?, status }`.
5. The UI creates shapes at the drop point:
   - **Image:** an asset record (`src: asset://link/<linkId>`, `meta.linkId`, natural width and height; the asset store resolves it to `inklink://localhost/<linkId>`) plus an `image` shape 240px wide at the natural aspect ratio.
   - **PDF / DOCX / other:** a `filecard` shape (240 × 64) with `ref: { type: 'link', linkId }`.
   - Multiple files cascade by 28px each.
6. One history mark is recorded per drop, and the toast "Added N files · linked from their current location" appears.

**Paste** uses the same flow:

- **Image data** on the clipboard (a screenshot) has no original file. It is a generated file: `asset_save { bytes }` writes `assets/pasted/img-<date>-<rand>.png`, and the image's `src` is `asset://assets/pasted/…`.
- **File references** on the clipboard (copied in Finder) go through the link flow above.
- Text and tldraw content are left to tldraw and TipTap.

**Accepted types:** images (`png`, `jpg`, `jpeg`, `gif`, `webp`, `heic`), documents (`pdf`, `docx`, `doc`). Any other file becomes a generic `FILE` card.

**Opening.** `asset_open` hands a file to its default macOS app only when it is a plain file of an accepted type: its sniffed type matches the item's kind, its extension names that type, and it is not executable. Scripts (`.command`, `.sh`, `.tool`, `.terminal`, …), Mach-O binaries, files with an execute bit, symlinks, app bundles and other folders, and generic `FILE` cards are never opened, whatever the item or a pasted record says. In each of those cases the file is shown in Finder instead, and the toast "Shown in Finder · not a file Inkboard opens" appears. `asset_open` answers `opened` or `revealed`.

## 2. Links that survive moves and renames

Each link in `links.json` ([03 §10](03-data-model.md)) stores the last known path, a `relPath` for files inside the inkboard folder, a macOS bookmark, and the file identity (volume UUID, file id, size, mtime). `links/resolve.rs` re-resolves a link in this order:

1. **Inside the inkboard.** If `relPath` is set, try `<inkboard>/<relPath>`. This keeps links working when the whole inkboard folder is moved or synced.
2. **Bookmark.** Resolve the bookmark with `NSURLBookmarkResolutionWithoutUI | NSURLBookmarkResolutionWithoutMounting`. It follows the file across moves and renames on the same volume. If it resolves to a different path, update `path`. If the bookmark is stale, create a fresh one.
3. **Last known path.** If the path exists, accept it, and store its new file id and a fresh bookmark. This covers a file replaced in place, including an app's atomic save (writing a temporary file and renaming it over the original), which gives the file a new file id.
4. **File identity.** If the volume with `volumeUuid` is mounted, look the file id up on it (`fsgetpath`). This finds a file that was moved or renamed when the bookmark did not resolve. It does not find a file after an atomic save, because the stored file id no longer exists.
5. **Not found.** If the volume is not mounted, the status is `offline`. Otherwise it is `missing`. A file that was saved atomically and then moved before the next resolution ends here, and the user relinks it with Locate… ([§3](#3-missing-files)).

After a successful resolution, if `size` or `mtime` differ from the stored identity, the core regenerates the derived text, preview, or converted image.

Bookmark resolution reports a file on an unmounted volume with the same error as a deleted file, so `offline` is decided from the volume UUID, never from the bookmark error. `fsgetpath` takes a file id only, never the APFS document id.

Resolution runs when the inkboard opens, when a tab loads, when the window regains focus, and on `link_resolve` ([02 §7.5](02-architecture.md)). It never runs a broad file system watch outside the root folder. Phase 0 spike F1 proved steps 2, 4, and 5 from Rust, and showed that atomic saves need step 3 ([F1](spikes/F1.md)).

**Generated files** need no links: they are found by their path inside the inkboard. The watcher reports a deleted generated file immediately.

## 3. Missing files

When a linked file resolves to `missing` or `offline`, or a generated file is gone, every item that uses it shows the missing-file placeholder ([01 §12.2](01-ux-spec.md), [04 §11](04-canvas-and-editor.md)):

- "Item deleted or moved" with the last known location, or "On a drive that isn't connected".
- **Locate…** picks a replacement. `link_relocate` checks that it is the same kind (image or document), stores a new path, bookmark, and identity, regenerates derived files, and every item using that link recovers at once. The items take the new file's name, type badge, and size, and an image keeps its width and takes the new picture's aspect ratio. For an item whose generated file is gone, `link_add { sourcePath, replaces }` refuses a pick of the other kind before anything is linked.
- **Remove** deletes the item.
- A file that comes back (the drive reconnects, or the file is restored from the Trash) recovers on the next resolution, with no user action.
- Agents see the same state: the mirror marks the item `MISSING` with the reason ([03 §6](03-data-model.md)), and `read_tab` reports `status: missing` ([05 §5.1](05-agents-and-mcp.md)).

## 4. Copy and paste between inkboards

- For a linked item, the clipboard carries the source link record (`name`, `kind`, `path`, `bookmark`, `identity`) next to the shape ([04 §7](04-canvas-and-editor.md)), so the source inkboard need not be open.
- Pasting a linked item into another inkboard runs `link_add { workspaceId, record }` in the target. The target stores the record and resolves it the normal way ([§2](#2-links-that-survive-moves-and-renames)). If the file resolves and the target already links the same file (same volume and file id), its `linkId` is reused. Otherwise the target creates a new `linkId`; a source `linkId` is never carried over, so it cannot collide with an id already in the target. Derived files (text, preview, converted) are generated inside the target's `assets/`. The pasted items' `ref.linkId` and asset `src` are rewritten to the target's link before they are created (the asset `src` is `asset://link/<linkId>`), and a pasted card takes its `textPath`, type badge, and size from the `LinkRef` the target returned, so it has no `textPath` when the target has no text for it. The original file is still not copied.
- If the record does not resolve (the file is missing or its volume is offline), it is stored as-is under a new `linkId` with no sniffing, identity computation, or derived files. The returned `LinkRef.size` is the carried record's `identity.size` (last known size), so no stat is needed. The pasted item shows the existing missing-file placeholder ("Item deleted or moved", or "On a drive that isn't connected") with Locate… and Remove ([§3](#3-missing-files)).
- Pasting an item backed by a generated file (a pasted image, a keyframe) copies that file into the target inkboard's `assets/`, because generated files always live inside their own inkboard.

## 5. Agents and files

- The mirror lists every image and file card as generated or linked, with its text or preview path, or as `MISSING` ([03 §6](03-data-model.md)).
- Agents read `assets/text/*.txt` for documents and `assets/previews/*.jpg` for linked images. Generated images (pasted images, keyframes) they open directly.
- MCP `place_image` puts any generated image inside the inkboard (for example a keyframe) onto the canvas, referenced in place.

## 6. Deleting

- Deleting an image or file card removes only the shape. A linked original is never touched.
- A link entry no item uses any more stays in `links.json`, together with its derived files, so restoring a tab from the Trash, restoring a backup, or undoing a delete brings the item back with its link intact. Nothing is pruned when the inkboard opens.
- Generated files and unreferenced link entries stay until "Clean up unused assets" (v1.1, under Settings → General) removes the unreferenced link entries and moves unreferenced generated files, including those entries' derived files, to the Trash.
