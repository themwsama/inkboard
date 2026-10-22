// Overflow and underflow between chained sheets (04 §3.5), ported from spike S2 with the continuation
// attribute added: a block split across two sheets rejoins when its second half is pulled back.
import type { Editor as TipTapEditor, JSONContent } from '@tiptap/core'
import { createShapeId, type Editor, type TLShapeId } from 'tldraw'
import { LINE_PITCH, WRITING_H } from '../../app/constants'
import { chainGap, chainOf, sheetHeight } from './geometry'
import { handoff, pendingCaret, sheetEditors } from './registry'
import { EMPTY_DOC, isEmptyDoc, type SheetShape } from './types'

const MAX_PASSES = 8
const TEXTBLOCKS = new Set(['paragraph', 'heading'])

function blockBottoms(tt: TipTapEditor): number[] {
  return Array.from(tt.view.dom.children).map((c) => {
    const el = c as HTMLElement
    return el.offsetTop + el.offsetHeight
  })
}

/** Sets `continued` on the first textblock of a block (descending first children). */
export function withContinued(block: JSONContent, continued: boolean): JSONContent {
  if (block.type && TEXTBLOCKS.has(block.type)) return { ...block, attrs: { ...block.attrs, continued } }
  const [first, ...rest] = block.content ?? []
  return first ? { ...block, content: [withContinued(first, continued), ...rest] } : block
}

/** The depth of the first textblock in `block` when it is marked continued, else 0. */
export function continuedDepth(block: JSONContent): number {
  let node: JSONContent | undefined = block
  for (let depth = 1; node; depth++) {
    if (node.type && TEXTBLOCKS.has(node.type)) return node.attrs?.continued ? depth : 0
    node = node.content?.[0]
  }
  return 0
}

/** True when `a`'s last-child chain and `b`'s first-child chain have the same node types to `depth`. */
export function canRejoin(a: JSONContent | undefined, b: JSONContent | undefined, depth: number): boolean {
  for (let d = 0; d < depth; d++) {
    if (!a || !b || a.type !== b.type) return false
    a = a.content?.[a.content.length - 1]
    b = b.content?.[0]
  }
  return true
}

function nextSheet(editor: Editor, sheet: SheetShape, create: boolean): SheetShape | undefined {
  const chain = chainOf(editor, sheet.props.chainId)
  const next = chain.find((s) => s.props.index === sheet.props.index + 1)
  if (next || !create) return next
  const id = createShapeId()
  editor.createShape({
    id,
    type: 'sheet',
    x: sheet.x,
    y: sheet.y + sheetHeight(sheet.props.w) + chainGap(sheet.props.w),
    props: {
      w: sheet.props.w,
      doc: EMPTY_DOC,
      chainId: sheet.props.chainId,
      index: sheet.props.index + 1,
      font: sheet.props.font,
    },
  })
  return editor.getShape<SheetShape>(id)
}

/**
 * First doc position inside [from, to) whose line starts at or below the writing limit.
 * Uses coordsAtPos (getClientRects), which works for sheets outside the viewport,
 * unlike posAtCoords (elementFromPoint).
 */
function firstPosBelow(tt: TipTapEditor, from: number, to: number): number | null {
  const dom = tt.view.dom as HTMLElement
  const rect = dom.getBoundingClientRect()
  const scale = rect.height / dom.offsetHeight || 1
  const yOf = (pos: number) => (tt.view.coordsAtPos(pos, 1).top - rect.top) / scale
  let lo = from + 1
  let hi = to - 1
  if (yOf(hi) < WRITING_H) return null
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (yOf(mid) >= WRITING_H - 1) hi = mid
    else lo = mid + 1
  }
  return lo
}

/** Position where the doc must be split, or null when it fits. */
function findSplit(tt: TipTapEditor): { pos: number; openDepth: number } | null {
  const bottoms = blockBottoms(tt)
  const k = bottoms.findIndex((b) => b > WRITING_H)
  if (k < 0) return null
  let blockStart = 0
  for (let i = 0; i < k; i++) blockStart += tt.state.doc.child(i).nodeSize
  const top = (tt.view.dom.children[k] as HTMLElement).offsetTop
  if (WRITING_H - top >= LINE_PITCH) {
    // The block starts on this page: split it at the first line that crosses the limit.
    const pos = firstPosBelow(tt, blockStart, blockStart + tt.state.doc.child(k).nodeSize)
    if (pos !== null && pos > blockStart + 1) {
      const $pos = tt.state.doc.resolve(pos)
      if ($pos.parent.isTextblock) return { pos, openDepth: $pos.depth }
    }
  }
  if (k === 0) return null
  return { pos: blockStart, openDepth: 0 }
}

function prependDoc(tail: JSONContent, doc: JSONContent): JSONContent {
  const rest = isEmptyDoc(doc) ? [] : (doc.content ?? [])
  return { type: 'doc', content: [...(tail.content ?? []), ...rest] }
}

