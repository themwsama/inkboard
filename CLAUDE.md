# Inkboard — notes for coding agents

- The product plan is in `docs/` (read `README.md` for the order). It fixes behavior, copy and required metrics.
- The visual design is in `design-system/`. Before building or styling any UI, read `design-system/IMPLEMENTATION.md`, then the brand book in `design-system/README.md` and the `design-system/components/<Name>/README.md` of what you are building. Open `design-system/previews/index.html` to see it.
- Never hard-code colors, shadows, radii, spacing, durations or easings. Use the CSS custom properties from `design-system/tokens.css`, copied to `src/app/tokens.css`. Change values only in `design-system/tokens.json`, then run `node design-system/scripts/build.mjs`.
