import type { Editor as TipTapEditor } from '@tiptap/core'
import { useEffect, useReducer } from 'react'
import { useEditor, useValue } from 'tldraw'

/** The TipTap editor tldraw is editing (a sheet or a text item), re-rendering on each transaction. */
export function useRichText(): TipTapEditor | null {
  const editor = useEditor()
  const tt = useValue('rich text editor', () => editor.getRichTextEditor() as TipTapEditor | null, [editor])
  const [, bump] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    if (!tt) return
    tt.on('transaction', bump)
    tt.on('blur', bump)
    return () => {
      tt.off('transaction', bump)
      tt.off('blur', bump)
    }
  }, [tt])
  return tt
}
