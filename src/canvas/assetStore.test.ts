import { beforeEach, describe, expect, test, vi } from 'vitest'
import { useLinkStatus } from '../files/linkStatusStore'
import { createAssetStore } from './assetStore'

const core = vi.hoisted(() => ({
  linkUrl: vi.fn((id: string, v: number) => `inklink://localhost/${id}?v=${v}`),
  assetUrl: vi.fn(async (_ws: string, path: string) => `asset://localhost/root/${path}`),
  assetSave: vi.fn(async () => ({ path: 'assets/pasted/img-2026-10-22-1f3a.png' })),
  logWrite: vi.fn(async () => undefined),
}))
vi.mock('../ipc/commands', () => ({ core }))

const image = (src: string) => ({ props: { src } }) as never
const ctx = {} as never

describe('asset store', () => {
  beforeEach(() => useLinkStatus.getState().reset('w1'))

  test('a linked image is served by inklink with its version', async () => {
    const store = createAssetStore('w1')
    expect(await store.resolve!(image('asset://link/l_3f2a'), ctx)).toBe('inklink://localhost/l_3f2a?v=0')
    useLinkStatus.getState().apply('w1', [{ linkId: 'l_3f2a', status: 'missing' }])
    useLinkStatus.getState().apply('w1', [{ linkId: 'l_3f2a', status: 'ok' }])
    expect(await store.resolve!(image('asset://link/l_3f2a'), ctx)).toBe('inklink://localhost/l_3f2a?v=1')
  })

  test('a generated image goes through the asset protocol of its inkboard', async () => {
    const store = createAssetStore('w1')
    expect(await store.resolve!(image('asset://assets/pasted/a.png'), ctx)).toBe(
      'asset://localhost/root/assets/pasted/a.png',
    )
    expect(core.assetUrl).toHaveBeenCalledWith('w1', 'assets/pasted/a.png')
  })

  test('other sources pass through; a generated file that is gone resolves to nothing', async () => {
    const store = createAssetStore('w1')
    expect(await store.resolve!(image('data:image/png;base64,AA'), ctx)).toBe('data:image/png;base64,AA')
    core.assetUrl.mockRejectedValueOnce({ code: 'not_found', message: 'gone' })
    expect(await store.resolve!(image('asset://assets/pasted/gone.png'), ctx)).toBeNull()
    expect(core.logWrite).toHaveBeenCalledWith('error', expect.stringContaining('assets/pasted/gone.png'))
  })

  test('uploaded image data becomes a generated file', async () => {
    const store = createAssetStore('w1')
    const file = new File([new Uint8Array([137, 80])], 'shot.png', { type: 'image/png' })
    expect(await store.upload(image(''), file)).toEqual({ src: 'asset://assets/pasted/img-2026-10-22-1f3a.png' })
  })
})
