// Side effects that keep a chain of sheets together (04 §3.5 step 6, §10).
import { createShapeId, type Editor, type TLShapeId, type VecLike } from 'tldraw'
import { PAGE_W } from '../../app/constants'
import { chainGap, chainOf, isSheet, sheetHeight } from './geometry'
import { EMPTY_DOC, type SheetShape } from './types'

/** Sheets created by the user this session; they drop in with the `ib-rise` animation once. */
export const freshSheets = new Set<TLShapeId>()

function restack(editor: Editor, chain: SheetShape[], w: number) {
  chain.slice(1).reduce((prev, sheet) => {
    const y = prev.y + sheetHeight(w) + chainGap(w)
    const next = { ...sheet, x: chain[0].x, y, props: { ...sheet.props, w } }
    if (sheet.x !== next.x || sheet.y !== y || sheet.props.w !== w) {
      editor.updateShape({ id: sheet.id, type: 'sheet', x: next.x, y, props: { w } })
    }
    return next
  }, chain[0])
}

export function registerChainSideEffects(editor: Editor): () => void {
  const offCreate = editor.sideEffects.registerAfterCreateHandler('shape', (shape, source) => {
    if (source === 'user' && isSheet(editor, shape)) freshSheets.add(shape.id)
  })
  const offChange = editor.sideEffects.registerAfterChangeHandler('shape', (prev, next, source) => {
    if (source !== 'user' || !isSheet(editor, prev) || !isSheet(editor, next)) return
    if (prev.props.w !== next.props.w) {
      // Resizing one sheet resizes the whole chain and re-stacks it with the scaled gap.
      const chain = chainOf(editor, next.props.chainId).map((s) => (s.id === next.id ? next : s))
      const first = chain[0]
      if (first.props.w !== next.props.w) {
        editor.updateShape({ id: first.id, type: 'sheet', props: { w: next.props.w } })
      }
      restack(editor, chainOf(editor, next.props.chainId), next.props.w)
      return
    }
    if (next.props.index !== 0 || (prev.x === next.x && prev.y === next.y)) return
    // Dragging the first sheet moves the chain; dragging a later sheet moves only that sheet.
    const dx = next.x - prev.x
    const dy = next.y - prev.y
    const followers = chainOf(editor, next.props.chainId).filter((s) => s.props.index > 0)
    const selected = new Set(editor.getSelectedShapeIds())
    const moving = followers.filter((s) => !selected.has(s.id))
    if (moving.length === 0) return
    editor.updateShapes(moving.map((s) => ({ id: s.id, type: 'sheet' as const, x: s.x + dx, y: s.y + dy })))
  })
  return () => {
    offCreate()
    offChange()
  }
}

/** A new one-sheet chain with its top-left at `point` (the L tool and "Add lined sheet here"). */
export function createSheetAt(editor: Editor, point: VecLike): TLShapeId {
  const id = createShapeId()
  editor.markHistoryStoppingPoint('add sheet')
  editor.createShape({
    id,
    type: 'sheet',
    x: point.x,
    y: point.y,
    props: { w: PAGE_W, doc: EMPTY_DOC, chainId: `c_${id.slice(6, 14)}`, index: 0, font: 'sans' },
  })
  editor.select(id)
  return id
}
