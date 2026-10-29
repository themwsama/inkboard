// ⌘F on the canvas: the items of the current tab whose text matches, in reading order, and moving
// the view to one of them.
import type { Editor, TLShapeId } from 'tldraw'
import { tokenMs } from '../canvas/palette'
import { matches, shapeText } from './text'

export function findInEditor(editor: Editor, query: string): TLShapeId[] {
  if (!query.trim()) return []
  return editor
    .getCurrentPageShapes()
    .filter((shape) => matches(shapeText(shape as never), query))
    .map((shape) => ({ id: shape.id, bounds: editor.getShapePageBounds(shape.id) }))
    .sort((a, b) => (a.bounds?.y ?? 0) - (b.bounds?.y ?? 0) || (a.bounds?.x ?? 0) - (b.bounds?.x ?? 0))
    .map((match) => match.id)
}

/** Selects an item and brings it to the middle of the view, without zooming. */
export function revealShape(editor: Editor, id: TLShapeId): void {
  const bounds = editor.getShapePageBounds(id)
  if (!bounds) return
  editor.select(id)
  const duration = tokenMs('dur-base')
  editor.centerOnPoint(bounds.center, duration ? { animation: { duration } } : undefined)
}
