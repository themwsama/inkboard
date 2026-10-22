import { createShapeId, type TLRecord } from 'tldraw'
import { describe, expect, test } from 'vitest'
import { headlessEditor } from '../test/headlessEditor'
import { mergeFromDisk, planMerge } from './externalMerge'

const rec = (id: string, x = 0) => ({ id, typeName: 'shape', x }) as unknown as TLRecord
const byId = (...records: TLRecord[]) => Object.fromEntries(records.map((r) => [r.id, r]))

test('puts records added or changed on disk and skips unchanged ones', () => {
  const plan = planMerge(byId(rec('a'), rec('b')), byId(rec('a'), rec('b', 5), rec('c')), new Set())
  expect(plan.put.map((r) => r.id).sort()).toEqual(['b', 'c'])
  expect(plan.remove).toEqual([])
})

test('removes records deleted on disk', () => {
  const plan = planMerge(byId(rec('a'), rec('b')), byId(rec('a')), new Set())
  expect(plan.remove).toEqual(['b'])
})

test('a local unsaved record is kept when the disk no longer has it', () => {
  const plan = planMerge(byId(rec('a'), rec('new')), byId(rec('a')), new Set(['new']))
  expect(plan.remove).toEqual([])
})

test('an identical disk file plans nothing', () => {
  const same = byId(rec('a', 1), rec('b', 2))
  expect(planMerge(same, structuredClone(same), new Set())).toEqual({ put: [], remove: [] })
})

describe('mergeFromDisk', () => {
  function storeWithShape() {
    const editor = headlessEditor()
    editor.createShape({ id: createShapeId('a'), type: 'geo', x: 0, y: 0 })
    return editor
  }

  test('applies a changed file as a remote change, so it is not saved back', () => {
    const editor = storeWithShape()
    const snapshot = editor.store.getStoreSnapshot('document')
    const records = snapshot.store as Record<string, TLRecord>
    const disk = { ...snapshot, store: { ...records, 'shape:a': { ...records['shape:a'], x: 300 } } }
    let userChanges = 0
    editor.store.listen(() => userChanges++, { source: 'user', scope: 'document' })
    expect(mergeFromDisk(editor.store, disk as never, new Set())).toBe(true)
    expect(editor.getShape(createShapeId('a'))!.x).toBe(300)
    expect(userChanges).toBe(0)
    expect(mergeFromDisk(editor.store, disk as never, new Set())).toBe(false)
    editor.dispose()
  })

  test('throws a readable error for a file from an unknown future schema', () => {
    const editor = storeWithShape()
    const disk = editor.store.getStoreSnapshot('document')
    const future = { ...disk, schema: { ...disk.schema, sequences: { 'com.tldraw.shape': 999 } } }
    expect(() => mergeFromDisk(editor.store, future as never, new Set())).toThrow(/could not be read/)
    editor.dispose()
  })
})
