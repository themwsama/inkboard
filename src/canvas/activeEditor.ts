// The editor of the visible tab, for app-level keys and menu actions.
import type { Editor } from 'tldraw'

let active: Editor | null = null

export function setActiveEditor(editor: Editor | null) {
  active = editor
  // E2E and the perf smoke drive the canvas through this handle; the bundled app never reads it.
  if (import.meta.env.MODE !== 'production') (window as { __inkboardEditor?: Editor | null }).__inkboardEditor = editor
}

export function activeEditor(): Editor | null {
  return active
}
