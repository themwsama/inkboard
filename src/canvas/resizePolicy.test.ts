import { createShapeId, type TLShapeId } from 'tldraw'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import {
  DOCUMENT_H,
  DOCUMENT_W,
  MIN_DOCUMENT_H,
  MIN_DOCUMENT_W,
  MIN_FILECARD_H,
  MIN_FILECARD_W,
  MIN_GEO,
  MIN_SHEET_W,
} from '../app/constants'
import { ALL_TEST_SHAPE_UTILS, headlessEditor } from '../test/headlessEditor'
import { BUILTIN_TYPES_IN_USE, clampScales, policyFor, RESIZE_POLICIES } from './resizePolicy'

let editor: ReturnType<typeof headlessEditor>
beforeEach(() => {
  editor = headlessEditor()
})
afterEach(() => editor.dispose())

describe('contract', () => {
  test('every shape type Inkboard creates has a policy and a resizable util', () => {
    for (const type of ['sheet', 'filecard', 'document', ...BUILTIN_TYPES_IN_USE]) {
      expect(policyFor(type), type).toBeDefined()
      expect(editor.getShapeUtil(type as 'geo').canResize({ type } as never), type).toBe(true)
    }
  })

  test('every Inkboard shape util has a policy', () => {
    const custom = ALL_TEST_SHAPE_UTILS.filter(
      (u) =>
        u.type === 'sheet' ||
        u.type === 'filecard' ||
        u.type === 'document' ||
        BUILTIN_TYPES_IN_USE.includes(u.type as never),
    )
    expect(custom.map((u) => u.type).every((t) => t in RESIZE_POLICIES)).toBe(true)
  })
})

describe('clampScales', () => {
  test('leaves scales above the minimum alone', () => {
    expect(clampScales(0.5, 0.5, 100, 100, { w: 24, h: 24 }, false)).toEqual({ scaleX: 0.5, scaleY: 0.5 })
  })

  test('clamps each axis to its minimum and keeps the flip direction', () => {
    expect(clampScales(0.1, -0.1, 100, 100, { w: 24, h: 24 }, false)).toEqual({ scaleX: 0.24, scaleY: -0.24 })
  })

  test('a locked ratio scales both axes by the same factor', () => {
    const { scaleX, scaleY } = clampScales(0.1, 0.1, 816, 1056, { w: 240 }, true)
    expect(scaleX).toBeCloseTo(240 / 816)
    expect(scaleY).toBeCloseTo(240 / 816)
  })

  test('a minimum longer side applies to the longer side only', () => {
    const { scaleX, scaleY } = clampScales(0.01, 0.01, 200, 50, { side: 8 }, false)
    expect(200 * scaleX).toBeCloseTo(8)
    expect(50 * scaleY).toBeCloseTo(2)
  })

  test('a shape already under its minimum may not shrink further but stays as is', () => {
    expect(clampScales(1, 1, 10, 10, { w: 24, h: 24 }, false)).toEqual({ scaleX: 1, scaleY: 1 })
  })
})

describe('resizing through the editor', () => {
  function create(type: string, props: Record<string, unknown>): TLShapeId {
    const id = createShapeId()
    editor.createShape({ id, type, x: 0, y: 0, props } as never)
    return id
  }

  test('a geo stops at its minimum size', () => {
    const id = create('geo', { w: 100, h: 100 })
    editor.resizeShape(id, { x: 0.01, y: 0.01 })
    const b = editor.getShapePageBounds(id)!
    expect(b.w).toBeCloseTo(MIN_GEO)
    expect(b.h).toBeCloseTo(MIN_GEO)
  })

  test('a file card resizes freely and stops at 160 × 48', () => {
    const id = create('filecard', { ref: { type: 'link', linkId: 'l_3f2a' } })
    editor.resizeShape(id, { x: 1.5, y: 1 })
    expect(editor.getShapePageBounds(id)!.w).toBeCloseTo(360)
    editor.resizeShape(id, { x: 0.01, y: 0.02 })
    const b = editor.getShapePageBounds(id)!
    expect(b.w).toBeCloseTo(MIN_FILECARD_W)
    expect(b.h).toBeCloseTo(MIN_FILECARD_H)
  })

  test('a document resizes freely and stops at 160 × 120', () => {
    const id = create('document', { ref: { type: 'link', linkId: 'l_3f2a' }, kind: 'pdf' })
    editor.resizeShape(id, { x: 1.5, y: 0.5 })
    expect(editor.getShapePageBounds(id)!.w).toBeCloseTo(DOCUMENT_W * 1.5)
    expect(editor.getShapePageBounds(id)!.h).toBeCloseTo(DOCUMENT_H * 0.5)
    editor.resizeShape(id, { x: 0.01, y: 0.02 })
    const b = editor.getShapePageBounds(id)!
    expect(b.w).toBeCloseTo(MIN_DOCUMENT_W)
    expect(b.h).toBeCloseTo(MIN_DOCUMENT_H)
  })

  test('a sheet keeps its page ratio and stops at its minimum width', () => {
    const id = create('sheet', {})
    const before = editor.getShapePageBounds(id)!
    editor.resizeShape(id, { x: 0.5, y: 0.2 })
    const half = editor.getShapePageBounds(id)!
    expect(half.h / half.w).toBeCloseTo(before.h / before.w, 3)
    editor.resizeShape(id, { x: 0.01, y: 0.01 })
    expect(editor.getShapePageBounds(id)!.w).toBeCloseTo(MIN_SHEET_W)
  })
})
