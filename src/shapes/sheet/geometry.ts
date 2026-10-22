import type { Editor, TLShape, VecLike } from 'tldraw'
import { CHAIN_GAP, MARGIN_BOTTOM, MARGIN_TOP, MARGIN_X, PAGE_H, PAGE_W } from '../../app/constants'
import type { SheetShape } from './types'

export function sheetHeight(w: number): number {
  return (w * PAGE_H) / PAGE_W
}

/** The gap below a sheet before the next one in its chain, scaled with the sheet. */
export function chainGap(w: number): number {
  return CHAIN_GAP * (w / PAGE_W)
}

export function isSheet(editor: Editor, shape: TLShape | undefined): shape is SheetShape {
  return !!shape && editor.isShapeOfType(shape, 'sheet')
}

/** True when a page-space point is inside the sheet's writing rect (page minus margins). */
export function isInWritingRect(editor: Editor, sheet: SheetShape, pagePoint: VecLike): boolean {
  const local = editor.getPointInShapeSpace(sheet, pagePoint)
  const scale = sheet.props.w / PAGE_W
  const x = local.x / scale
  const y = local.y / scale
  return x >= MARGIN_X && x <= PAGE_W - MARGIN_X && y >= MARGIN_TOP && y <= PAGE_H - MARGIN_BOTTOM
}

/** The sheet under a page point, when the top-most item there is a sheet. */
export function getSheetAt(editor: Editor, pagePoint: VecLike): SheetShape | undefined {
  const hit = editor.getShapeAtPoint(pagePoint, { hitInside: true, margin: 0 })
  return isSheet(editor, hit) ? hit : undefined
}

export function chainOf(editor: Editor, chainId: string): SheetShape[] {
  return editor
    .getCurrentPageShapes()
    .filter((s): s is SheetShape => isSheet(editor, s) && s.props.chainId === chainId)
    .sort((a, b) => a.props.index - b.props.index)
}

/** All sheets in reading order: chain by chain, chains ordered by their first sheet's position. */
export function sheetsInOrder(editor: Editor): SheetShape[] {
  const sheets = editor.getCurrentPageShapes().filter((s): s is SheetShape => isSheet(editor, s))
  const heads = sheets.filter((s) => s.props.index === 0).sort((a, b) => a.y - b.y || a.x - b.x)
  const seen = new Set<string>()
  const ordered = heads.flatMap((head) => {
    seen.add(head.props.chainId)
    return chainOf(editor, head.props.chainId)
  })
  return [...ordered, ...sheets.filter((s) => !seen.has(s.props.chainId))]
}
