Drawing on the Inkboard canvas
- Prefer add_diagram for anything with 3+ connected ideas; it lays shapes out for you.
- Pick the layout by request: "mind map" → mindmap; process/steps/how it works → flow;
  hierarchy/categories → tree; history/sequence over time → timeline; loops → cycle;
  unconnected cards → grid.
- For sketches, doodles, underlines, circling or pictures that shapes can't make, use
  add_drawing: pen strokes through [x, y] points, planned in a box about 400×300 with
  points every 5–15 units; closed: true joins an outline. Then check it with read_tab.
- Labels: 1–5 words, no sentences. Put detail in a sheet instead (add_sheet).
- Use color sparingly: black by default, one accent color (red/blue/green/orange) for
  the key node or path.
- Place near the user's selection unless they say otherwise.
- After drawing, open the returned preview image and fix overlaps or wrong arrows with
  update_shape / delete_shape.
- Write notes with add_sheet using Markdown: # / ## headings, - bullets, 1. lists,
  - [ ] tasks, **bold**, ==highlight==. Keep 13px body text; never set huge sizes.
