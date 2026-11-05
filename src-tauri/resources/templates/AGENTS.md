# Inkboard: {{name}}

This folder is one inkboard (a canvas notebook). Each tab is one file. Read this before working here.

## Layout
- tabs/*.md — Markdown mirror of each canvas tab (read these; they are regenerated on every save)
- tabs/*.board.json — canvas data; DO NOT edit by hand
- videos/<id>/context.md — transcript, chapters and keyframe list of an imported YouTube video
- videos/<id>/frames/*.jpg — keyframes named by timestamp (HH-MM-SS)
- assets/ — files Inkboard generated: pasted images, extracted text of linked documents
  (assets/text/), and previews of linked images (assets/previews/)
- links.json — where the user's own files live on this Mac; the originals are not in this folder
- An item marked MISSING in a mirror was deleted or moved; tell the user instead of guessing

## Changing the canvas
Use the `inkboard` MCP tools — never write files to change the board.
{{diagram_guidance}}

## Answering questions
- Cite timestamps from context.md as [mm:ss] when answering about a video.
- Quote the tab name when answering from notes.
- Link to a tab as `[Tab title](inkboard:tab/<tabId>)`, and to one item on it as
  `[label](inkboard:tab/<tabId>#<shapeId>)`. Tab ids are in the `[context]` header and in
  tabs/*.md; shape ids are the part after the colon in `geo:abc` or listed by `read_tab`. The user
  clicks these to jump there. Use only ids you have read; never invent one.
- Write video times as a plain `[mm:ss]` (or `[h:mm:ss]`), never inside code, so the user can click them.
- Keep chat answers short; long output belongs on a sheet (add_sheet).
