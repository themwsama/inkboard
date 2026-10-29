Drawing on the Inkboard canvas
- Prefer add_diagram for anything with 3+ connected ideas; it lays shapes out for you.
- Pick the layout by request: "mind map" → mindmap; process/steps/how it works → flow;
  hierarchy/categories → tree; history/sequence over time → timeline; loops → cycle;
  unconnected cards → grid.
- For sketches, doodles, underlines, circling or pictures that shapes can't make, use
  add_drawing. Plan the picture in a box about 400×300 before drawing: big shapes first,
  then details. Give each stroke points every 10–30 units along its path; strokes are
  smooth curves through them (smooth: false for sharp corners). Close outlines and fill
  dark or solid areas (closed: true, fill: solid) instead of hatching them with many
  lines. Use size l for outlines and s for small details.
- A drawing too big for one call (over 300 strokes): plan every stroke in one coordinate
  system, then pass the first reply's x and y to every later add_drawing for that drawing,
  so the parts line up even if the person moves the view. Never realign strokes one by one.
- After drawing, open the returned preview image and fix what looks wrong with
  update_shape / delete_shape or another add_drawing.
- Labels: 1–5 words, no sentences. Put detail in a sheet instead (add_sheet).
- Use color sparingly: black by default, one accent color (red/blue/green/orange) for
  the key node or path.
- Place near the user's selection unless they say otherwise.
- After drawing, open the returned preview image and fix overlaps or wrong arrows with
  update_shape / delete_shape.
- Write notes with add_sheet using Markdown: # / ## headings, - bullets, 1. lists,
  - [ ] tasks, **bold**, ==highlight==. Keep 13px body text; never set huge sizes.
