import { createTLStore, defaultShapeUtils, DocumentRecordType, TLDOCUMENT_ID, type TLStore } from 'tldraw'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const boardSave = vi.fn()
vi.mock('../ipc/commands', () => ({
  core: { boardSave: (...a: unknown[]) => boardSave(...a), logWrite: vi.fn(() => Promise.resolve()) },
}))

const { BoardPersister } = await import('./persistence')

function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)))
  return { promise, resolve, reject }
}

const observer = () => ({ onSaving: vi.fn(), onSaved: vi.fn(), onError: vi.fn() })

describe('BoardPersister', () => {
  let store: TLStore

  beforeEach(() => {
    boardSave.mockReset()
    store = createTLStore({ shapeUtils: defaultShapeUtils })
    store.mergeRemoteChanges(() => store.put([DocumentRecordType.create({ id: TLDOCUMENT_ID })]))
  })
  afterEach(() => vi.useRealTimers())

  test('saves immediately after a user change, with the next rev', async () => {
    boardSave.mockResolvedValue({ rev: 4, savedAt: 'now' })
    const obs = observer()
    const p = new BoardPersister('w', 't', store, 3, obs)
    store.update(TLDOCUMENT_ID, (d) => ({ ...d, name: 'x' }))
    await p.flush()
    expect(boardSave).toHaveBeenCalledTimes(1)
    expect(boardSave.mock.calls[0][3]).toBe(4)
    expect(p.rev).toBe(4)
    expect(p.isDirty).toBe(false)
    expect(obs.onSaving).toHaveBeenCalledOnce()
    expect(obs.onSaved).toHaveBeenCalledOnce()
    p.dispose()
  })

  test('keeps one write in flight and coalesces later changes into one more save', async () => {
    const first = deferred<{ rev: number; savedAt: string }>()
    boardSave.mockReturnValueOnce(first.promise).mockResolvedValue({ rev: 2, savedAt: 'now' })
    const p = new BoardPersister('w', 't', store, 0, observer())
    store.update(TLDOCUMENT_ID, (d) => ({ ...d, name: 'a' }))
    store.update(TLDOCUMENT_ID, (d) => ({ ...d, name: 'b' }))
    store.update(TLDOCUMENT_ID, (d) => ({ ...d, name: 'c' }))
    expect(boardSave).toHaveBeenCalledTimes(1)
    first.resolve({ rev: 1, savedAt: 'now' })
    await p.flush()
    await p.flush()
    expect(boardSave).toHaveBeenCalledTimes(2)
    const last = boardSave.mock.calls[1][2] as { store: Record<string, { name?: string }> }
    expect(last.store[TLDOCUMENT_ID].name).toBe('c')
    expect(boardSave.mock.calls[1][3]).toBe(2)
    p.dispose()
  })

  test('ignores changes that did not come from the user', async () => {
    boardSave.mockResolvedValue({ rev: 1, savedAt: 'now' })
    const p = new BoardPersister('w', 't', store, 0, observer())
    store.mergeRemoteChanges(() => store.update(TLDOCUMENT_ID, (d) => ({ ...d, name: 'disk' })))
    await p.flush()
    expect(boardSave).not.toHaveBeenCalled()
    p.dispose()
  })

  test('a failed save reports once, stays dirty and retries', async () => {
    vi.useFakeTimers()
    boardSave.mockRejectedValueOnce({ code: 'io', message: 'Disk full' }).mockResolvedValue({ rev: 1, savedAt: 'now' })
    const obs = observer()
    const p = new BoardPersister('w', 't', store, 0, obs)
    store.update(TLDOCUMENT_ID, (d) => ({ ...d, name: 'a' }))
    await p.flush()
    expect(obs.onError).toHaveBeenCalledWith('Disk full')
    expect(obs.onSaved).not.toHaveBeenCalled()
    expect(p.isDirty).toBe(true)
    await vi.advanceTimersByTimeAsync(2000)
    await p.flush()
    expect(boardSave).toHaveBeenCalledTimes(2)
    expect(p.isDirty).toBe(false)
    expect(obs.onSaved).toHaveBeenCalledOnce()
    p.dispose()
  })
})
