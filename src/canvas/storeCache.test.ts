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

const { adoptBoard, cachedBoard, disposeAllBoards, externalChange, forgetBoard } = await import('./storeCache')
const { STORE_CACHE_SIZE } = await import('../app/constants')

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

test('a tab whose save is failing is kept past the cap until it is saved, then evicted', async () => {
  vi.useFakeTimers()
  try {
    const failing = adoptBoard('w', 'f', boardAt(1, 0))
    boardSave.mockRejectedValue(new Error('disk full'))
    failing.store.update(shape, (r) => ({ ...r, y: 10 }) as typeof r)
    await failing.persister.flush()
    expect(failing.persister.isDirty).toBe(true)

    for (let i = 0; i < STORE_CACHE_SIZE + 1; i++) adoptBoard('w', `o${i}`, boardAt(1, 0))
    expect(cachedBoard('w', 'f')).toBe(failing)
    expect(cachedBoard('w', 'o0')).toBeUndefined()
    expect(cachedBoard('w', 'o1')).toBeUndefined()

    boardSave.mockResolvedValue({ rev: 2, savedAt: 'now' })
    await vi.advanceTimersByTimeAsync(2500)
    await failing.persister.flush()
    expect(failing.persister.isDirty).toBe(false)
    adoptBoard('w', 'last', boardAt(1, 0))
    expect(cachedBoard('w', 'f')).toBeUndefined()
  } finally {
    forgetBoard('w', 'last')
    vi.useRealTimers()
    for (let i = 0; i < STORE_CACHE_SIZE + 1; i++) forgetBoard('w', `o${i}`)
    forgetBoard('w', 'f')
  }
})

test('the tab on screen is not evicted when its save recovers before the others', async () => {
  const ids = Array.from({ length: STORE_CACHE_SIZE + 1 }, (_, i) => `d${i}`)
  const onScreen = ids[ids.length - 1]
  try {
    boardSave.mockRejectedValue(new Error('disk full'))
    const entries = []
    for (const id of ids) {
      const entry = adoptBoard('w', id, boardAt(1, 0))
      entry.store.update(shape, (r) => ({ ...r, y: 10 }) as typeof r)
      await entry.persister.flush()
      entries.push(entry)
    }
    expect(entries.every((e) => e.persister.isDirty && cachedBoard('w', e.tabId) === e)).toBe(true)

    // Only the tab on screen saves; its clean callback trims the cache, which is over the cap.
    boardSave.mockImplementation((_w: string, tabId: string) =>
      tabId === onScreen ? Promise.resolve({ rev: 2, savedAt: 'now' }) : Promise.reject(new Error('disk full')),
    )
    entries[entries.length - 1].persister.save()
    await entries[entries.length - 1].persister.flush()
    expect(entries[entries.length - 1].persister.isDirty).toBe(false)
    expect(cachedBoard('w', onScreen)).toBe(entries[entries.length - 1])
  } finally {
    for (const id of ids) forgetBoard('w', id)
  }
})

test('disposeAllBoards saves every cached tab and empties the cache', async () => {
  boardSave.mockResolvedValue({ rev: 2, savedAt: 'now' })
  const entry = adoptBoard('w', 't', boardAt(1, 0))
  entry.store.update(shape, (r) => ({ ...r, y: 10 }) as typeof r)
  await disposeAllBoards()
  expect(boardSave).toHaveBeenCalled()
  expect(cachedBoard('w', 't')).toBeUndefined()
})
