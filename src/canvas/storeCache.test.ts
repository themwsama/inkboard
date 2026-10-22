import { createShapeId, type TLRecord } from 'tldraw'
import { beforeEach, expect, test, vi } from 'vitest'
import { headlessEditor } from '../test/headlessEditor'
import type { BoardFile } from '../ipc/types'

const boardLoad = vi.fn()
const boardSave = vi.fn()
vi.mock('../ipc/commands', () => ({
  core: {
    boardLoad: (...a: unknown[]) => boardLoad(...a),
    boardSave: (...a: unknown[]) => boardSave(...a),
    logWrite: vi.fn(() => Promise.resolve()),
  },
}))

const { adoptBoard, externalChange, forgetBoard } = await import('./storeCache')

const shape = createShapeId('a')

function boardAt(rev: number, x: number): BoardFile {
  const editor = headlessEditor()
  editor.createShape({ id: shape, type: 'geo', x, y: 0 })
  const tldraw = editor.store.getStoreSnapshot('document') as BoardFile['tldraw']
  editor.dispose()
  return { version: 1, tabId: 't', rev, savedAt: 'then', tldraw }
}

beforeEach(() => {
  boardLoad.mockReset()
  boardSave.mockReset()
  forgetBoard('w', 't')
})

test.each([
  ['the same', 4],
  ['a lower', 2],
])('an external edit at %s rev is merged, and the next save goes past both revs', async (_label, diskRev) => {
  const entry = adoptBoard('w', 't', boardAt(4, 0))
  boardLoad.mockResolvedValue(boardAt(diskRev, 300))

  expect(await externalChange('w', 't')).toBe(true)
  expect((entry.store.get(shape) as TLRecord & { x: number }).x).toBe(300)
  expect(entry.persister.rev).toBe(4)

  boardSave.mockResolvedValue({ rev: 5, savedAt: 'now' })
  entry.store.update(shape, (r) => ({ ...r, y: 10 }) as typeof r)
  await entry.persister.flush()
  expect(boardSave.mock.calls[0][3]).toBe(5)
  expect((boardSave.mock.calls[0][2] as { store: Record<string, { x: number }> }).store[shape].x).toBe(300)
})

test('an unchanged file on disk merges nothing', async () => {
  const board = boardAt(4, 0)
  adoptBoard('w', 't', board)
  boardLoad.mockResolvedValue(board)
  expect(await externalChange('w', 't')).toBe(false)
})
