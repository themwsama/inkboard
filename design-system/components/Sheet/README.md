# Sheet

A lined US Letter page (816 × 1056) you type on like a Google Doc. It drops onto the board with a small spring and lifts on hover.

- Props: `font` (`sans` · `serif` · `hand`), `page` (the `Letter · N` label), `caption` (hand-written note above, e.g. "Imported from YouTube · context saved for chat"), `scale` (render scale; the page never reflows), `selected` (outline and corner handles), `marginLine` (the faint red notebook margin, default on), `children` (the rich text).
- Required metrics: 96px margins left, right, top; 64px bottom; a `sheet-rule` every 16px from the top margin; body `sheet-body` 13/16, `sheet-h1` 26/32, `sheet-h2` 17/32.
- `paper` and ink colors are identical in both themes so export matches the screen. Highlights are `hl-yellow` `hl-green` `hl-blue` `hl-pink` behind any ink.
- Text classes inside: `mark.hl-*`, `.ink-red|blue|green|orange`, `ul.checklist > li.done`.
