import { create } from 'zustand'
import { core } from '../ipc/commands'
import type { FeatureSet, Settings, SettingsView } from '../ipc/types'
import { DEFAULT_FEATURES } from '../features/flags'

interface SettingsState {
  view: SettingsView | null
  /** Features of this session; settings changes apply after a restart (09 §4.1). */
  features: FeatureSet
  load(): Promise<SettingsView>
  update(patch: Partial<Settings>): Promise<SettingsView>
}

function plain(view: SettingsView): Settings {
  const { effectiveFeatures: _f, rootOk: _r, ...settings } = view
  return settings
}

/** The updates in flight, one after another. */
let queue: Promise<unknown> = Promise.resolve()

export const useSettings = create<SettingsState>((set, get) => ({
  view: null,
  features: DEFAULT_FEATURES,
  async load() {
    const view = await core.settingsGet()
    set({ view, features: view.effectiveFeatures })
    return view
  },
  update(patch) {
    // One at a time, each built from the view the previous one left, so quick changes don't overwrite each other.
    const run = queue.then(async () => {
      const current = get().view
      if (!current) throw new Error('Settings are not loaded yet')
      const view = await core.settingsSet({ ...plain(current), ...patch })
      set({ view })
      return view
    })
    queue = run.catch(() => {})
    return run
  },
}))
