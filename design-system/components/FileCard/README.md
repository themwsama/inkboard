# FileCard

A linked PDF, Word or other file on the board (default 240 × 64). It lifts and tilts a hair on hover; double-click opens it in its macOS app.

- Props: `name`, `kind` (`PDF` · `DOCX` · `FILE`; inferred from the name), `bytes`, `tooLarge` (over 200 MB: "too large to read"), `width`, `height`, `selected`.
- Below 200 × 56 the details hide and the name truncates. Minimum 160 × 48.
