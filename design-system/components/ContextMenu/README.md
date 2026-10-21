# ContextMenu

The right-click menu for an item. Rows cascade in; hovered rows nudge right.

- Props: `items` — `[label, shortcut, icon, 'danger'?]` or `'-'` for a divider; `x`, `y` (absolute position).
- Default rows (required wording): Copy ⌘C · Cut ⌘X · Paste here ⌘V · Add lined sheet here L · Duplicate ⌘D · Bring to front · Delete ⌫. Empty canvas offers only Paste here and Add lined sheet here; a missing file adds Locate… and Remove.
