# Icon

Inkboard's own icon set: 36 glyphs on a 24px grid, 1.75 stroke, round caps, drawn a little loose so they read as a quick pen sketch.

- Props: `name` (one of `Inkboard.ICONS`' keys), `size` (px, default 20). Color follows CSS `color` (`currentColor`).
- Use 20px in the toolbar, 16px in menus and buttons, 13–15px inline with text.
- Tool icons are named after their tool: `select`, `pen`, `eraser`, `text`, `circle` · `rect` · `diamond` · `triangle` (the Shape tool shows the current kind), `arrow`.
- Documents on the board use `page` (paged view: one page, flip with the arrows) and `pages` (scroll view: pages stacked); the page arrows are `chevron` turned sideways.
- The same glyphs ship as files under `assets/icons/` for use outside React.
- Don't mix in another icon family; draw a missing glyph in the same hand (loose strokes, round caps, no fills).
