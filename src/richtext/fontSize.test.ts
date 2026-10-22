import { afterEach, expect, test } from 'vitest'
import { BODY_FONT_PX, FONT_PX_MAX, FONT_PX_MIN, H1_FONT_PX } from '../app/constants'
import { sheetEditor } from '../test/tiptap'
import { clampFontPx, currentFontPx, setFontPx, stepFontPx } from './fontSize'

let editor: ReturnType<typeof sheetEditor> | undefined
afterEach(() => editor?.destroy())

test('clamps to 6–96 and rounds', () => {
  expect(clampFontPx(2)).toBe(FONT_PX_MIN)
  expect(clampFontPx(500)).toBe(FONT_PX_MAX)
  expect(clampFontPx(13.6)).toBe(14)
  expect(clampFontPx(Number.NaN)).toBe(BODY_FONT_PX)
})

test('the size box shows the selection size: mark, heading, else body', () => {
  editor = sheetEditor('<h1>Big</h1><p>body</p>')
  editor.commands.setTextSelection(2)
  expect(currentFontPx(editor)).toBe(H1_FONT_PX)
  editor.commands.setTextSelection(7)
  expect(currentFontPx(editor)).toBe(BODY_FONT_PX)
  editor.commands.selectAll()
  setFontPx(editor, 20)
  expect(currentFontPx(editor)).toBe(20)
})

test('steps by one within the range', () => {
  editor = sheetEditor('<p>x</p>')
  editor.commands.selectAll()
  setFontPx(editor, FONT_PX_MAX)
  stepFontPx(editor, 1)
  expect(currentFontPx(editor)).toBe(FONT_PX_MAX)
  setFontPx(editor, FONT_PX_MIN)
  stepFontPx(editor, -1)
  expect(currentFontPx(editor)).toBe(FONT_PX_MIN)
})
