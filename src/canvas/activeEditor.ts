// The editor of the visible tab, for app-level keys and menu actions.
import type { Editor } from 'tldraw'

declare global {
  interface Window {
    /** E2E and the perf smoke drive the canvas through this handle; the bundled app never sets it. */
    __inkboardEditor?: Editor | null
  }
}

let active: Editor | null = null
const listeners = new Set<() => void>()

export function setActiveEditor(editor: Editor | null) {
  active = editor
  if (import.meta.env.MODE !== 'production') window.__inkboardEditor = editor
  listeners.forEach((l) => l())
}

/** For `useSyncExternalStore`: panels outside the canvas (chat) follow the visible tab's editor. */
export function subscribeActiveEditor(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function activeEditor(): Editor | null {
  return active
}
