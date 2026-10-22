import { afterEach, expect, test, vi } from 'vitest'
import { LINK_REQUEST_EVENT } from './docsKeymap'
import { html, MOD, press, sheetEditor, type } from '../test/tiptap'

let editor: ReturnType<typeof sheetEditor>
afterEach(() => editor.destroy())

test('Tab nests a list item and Shift+Tab lifts it back', () => {
  editor = sheetEditor()
  type(editor, '- one')
  press(editor, 'Enter')
  type(editor, 'two')
  press(editor, 'Tab')
  expect(html(editor)).toContain('<ul><li><p>one</p><ul><li><p>two</p></li></ul></li></ul>')
  press(editor, 'Tab', { shiftKey: true })
  expect(html(editor)).toBe('<ul><li><p>one</p></li><li><p>two</p></li></ul>')
})

test('Tab outside a list inserts four spaces', () => {
  editor = sheetEditor()
  type(editor, 'a')
  press(editor, 'Tab')
  expect(editor.getText()).toBe('a    ')
})

test('Enter on an empty list item leaves the list', () => {
  editor = sheetEditor()
  type(editor, '- one')
  press(editor, 'Enter')
  press(editor, 'Enter')
  type(editor, 'after')
  expect(editor.getJSON().content!.at(-1)).toMatchObject({ type: 'paragraph', content: [{ text: 'after' }] })
})

test('Backspace at the start of a list item lifts it out', () => {
  editor = sheetEditor()
  type(editor, '- one')
  editor.commands.setTextSelection(3)
  press(editor, 'Backspace')
  expect(editor.getJSON().content![0].type).toBe('paragraph')
})

test('⌘⇧. and ⌘⇧, step the font size', () => {
  editor = sheetEditor('<p>size</p>')
  editor.commands.selectAll()
  press(editor, '.', { ...MOD, shiftKey: true })
  expect(editor.getAttributes('textStyle').fontSize).toBe('14px')
  press(editor, ',', { ...MOD, shiftKey: true })
  press(editor, ',', { ...MOD, shiftKey: true })
  expect(editor.getAttributes('textStyle').fontSize).toBe('12px')
})

test('format keys toggle strike and highlight, and ⌘\\ clears formatting', () => {
  editor = sheetEditor('<h2>word</h2>')
  editor.commands.selectAll()
  press(editor, 'x', { ...MOD, shiftKey: true })
  press(editor, 'h', { ...MOD, shiftKey: true })
  expect(editor.isActive('strike')).toBe(true)
  expect(editor.isActive('highlight')).toBe(true)
  press(editor, '\\', MOD)
  expect(html(editor)).toBe('<p>word</p>')
})

test('alignment keys set the paragraph alignment', () => {
  editor = sheetEditor('<p>a</p>')
  press(editor, 'e', { ...MOD, shiftKey: true })
  expect(editor.getAttributes('paragraph').textAlign).toBe('center')
  press(editor, 'r', { ...MOD, shiftKey: true })
  expect(editor.getAttributes('paragraph').textAlign).toBe('right')
  press(editor, 'l', { ...MOD, shiftKey: true })
  expect(editor.getAttributes('paragraph').textAlign).toBe('left')
})

test('⌘K asks the sheet for the link popover', () => {
  editor = sheetEditor('<p>a</p>')
  const heard = vi.fn()
  editor.view.dom.addEventListener(LINK_REQUEST_EVENT, heard)
  press(editor, 'k', MOD)
  expect(heard).toHaveBeenCalledOnce()
})
