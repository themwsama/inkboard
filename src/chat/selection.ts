// What the chat sends about the canvas: the selected items with their text (05 §4, §9).
import { useSyncExternalStore } from 'react'
import { useValue, type Editor, type TLShape } from 'tldraw'
import { activeEditor, subscribeActiveEditor } from '../canvas/activeEditor'
import type { ChatSelectionItem } from '../ipc/types'

/** Text of a TipTap JSON document (a sheet's `doc`), paragraphs on their own lines. */
export function docText(node: unknown): string {
  if (!node || typeof node !== 'object') return ''
  const { text, content } = node as { text?: unknown; content?: unknown }
  if (typeof text === 'string') return text
  if (!Array.isArray(content)) return ''
  const parts = content.map(docText)
  const isBlock = content.some((c) => c && typeof c === 'object' && 'content' in c)
  return parts.join(isBlock ? '\n' : '').trim()
}

function shapeText(editor: Editor, shape: TLShape): string | undefined {
  const text =
    shape.type === 'sheet' ? docText((shape.props as { doc?: unknown }).doc) : editor.getShapeUtil(shape).getText(shape)
  return text?.trim() || undefined
}

/** The selection at send time. */
export function selectionItems(editor: Editor | null): ChatSelectionItem[] {
  if (!editor) return []
  return editor.getSelectedShapes().map((shape) => ({ id: shape.id, kind: shape.type, text: shapeText(editor, shape) }))
}

export function useActiveEditor(): Editor | null {
  return useSyncExternalStore(subscribeActiveEditor, activeEditor, () => null)
}

/** The selected shape types, as one string so the chat re-renders only when they change. */
export function useSelectionKinds(editor: Editor | null): string[] {
  const key = useValue(
    'chat selection',
    () =>
      editor
        ?.getSelectedShapes()
        .map((s) => s.type)
        .join(',') ?? '',
    [editor],
  )
  return key ? key.split(',') : []
}
