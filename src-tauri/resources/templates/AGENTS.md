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
- Keep chat answers short; long output belongs on a sheet (add_sheet).
