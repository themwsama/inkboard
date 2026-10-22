// The editor of the visible tab, for app-level keys and menu actions.
import type { Editor } from 'tldraw'

declare global {
  interface Window {
    /** E2E and the perf smoke drive the canvas through this handle; the bundled app never sets it. */
    __inkboardEditor?: Editor | null
  }
}

let active: Editor | null = null

export function setActiveEditor(editor: Editor | null) {
  active = editor
  if (import.meta.env.MODE !== 'production') window.__inkboardEditor = editor
}

export function activeEditor(): Editor | null {
  return active
}
