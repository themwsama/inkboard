import { createShapeId, type Editor, type TLShapeId } from 'tldraw'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { MARGIN_TOP, MARGIN_X, PAGE_W } from '../../app/constants'
import { headlessEditor } from '../../test/headlessEditor'
import { chainOf, isInWritingRect, isSheet, sheetsInOrder } from './geometry'
import type { SheetShape } from './types'

let editor: Editor
beforeEach(() => {
  editor = headlessEditor()
})
afterEach(() => editor.dispose())

function sheet(chainId: string, index: number, x: number, y: number): TLShapeId {
  const id = createShapeId()
  editor.createShape({ id, type: 'sheet', x, y, props: { chainId, index } })
  return id
}

test('chainOf returns a chain sorted by index', () => {
  const b = sheet('c1', 1, 0, 1100)
  const a = sheet('c1', 0, 0, 0)
  sheet('c2', 0, 900, 0)
  expect(chainOf(editor, 'c1').map((s) => s.id)).toEqual([a, b])
})

test('sheetsInOrder reads chain by chain, chains by their first sheet position', () => {
  const lower = sheet('low', 0, 0, 2000)
  const top2 = sheet('top', 1, 0, 1100)
  const top1 = sheet('top', 0, 0, 0)
  const orphan = sheet('orphan', 3, 900, 0)
  expect(sheetsInOrder(editor).map((s) => s.id)).toEqual([top1, top2, lower, orphan])
})

test('isSheet tells sheets from other shapes', () => {
  const s = sheet('c', 0, 0, 0)
  const geo = createShapeId()
  editor.createShape({ id: geo, type: 'geo', x: 0, y: 0 })
  expect(isSheet(editor, editor.getShape(s))).toBe(true)
  expect(isSheet(editor, editor.getShape(geo))).toBe(false)
  expect(isSheet(editor, undefined)).toBe(false)
})

test('the writing rect excludes the page margins, at any sheet size', () => {
  const id = sheet('c', 0, 0, 0)
  const s = editor.getShape<SheetShape>(id)!
  expect(isInWritingRect(editor, s, { x: MARGIN_X + 1, y: MARGIN_TOP + 1 })).toBe(true)
  expect(isInWritingRect(editor, s, { x: MARGIN_X - 1, y: MARGIN_TOP + 1 })).toBe(false)
  editor.updateShape({ id, type: 'sheet', props: { w: PAGE_W / 2 } })
  const half = editor.getShape<SheetShape>(id)!
  expect(isInWritingRect(editor, half, { x: MARGIN_X / 2 + 1, y: MARGIN_TOP / 2 + 1 })).toBe(true)
  expect(isInWritingRect(editor, half, { x: MARGIN_X + 1, y: 10 })).toBe(false)
})
