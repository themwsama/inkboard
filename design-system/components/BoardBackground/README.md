# BoardBackground

The board behind everything: one of five color presets with dots, grid or plain.

- Props: `preset` (`bg-1` Paper … `bg-5` Butter), `pattern` (`dots` · `grid` · `plain`), `children`.
- Dots are `board-dot` on a `space-5` (20px) pitch; grid lines `board-grid`. In the app the pattern is drawn in page space so it zooms with the canvas — offset `background-position`/`background-size` by the camera.
- Presets darken with dark chrome; sheets stay paper.
