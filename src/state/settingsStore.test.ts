import { beforeEach, expect, test, vi } from 'vitest'
import { core } from '../ipc/commands'
import type { Settings, SettingsView } from '../ipc/types'
import { useSettings } from './settingsStore'

const base = { openLastWorkspace: true, allowAgentShell: false, defaultAgent: 'claude' } as unknown as SettingsView

beforeEach(() => useSettings.setState({ view: base }))

test('two quick updates are applied in order, the second on top of the first', async () => {
  const saved: Settings[] = []
  vi.spyOn(core, 'settingsSet').mockImplementation(async (next) => {
    // The first call is slow, so an unserialized second call would start from the old view.
    if (saved.length === 0) await new Promise((r) => setTimeout(r, 30))
    saved.push(next)
    return { ...base, ...next } as SettingsView
  })
  const a = useSettings.getState().update({ openLastWorkspace: false })
  const b = useSettings.getState().update({ allowAgentShell: true })
  await Promise.all([a, b])
  expect(saved[1]).toMatchObject({ openLastWorkspace: false, allowAgentShell: true })
  expect(useSettings.getState().view).toMatchObject({ openLastWorkspace: false, allowAgentShell: true })
})

test('a failed update does not block the next one', async () => {
  const spy = vi.spyOn(core, 'settingsSet')
  spy.mockRejectedValueOnce(new Error('disk full'))
  spy.mockImplementationOnce(async (next) => ({ ...base, ...next }) as SettingsView)
  const failed = useSettings.getState().update({ openLastWorkspace: false })
  const ok = useSettings.getState().update({ allowAgentShell: true })
  await expect(failed).rejects.toThrow('disk full')
  await expect(ok).resolves.toMatchObject({ allowAgentShell: true, openLastWorkspace: true })
})
