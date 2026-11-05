// Citations in agent replies (01 §10, 05 §9): `[label](inkboard:tab/<tabId>#<shapeId>)` links to a tab
// and item, and `[mm:ss]` times of a video. They are internal: nothing here navigates the webview.
import type { Editor } from 'tldraw'
import { youtubeId } from '../importVideo/youtubeUrl'

export interface TabCitation {
  tabId: string
  shapeId: string | null
}

const TAB_HREF = /^inkboard:tab\/([A-Za-z0-9_-]{1,64})(?:#((?:shape:)?[A-Za-z0-9_-]{1,64}))?$/

/** The tab and item an `inkboard:tab/…` link names, or null for any other link. */
export function parseTabHref(href: string): TabCitation | null {
  const m = TAB_HREF.exec(href)
  if (!m) return null
  return { tabId: m[1], shapeId: m[2] ? (m[2].startsWith('shape:') ? m[2] : `shape:${m[2]}`) : null }
}

/** `83` as "1:23" and `3725` as "1:02:05". */
export function formatTime(seconds: number): string {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = String(seconds % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

/** The YouTube address of a video at a time. */
export function youtubeAt(videoId: string, seconds: number): string {
  return `https://www.youtube.com/watch?v=${videoId}&t=${seconds}s`
}

const URL_IN_TEXT = /https?:\/\/[^\s"'\\<>)\]]+/g

/** The id of the first YouTube link in a text, or null. */
export function videoIdIn(text: string): string | null {
  for (const url of text.match(URL_IN_TEXT) ?? []) {
    const id = youtubeId(url)
    if (id) return id
  }
  return null
}

/** The video a notes tab is about: the first YouTube link on its sheets and items (06 §3 writes them). */
export function videoIdOnTab(editor: Editor): string | null {
  for (const shape of editor.getCurrentPageShapes()) {
    const id = videoIdIn(JSON.stringify(shape.props))
    if (id) return id
  }
  return null
}
