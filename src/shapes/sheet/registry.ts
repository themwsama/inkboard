import type { Editor as TipTapEditor, JSONContent } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { TLShapeId } from 'tldraw'

/** Live TipTap editor per mounted sheet, so overflow can measure neighbours. */
export const sheetEditors = new Map<TLShapeId, TipTapEditor>()

/**
 * Caret handoff to a sheet whose editor is not mounted yet (created by overflow this frame).
 * Keys typed meanwhile are buffered in the old editor and replayed into the new one.
 */
export const handoff: { from: TLShapeId | null; to: TLShapeId | null; buffer: string[] } = {
  from: null,
  to: null,
  buffer: [],
}

/** Caret to restore when a sheet becomes the editing shape after a re-flow. */
export const pendingCaret = new Map<TLShapeId, number>()

/** Screen point of the click that started editing a sheet; the sheet's editor places the caret there. */
export const caretPoints = new Map<TLShapeId, { x: number; y: number }>()

const blockJson = new WeakMap<ProseMirrorNode, JSONContent>()

/**
 * The editor's doc as TipTap JSON. ProseMirror keeps unchanged blocks as the same nodes, so their
 * JSON is reused too: each write and undo entry then holds only the blocks that changed.
 */
export function sheetDoc(tt: TipTapEditor): JSONContent {
  const content: JSONContent[] = []
  tt.state.doc.forEach((block) => {
    let json = blockJson.get(block)
    if (!json) {
      json = block.toJSON() as JSONContent
      blockJson.set(block, json)
    }
    content.push(json)
  })
  return { type: 'doc', content }
}

/** Loads `doc` into the editor; blocks that parse back unchanged keep `doc`'s JSON, so it stays shared. */
export function loadSheetDoc(tt: TipTapEditor, doc: JSONContent) {
  tt.commands.setContent(doc, { emitUpdate: false })
  const blocks = doc.content ?? []
  tt.state.doc.forEach((block, _, i) => {
    const json = blocks[i]
    if (json && block.eq(tt.schema.nodeFromJSON(json))) blockJson.set(block, json)
  })
}