function pushOverflow(editor: Editor, sheet: SheetShape, tt: TipTapEditor): boolean {
  const split = findSplit(tt)
  if (!split) return false
  const { doc, selection } = tt.state
  const cut = doc.cut(split.pos).toJSON() as JSONContent
  const [first, ...others] = cut.content ?? []
  const tail = first ? { ...cut, content: [withContinued(first, split.openDepth > 0), ...others] } : cut
  const caret = selection.from >= split.pos ? selection.from - split.pos + split.openDepth : null
  tt.chain()
    .command(({ tr }) => {
      tr.delete(split.pos, doc.content.size)
      return true
    })
    .run()
  const next = nextSheet(editor, sheet, true)!
  const nextDoc = prependDoc(tail, next.props.doc)
  editor.updateShape({ id: next.id, type: 'sheet', props: { doc: nextDoc } })
  if (caret !== null && editor.getEditingShapeId() === sheet.id) moveCaret(editor, sheet.id, next.id, nextDoc, caret)
  return true
}

/** Moves editing and the caret to the next sheet in the same task, so no keystroke is lost. */
function moveCaret(editor: Editor, fromId: TLShapeId, toId: TLShapeId, doc: JSONContent, caret: number) {
  editor.select(toId)
  editor.setEditingShape(toId)
  const nextTt = sheetEditors.get(toId)
  if (!nextTt) {
    // Created this frame: its editor mounts on the next render. Buffer keys until then.
    pendingCaret.set(toId, caret)
    handoff.from = fromId
    handoff.to = toId
    handoff.buffer = []
    return
  }
  nextTt.commands.setContent(doc, { emitUpdate: false })
  nextTt.setEditable(true, false)
  nextTt.commands.setTextSelection(Math.min(caret, nextTt.state.doc.content.size))
  nextTt.view.focus()
  editor.setRichTextEditor(nextTt)
}

/** Appends `first` to this sheet's doc and, when it continues the last block, joins the two halves. */
function appendBlock(tt: TipTapEditor, first: JSONContent) {
  const mineJson = tt.getJSON()
  const mine = isEmptyDoc(mineJson) ? [] : (mineJson.content ?? [])
  const depth = continuedDepth(first)
  const rejoin = depth > 0 && canRejoin(mine[mine.length - 1], first, depth)
  const sel = tt.state.selection.from
  tt.commands.setContent({ type: 'doc', content: [...mine, withContinued(first, false)] }, { emitUpdate: false })
  if (rejoin) {
    let boundary = 0
    for (let i = 0; i < mine.length; i++) boundary += tt.state.doc.child(i).nodeSize
    tt.chain()
      .command(({ tr }) => {
        tr.join(boundary, depth)
        return true
      })
      .run()
  }
  tt.commands.setTextSelection(Math.min(sel, tt.state.doc.content.size))
}

function pullUnderflow(editor: Editor, sheet: SheetShape, tt: TipTapEditor): boolean {
  const next = nextSheet(editor, sheet, false)
  if (!next) return false
  const nextTt = sheetEditors.get(next.id)
  const bottoms = blockBottoms(tt)
  const used = isEmptyDoc(tt.getJSON()) ? 0 : (bottoms[bottoms.length - 1] ?? 0)
  if (isEmptyDoc(next.props.doc)) {
    const chain = chainOf(editor, sheet.props.chainId)
    const holdsCaret = editor.getEditingShapeId() === next.id || handoff.to === next.id
    if (chain[chain.length - 1].id === next.id && !holdsCaret) editor.deleteShape(next.id)
    return false
  }
  const firstEl = nextTt?.view.dom.children[0] as HTMLElement | undefined
  const h = firstEl ? firstEl.offsetHeight : Infinity
  if (used + h > WRITING_H) return false
  const [first, ...rest] = next.props.doc.content ?? []
  appendBlock(tt, first)
  editor.updateShape({ id: sheet.id, type: 'sheet', props: { doc: tt.getJSON() } })
  editor.updateShape({
    id: next.id,
    type: 'sheet',
    props: { doc: rest.length ? { type: 'doc', content: rest } : EMPTY_DOC },
  })
  return true
}

/** Re-flow one sheet against its successor (04 §3.5). Runs synchronously after layout. */
export function reflow(editor: Editor, sheetId: TLShapeId) {
  const tt = sheetEditors.get(sheetId)
  if (!tt) return
  editor.run(() => {
    for (let i = 0; i < MAX_PASSES; i++) {
      const sheet = editor.getShape<SheetShape>(sheetId)
      if (!sheet) return
      if (pushOverflow(editor, sheet, tt)) {
        editor.updateShape({ id: sheet.id, type: 'sheet', props: { doc: tt.getJSON() } })
        continue
      }
      if (!pullUnderflow(editor, sheet, tt)) return
    }
  })
}
