// Launch (01 §2): settings, then the last inkboard or Welcome, then the tour on first launch.
import { flushAll, setSaveObserver } from '../canvas/storeCache'
import { useSettings } from '../state/settingsStore'
import { useUi } from '../state/uiStore'
import { useWorkspace } from '../state/workspaceStore'

const WELCOME_NAME = 'Welcome'

function observeSaves() {
  setSaveObserver({
    onSaving: () => useWorkspace.getState().setSaveState('saving'),
    onSaved: () => useWorkspace.getState().setSaveState('saved'),
    onError: (message) => useUi.getState().toast(`Couldn't save: ${message}`, 'close'),
  })
  // Leaving a tab or the window writes what is pending right away (02 §7.1).
  let lastTab = useWorkspace.getState().activeTabId
  useWorkspace.subscribe((s) => {
    if (s.activeTabId === lastTab) return
    lastTab = s.activeTabId
    void flushAll()
  })
  window.addEventListener('beforeunload', () => void flushAll())
}

export async function openInitialWorkspace() {
  const view = useSettings.getState().view
  const ws = useWorkspace.getState()
  await ws.refreshList()
  const list = useWorkspace.getState().workspaces
  if (list.length === 0) return
  const last = view?.openLastWorkspace ? list.find((w) => w.name === view.lastWorkspace) : undefined
  const pick = last ?? list.find((w) => w.name === WELCOME_NAME) ?? list[0]
  await ws.open(pick.id)
}

export async function startApp() {
  observeSaves()
  const view = await useSettings.getState().load()
  if (!view.rootOk) return
  await openInitialWorkspace()
  startTourOnFirstLaunch(view)
}

/** Opens the tour unless it ran before (01 §15.1). */
export function startTourOnFirstLaunch(view: { tourSeen: boolean }) {
  if (!view.tourSeen) useUi.getState().setTourOpen(true)
}
