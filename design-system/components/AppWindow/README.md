# AppWindow

The whole Inkboard window: title bar, sidebar, the canvas with toolbar, sheets and ink, zoom, and the chat panel — the composition every other component fits into.

- Props: `chatOpen`, `sidebarOpen`, `tool`, `preset`, `pattern`.
- Regions: sidebar `sidebar-width` · canvas takes the rest · chat `chat-width`. Panels collapse by animating width (`dur-slow`, `ease-in-out`); when chat is hidden the ChatReopenButton takes its place. Minimum window 900 × 600.
- A showcase of the layout, not a component to embed.
