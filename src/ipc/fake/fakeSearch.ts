// The fake core's search: the rules of src-tauri/src/search over the in-memory boards (tab titles,
// then items in reading order). Video and document text live only in the real core.
import { matches, shapeText, snippet } from '../../search/text'
import type { BoardFile, SearchHit, TabMeta } from '../types'

interface ShapeRecord {
  typeName?: string
  id: string
  type: string
  x?: number
  y?: number
  props?: Record<string, unknown>
}

export function searchBoards(tabs: TabMeta[], boards: Map<string, BoardFile>, query: string): SearchHit[] {
  const hits: SearchHit[] = []
  for (const tab of tabs) {
    if (matches(tab.title, query))
      hits.push({
        kind: 'tab',
        path: tab.file,
        tabId: tab.id,
        shapeId: null,
        title: tab.title,
        snippet: snippet(tab.title, query),
      })
  }
  for (const tab of tabs) {
    const store = (boards.get(tab.id)?.tldraw?.store ?? {}) as Record<string, ShapeRecord>
    const shapes = Object.values(store)
      .filter((r) => r.typeName === 'shape')
      .sort((a, b) => (a.y ?? 0) - (b.y ?? 0) || (a.x ?? 0) - (b.x ?? 0))
    for (const shape of shapes) {
      const text = shapeText({ type: shape.type, props: shape.props ?? {} })
      if (text && matches(text, query))
        hits.push({
          kind: 'shape',
          path: tab.file,
          tabId: tab.id,
          shapeId: shape.id,
          title: tab.title,
          snippet: snippet(text, query),
        })
    }
  }
  return hits.slice(0, 50)
}
