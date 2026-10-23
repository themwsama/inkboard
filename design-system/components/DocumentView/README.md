# DocumentView

A linked PDF or Word document shown as its real pages on the board (default 320 wide, then the height of its first page plus the 40px page bar). The pages are `paper` on a `surface-sunken` well inside a raised card; it lifts on hover (shadow only, no tilt, so the page stays crisp). Double-click opens the file in its macOS app.

- Props: `name`, `kind` (`PDF` · `DOCX`; inferred from the name), `pages`, `page`, `mode` (`paged` · `scroll`), `width`, `height`, `ratio` (page height ÷ width), `selected`.
- **Paged** shows one page, letterboxed in the item. **Scroll** stacks every page with an 8px gap; the wheel scrolls the pages only while the item is selected, otherwise it pans the board.
- The page bar: the badge (and the name from 400 wide) · the pager `‹ [3] of 12 ›` in a sunken pill · the mode switch (`page` / `pages` icons, the active one filled with `active`). The pager arrows are the `chevron` turned sideways. The switch hides for a one-page file and below 240 wide.
- The number box takes digits only: Enter goes to the page (clamped to 1…N), Esc or clicking away puts back the page shown. Its focus ring is the global `--focus` ring.
- No accent marker, no idle motion: the controls use the `IconButton` hover and press transitions only.
- While the pages open the body says `Opening pages…`; if they can't be drawn, `Can't show the pages · double-click to open`. A missing file becomes `MissingFile`; over 200 MB, `Too large to display`.
- Minimum 160 × 120. Resizing is free; pages redraw sharper as the board zooms in.
