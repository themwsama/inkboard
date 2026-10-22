import type { JSONContent } from '@tiptap/core'
import { afterEach, describe, expect, test } from 'vitest'
import { sheetEditor, type } from '../test/tiptap'

let editor: ReturnType<typeof sheetEditor>
afterEach(() => editor.destroy())

const first = (): JSONContent => editor.getJSON().content![0]

describe('at line start', () => {
  test.each([
    ['- ', 'bulletList'],
    ['* ', 'bulletList'],
    ['1. ', 'orderedList'],
    ['[] ', 'taskList'],
  ])('"%s" starts a %s', (trigger, node) => {
    editor = sheetEditor()
    type(editor, `${trigger}item`)
    expect(first().type).toBe(node)
    expect(editor.state.doc.textContent).toBe('item')
  })

  test.each([
    ['# ', 1],
    ['## ', 2],
  ])('"%s" makes a level %i heading', (trigger, level) => {
    editor = sheetEditor()
    type(editor, `${trigger}Title`)
    expect(first()).toMatchObject({ type: 'heading', attrs: { level } })
  })

  test('a new checklist item is unchecked', () => {
    editor = sheetEditor()
    type(editor, '[] x')
    expect((first().content![0] as JSONContent).attrs!.checked).toBe(false)
  })
})

test('rules do not fire mid-line', () => {
  editor = sheetEditor()
  type(editor, 'see - this # and 1. that')
  expect(first().type).toBe('paragraph')
  expect(editor.getText()).toBe('see - this # and 1. that')
})

test('"->" becomes an arrow', () => {
  editor = sheetEditor()
  type(editor, 'a -> b')
  expect(editor.getText()).toBe('a → b')
})
