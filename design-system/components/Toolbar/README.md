# Toolbar

The one floating toolbar: history · tools · ink colors · Import video. Click a tool and its icon wiggles, a marker scribble draws under it.

- Props: `tool` (`select` `pen` `eraser` `text` `shape` `arrow`), `shape` (`circle` `rect` `diamond` `triangle`), `color` (ink name), `canUndo`, `canRedo`, `videoImport` (show Import video — only when the `youtubeImport` feature is on), `onToolChange`.
- Place it top-center over the canvas, `space-4` from the top. It floats on `surface-raised` with `shadow-float`.
- Every tool shows its key in the corner and a `Name (Key)` tooltip. Pressing S again cycles the shape kind; the shape picker is the only popover.
- No Image or Paper buttons — images arrive by drop or paste, sheets by L.
