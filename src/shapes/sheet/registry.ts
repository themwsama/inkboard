import type { Editor as TipTapEditor } from '@tiptap/core'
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
