import { expect, test } from 'vitest'
import { assignKey, DEFAULT_KEYMAP } from './keymap'
import { PAGE_W } from '../app/constants'
import { isEmptyDoc, type SheetShape } from '../shapes/sheet/types'
import { headlessEditor } from '../test/headlessEditor'
import { fillTemplate, welcomeDoc } from './templates'

const textOf = (node: { text?: string; content?: unknown[] }): string =>
  (node.text ?? '') + (node.content ?? []).map((c) => textOf(c as never)).join('')

test('the Getting started sheet lists the current tool keys', () => {
  expect(textOf(welcomeDoc(DEFAULT_KEYMAP))).toContain('P  Pen')
  const remapped = assignKey(DEFAULT_KEYMAP, 'pen', 'q')
  expect(textOf(welcomeDoc(remapped))).toContain('Q  Pen')
})

test('it opens with the welcome heading and ends with a checklist', () => {
  const doc = welcomeDoc(DEFAULT_KEYMAP)
  expect(doc.content![0]).toMatchObject({ type: 'heading', attrs: { level: 1 } })
  expect(doc.content!.at(-1)!.type).toBe('taskList')
})

test('fillTemplate makes one full-size sheet without an undo step', () => {
  const editor = headlessEditor()
  const id = fillTemplate(editor, 'welcome', DEFAULT_KEYMAP)
  const sheet = editor.getShape<SheetShape>(id)!
  expect(sheet.props).toMatchObject({ w: PAGE_W, index: 0, font: 'sans' })
  expect(sheet.props.doc).toEqual(welcomeDoc(DEFAULT_KEYMAP))
  expect(editor.getCanUndo()).toBe(false)
  const blank = editor.getShape<SheetShape>(fillTemplate(editor, undefined, DEFAULT_KEYMAP))!
  expect(isEmptyDoc(blank.props.doc)).toBe(true)
  editor.dispose()
})
