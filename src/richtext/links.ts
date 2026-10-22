import type { EditorView } from '@tiptap/pm/view'
import { openUrl } from '@tauri-apps/plugin-opener'
import { isTauri } from '../ipc/commands'
import { logError } from '../ipc/errors'

const SAFE_PROTOCOLS = new Set(['http:', 'https:', 'mailto:'])

/** The URL when it is a web or mail link, else null. Links never open other schemes. */
export function safeLinkUrl(raw: string): string | null {
  try {
    const url = new URL(raw.includes(':') ? raw : `https://${raw}`)
    return SAFE_PROTOCOLS.has(url.protocol) ? url.href : null
  } catch {
    return null
  }
}

export function openExternal(href: string): void {
  const url = safeLinkUrl(href)
  if (!url) return
  if (isTauri) openUrl(url).catch((e) => logError('open link', e))
  else window.open(url, '_blank', 'noopener,noreferrer')
}

/** ⌘-click on a link opens it in the browser (04 §3.3). */
export function openLinkAt(view: EditorView, pos: number, event: MouseEvent): boolean {
  if (!event.metaKey) return false
  const link = view.state.doc
    .resolve(pos)
    .marks()
    .find((m) => m.type.name === 'link')
  if (!link) return false
  openExternal(String(link.attrs.href))
  return true
}
