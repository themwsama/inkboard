# 07 · File import (drag and drop, paste)

## 1. Flow

1. The user drags files over the canvas. A drop zone overlay appears, driven by tldraw's `onDragOver` or the window-level `dragenter`/`dragleave` counter.
2. On drop, `dropFiles.ts` collects the files with their paths. Tauri 2's webview drag-and-drop events provide real file paths; listen with `getCurrentWebview().onDragDropEvent`.
3. For each file, the UI calls `asset_import { workspaceId, sourcePath, name }`.
4. The core:
   1. Validates the size (≤ 200 MB) and sniffs the type by magic bytes, not only by extension.
   2. Sanitizes the name (`[A-Za-z0-9._ -]`, max 80 chars) and de-duplicates it (`name (2).pdf`).
   3. Copies the file to `assets/`.
   4. Extracts text:
      - **PDF:** `pdf-extract` → `assets/<name>.txt`, capped at 2 MB of text.
      - **DOCX / DOC:** `/usr/bin/textutil -convert txt -stdout <file>` → `assets/<name>.txt`.
      - **HEIC:** `/usr/bin/sips -s format jpeg <file> --out <name>.jpg`, then treated as an image.
   5. Returns `AssetRef { path, kind, size, width?, height?, textPath? }`.
5. The UI creates shapes at the drop point:
   - **Image:** an asset record (`src: asset://assets/<file>`, natural width and height) plus an `image` shape 240px wide at the natural aspect ratio.
   - **PDF / DOCX / other:** a `filecard` shape (240 × 64).
   - Multiple files cascade by 28px each.
6. One history mark is recorded per drop, and the toast "Added N files · copied into assets/" appears.

**Paste** uses the same flow:

- Image data on the clipboard (a screenshot) is written to `assets/img-<date>-<rand>.png` through `asset_import { bytes }`.
- File references on the clipboard go through the path flow above.
- Text and tldraw content are left to tldraw and TipTap.

## 2. Agents and files

- The mirror lists every image and file card with its path and text path ([03 §6](03-data-model.md)).
- Agents read `assets/*.txt` for documents. For images, agents open the image file themselves, since both CLIs can read images.
- MCP `place_image` lets agents put any workspace image (for example a keyframe) onto the canvas.

## 3. Deleting

Deleting an image or file card removes only the shape. Asset files stay in `assets/` until "Clean up unused assets" (v1.1, under Settings → General) moves unreferenced files to the Trash.
