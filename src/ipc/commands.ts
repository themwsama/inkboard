// The only module the UI uses to reach the core (02 §4). Outside Tauri it falls back to the fake core.
import type { CoreApi, CoreEventsApi } from './core'
import { FakeCore, fakeOptionsFromUrl } from './fake/fakeCore'
import { tauriCore, tauriEvents } from './tauriCore'

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown
    __inkboardFake?: FakeCore
  }
}

export const isTauri = typeof window !== 'undefined' && window.__TAURI_INTERNALS__ !== undefined

function createFake(): FakeCore {
  const fake = new FakeCore(fakeOptionsFromUrl(window.location.search))
  window.__inkboardFake = fake
  return fake
}

const fake = isTauri ? null : createFake()

export const core: CoreApi = fake ?? tauriCore
export const events: CoreEventsApi = fake ?? tauriEvents
