// Canvas actions shared by the toolbar, the context menu, the app menu and keys.
import { Box, DefaultColorStyle, type Editor, type TLShapeId, type VecLike } from 'tldraw'
import { DUPLICATE_OFFSET, OPEN_INSET } from '../app/constants'
import { sheetsInOrder } from '../shapes/sheet/geometry'
import { tokenMs, type Ink } from './palette'

/** Sets the ink for new items and recolors the selection (01 §5). */
export function setInk(editor: Editor, ink: Ink) {
  editor.markHistoryStoppingPoint('ink')
  if (editor.getSelectedShapeIds().length > 0) editor.setStyleForSelectedShapes(DefaultColorStyle, ink)
  editor.setStyleForNextShapes(DefaultColorStyle, ink)
}

export function currentInk(editor: Editor): Ink {
  const shared = editor.getSharedStyles().get(DefaultColorStyle)
  const value = shared?.type === 'shared' ? shared.value : editor.getStyleForNextShape(DefaultColorStyle)
  return value as Ink
}

/** ⌘D: copies offset by 24px down and right (01 §7). */
export function duplicateSelection(editor: Editor) {
  const ids = editor.getSelectedShapeIds()
  if (ids.length === 0) return
  editor.markHistoryStoppingPoint('duplicate')
  editor.duplicateShapes(ids, { x: DUPLICATE_OFFSET, y: DUPLICATE_OFFSET })
}

export function deleteSelection(editor: Editor) {
  const ids = editor.getSelectedShapeIds()
  if (ids.length === 0) return
  editor.markHistoryStoppingPoint('delete')
  editor.deleteShapes(ids)
}

export function bringSelectionToFront(editor: Editor) {
  const ids = editor.getSelectedShapeIds()
  if (ids.length === 0) return
  editor.markHistoryStoppingPoint('bring to front')
  editor.bringToFront(ids)
}

const zoomAnimation = () => ({ animation: { duration: tokenMs('dur-fast') } })

export function zoomIn(editor: Editor) {
  editor.zoomIn(undefined, zoomAnimation())
}

export function zoomOut(editor: Editor) {
  editor.zoomOut(undefined, zoomAnimation())
}

export function zoomReset(editor: Editor) {
  editor.resetZoom(undefined, zoomAnimation())
}

/** A cold open shows the first sheet's top-left corner at 100% (01 §6). */
export function showFirstSheet(editor: Editor) {
  const first = sheetsInOrder(editor)[0]
  const bounds: Box | undefined = first
    ? editor.getShapePageBounds(first.id)
    : (editor.getCurrentPageBounds() ?? undefined)
  if (!bounds) return
  editor.setCamera({ x: OPEN_INSET - bounds.x, y: OPEN_INSET - bounds.y, z: 1 }, { immediate: true })
}

/** Shape ids under a page point, top-most first. */
export function shapeAt(editor: Editor, point: VecLike): TLShapeId | null {
  return editor.getShapeAtPoint(point, { hitInside: true, margin: editor.getHitTestMargin() })?.id ?? null
}
