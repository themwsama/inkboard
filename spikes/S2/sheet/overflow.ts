import type { Editor as TipTapEditor, JSONContent } from '@tiptap/core'
import { createShapeId, type Editor, type TLShapeId } from 'tldraw'
import { CHAIN_GAP, WRITING_H } from './constants'
import { sheetHeight } from './geometry'
import { handoff, pendingCaret, sheetEditors } from './registry'
import { EMPTY_DOC, type SheetShape } from './types'

const MAX_PASSES = 8

function blockBottoms(tt: TipTapEditor): number[] {
  const dom = tt.view.dom as HTMLElement
  return Array.from(dom.children).map((c) => {
    const el = c as HTMLElement
    return el.offsetTop + el.offsetHeight
  })
}

function chainOf(editor: Editor, chainId: string): SheetShape[] {
  return editor
    .getCurrentPageShapes()
    .filter((s): s is SheetShape => editor.isShapeOfType(s, 'sheet') && s.props.chainId === chainId)
    .sort((a, b) => a.props.index - b.props.index)
}

function isEmptyDoc(doc: JSONContent) {
  const c = doc.content ?? []
  return c.length === 0 || (c.length === 1 && c[0].type === 'paragraph' && !c[0].content?.length)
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
    y: sheet.y + sheetHeight(sheet.props.w) + CHAIN_GAP * (sheet.props.w / 816),
    props: { w: sheet.props.w, doc: EMPTY_DOC, chainId: sheet.props.chainId, index: sheet.props.index + 1 },
  })
  return editor.getShape(id) as SheetShape
}

const LINE_PX = 16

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
  const dom = tt.view.dom as HTMLElement
  const top = (dom.children[k] as HTMLElement).offsetTop
  if (WRITING_H - top >= LINE_PX) {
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
  const tail = doc.cut(split.pos).toJSON() as JSONContent
  const caret = selection.from >= split.pos ? selection.from - split.pos + split.openDepth : null
  tt.chain().command(({ tr }) => {
    tr.delete(split.pos, doc.content.size)
    return true
  }).run()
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
  const mine = isEmptyDoc(tt.getJSON()) ? [] : (tt.getJSON().content ?? [])
  const sel = tt.state.selection.from
  tt.commands.setContent({ type: 'doc', content: [...mine, first] }, { emitUpdate: false })
  tt.commands.setTextSelection(Math.min(sel, tt.state.doc.content.size))
  editor.updateShape({ id: sheet.id, type: 'sheet', props: { doc: tt.getJSON() } })
  editor.updateShape({ id: next.id, type: 'sheet', props: { doc: rest.length ? { type: 'doc', content: rest } : EMPTY_DOC } })
  return true
}

/** Re-flow one sheet against its successor (04 §3.5). Runs synchronously after layout. */
export function reflow(editor: Editor, sheetId: TLShapeId) {
  const tt = sheetEditors.get(sheetId)
  if (!tt) return
  editor.run(() => {
    for (let i = 0; i < MAX_PASSES; i++) {
      const sheet = editor.getShape(sheetId) as SheetShape | undefined
      if (!sheet) return
      if (pushOverflow(editor, sheet, tt)) {
        editor.updateShape({ id: sheet.id, type: 'sheet', props: { doc: tt.getJSON() } })
        continue
      }
      if (!pullUnderflow(editor, sheet, tt)) return
    }
  })
}
