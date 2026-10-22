import type { Editor } from '@tiptap/core'
import { BODY_FONT_PX, FONT_PX_MAX, FONT_PX_MIN, H1_FONT_PX, H2_FONT_PX } from '../app/constants'

export function clampFontPx(px: number): number {
  if (!Number.isFinite(px)) return BODY_FONT_PX
  return Math.min(FONT_PX_MAX, Math.max(FONT_PX_MIN, Math.round(px)))
}

/** The size at the selection: the `fontSize` mark, else the block's own size. */
export function currentFontPx(editor: Editor): number {
  const value = editor.getAttributes('textStyle').fontSize as string | undefined
  if (value) return clampFontPx(parseFloat(value))
  if (editor.isActive('heading', { level: 1 })) return H1_FONT_PX
  if (editor.isActive('heading', { level: 2 })) return H2_FONT_PX
  return BODY_FONT_PX
}

export function setFontPx(editor: Editor, px: number): boolean {
  return editor
    .chain()
    .focus()
    .setFontSize(`${clampFontPx(px)}px`)
    .run()
}

export function stepFontPx(editor: Editor, delta: number): boolean {
  return setFontPx(editor, currentFontPx(editor) + delta)
}
