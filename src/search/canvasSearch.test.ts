import { createShapeId, toRichText, type Editor } from 'tldraw'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { headlessEditor } from '../test/headlessEditor'
import { findInEditor, revealShape } from './canvasSearch'

let editor: Editor
beforeEach(() => {
  editor = headlessEditor()
})
afterEach(() => editor.dispose())

test('matches come in reading order and a reveal selects the item', () => {
  const low = createShapeId()
  const high = createShapeId()
  editor.createShape({ id: low, type: 'geo', x: 0, y: 400, props: { richText: toRichText('Entropy of mixing') } })
  editor.createShape({ id: high, type: 'text', x: 50, y: 10, props: { richText: toRichText('entropy grows') } })
  editor.createShape({ type: 'geo', x: 0, y: 200, props: { richText: toRichText('Heat') } })
  expect(findInEditor(editor, 'ENTROPY')).toEqual([high, low])
  expect(findInEditor(editor, '  ')).toEqual([])
  revealShape(editor, low)
  expect(editor.getSelectedShapeIds()).toEqual([low])
  revealShape(editor, createShapeId())
  expect(editor.getSelectedShapeIds()).toEqual([low])
})
