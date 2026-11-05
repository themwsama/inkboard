import { beforeEach, expect, test, vi } from 'vitest'
import { core } from '../ipc/commands'
import type { WorkspaceManifest } from '../ipc/types'
import { useWorkspace } from './workspaceStore'

const tab = (id: string) => ({ id, title: id, file: `tabs/${id}.board.json` })
const manifest = { id: 'w', name: 'W', tabs: ['a', 'b', 'c'].map(tab) } as unknown as WorkspaceManifest
const order = () => useWorkspace.getState().manifest!.tabs.map((t) => t.id)

beforeEach(() => {
  vi.restoreAllMocks()
  useWorkspace.setState({ manifest, activeTabId: 'a' })
})

test('quick tab moves are written one after another, in order', async () => {
  const written: string[][] = []
  let active = 0
  vi.spyOn(core, 'workspaceUpdate').mockImplementation(async (_id, patch) => {
    expect(active++).toBe(0)
    // The first write is slow, so overlapping writes would interleave here.
    await new Promise((r) => setTimeout(r, written.length === 0 ? 30 : 0))
    written.push(patch.tabOrder!)
    active--
    return manifest
  })
  const first = useWorkspace.getState().moveTab('a', 1)
  const second = useWorkspace.getState().moveTab('a', 2)
  await Promise.all([first, second])
  expect(written).toEqual([
    ['b', 'a', 'c'],
    ['b', 'c', 'a'],
  ])
  expect(order()).toEqual(['b', 'c', 'a'])
})

test('a refused move rolls back only when no later move replaced it', async () => {
  const spy = vi.spyOn(core, 'workspaceUpdate')
  spy.mockRejectedValueOnce(new Error('disk full'))
  spy.mockResolvedValueOnce(manifest)
  const refused = useWorkspace.getState().moveTab('a', 1)
  const later = useWorkspace.getState().moveTab('c', 0)
  await expect(refused).rejects.toThrow('disk full')
  await later
  expect(order()).toEqual(['c', 'b', 'a'])

  spy.mockRejectedValueOnce(new Error('disk full'))
  await expect(useWorkspace.getState().moveTab('a', 0)).rejects.toThrow('disk full')
  expect(order()).toEqual(['c', 'b', 'a'])
})
