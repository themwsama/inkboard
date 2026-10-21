import type { Editor, VecLike } from 'tldraw'
import { MARGIN_BOTTOM, MARGIN_TOP, MARGIN_X, PAGE_H, PAGE_W } from './constants'
import type { SheetShape } from './types'

export function sheetHeight(w: number) {
  return (w * PAGE_H) / PAGE_W
}

/** True when a page-space point is inside the sheet's writing rect (page minus margins). */
export function isInWritingRect(editor: Editor, sheet: SheetShape, pagePoint: VecLike) {
  const local = editor.getPointInShapeSpace(sheet, pagePoint)
  const scale = sheet.props.w / PAGE_W
  const x = local.x / scale
  const y = local.y / scale
  return x >= MARGIN_X && x <= PAGE_W - MARGIN_X && y >= MARGIN_TOP && y <= PAGE_H - MARGIN_BOTTOM
}

export function getSheetAt(editor: Editor, pagePoint: VecLike): SheetShape | undefined {
  const hit = editor.getShapeAtPoint(pagePoint, { hitInside: true, margin: 0 })
  return hit && editor.isShapeOfType(hit, 'sheet') ? hit : undefined
}
