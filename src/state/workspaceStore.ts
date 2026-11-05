import { create } from 'zustand'
import { useLinkStatus } from '../files/linkStatusStore'
import { core } from '../ipc/commands'
import { errorMessage, logError } from '../ipc/errors'
import { useUi } from './uiStore'
import type { AgentId, BoardSettings, TabMeta, WorkspaceManifest, WorkspaceSummary } from '../ipc/types'
import { moveId } from './tabOrder'

export type SaveState = 'saved' | 'saving'

interface WorkspaceState {
  workspaces: WorkspaceSummary[]
  manifest: WorkspaceManifest | null
  activeTabId: string | null
  saveState: SaveState
  refreshList(): Promise<void>
  open(id: string): Promise<void>
  /** Leaves no inkboard open (the notes folder changed to one without any). */
  close(): void
  createWorkspace(name: string): Promise<void>
  reloadManifest(): Promise<void>
  switchTab(tabId: string): void
  stepTab(delta: 1 | -1): void
  createTab(): Promise<void>
  renameTab(tabId: string, title: string): Promise<void>
  duplicateTab(tabId: string): Promise<void>
  /** Moves a tab to `index`; updates at once and rolls back (and throws) if the core refuses. */
  moveTab(tabId: string, index: number): Promise<void>
  deleteTab(tabId: string): Promise<void>
  setBoard(board: BoardSettings): Promise<void>
  /** The inkboard's chat agent; each agent keeps its own conversation (05 §9). */
  setAgent(agent: AgentId): void
  setSaveState(state: SaveState): void
}

/** A background save that failed: logged, and shown so the change isn't silently lost. */
function reportFailure(what: string, e: unknown) {
  logError(what, e)
  useUi.getState().toast(errorMessage(e), 'close')
}

function pickTab(manifest: WorkspaceManifest, preferred: string | null): string {
  const found = manifest.tabs.find((t) => t.id === preferred)
  return (found ?? manifest.tabs[0]).id
}

function withTab(manifest: WorkspaceManifest, tab: TabMeta, after?: string): WorkspaceManifest {
  const tabs = manifest.tabs.filter((t) => t.id !== tab.id)
  const at = after ? tabs.findIndex((t) => t.id === after) + 1 : tabs.length
  return { ...manifest, tabs: [...tabs.slice(0, at), tab, ...tabs.slice(at)] }
}

/** The last tab-order write; each new one starts after it. */
let orderWrites: Promise<unknown> = Promise.resolve()

export const useWorkspace = create<WorkspaceState>((set, get) => ({
  workspaces: [],
  manifest: null,
  activeTabId: null,
  saveState: 'saved',

  async refreshList() {
    set({ workspaces: await core.workspaceList() })
  },

  async open(id) {
    const manifest = await core.workspaceOpen(id)
    if (get().manifest?.id !== id) useLinkStatus.getState().reset(id)
    set({ manifest, activeTabId: pickTab(manifest, manifest.lastTabId) })
  },

  close() {
    set({ manifest: null, activeTabId: null })
  },

  async createWorkspace(name) {
    const summary = await core.workspaceCreate(name)
    await get().refreshList()
    await get().open(summary.id)
  },

  async reloadManifest() {
    const current = get().manifest
    if (!current) return
    const manifest = await core.workspaceSnapshot(current.id)
    if (get().manifest?.id !== current.id) return
    set({ manifest, activeTabId: pickTab(manifest, get().activeTabId) })
  },

  switchTab(tabId) {
    const { manifest, activeTabId } = get()
    if (!manifest || tabId === activeTabId || !manifest.tabs.some((t) => t.id === tabId)) return
    set({ activeTabId: tabId, manifest: { ...manifest, lastTabId: tabId } })
    core.workspaceUpdate(manifest.id, { lastTabId: tabId }).catch((e) => reportFailure('remember last tab', e))
  },

  stepTab(delta) {
    const { manifest, activeTabId } = get()
    if (!manifest) return
    const i = manifest.tabs.findIndex((t) => t.id === activeTabId)
    const n = manifest.tabs.length
    get().switchTab(manifest.tabs[(i + delta + n) % n].id)
  },

  async createTab() {
    const manifest = get().manifest
    if (!manifest) return
    const tab = await core.tabCreate(manifest.id)
    set({ manifest: withTab(get().manifest ?? manifest, tab) })
    get().switchTab(tab.id)
    void get().refreshList()
  },

  async renameTab(tabId, title) {
    const manifest = get().manifest
    if (!manifest) return
    const tab = await core.tabRename(manifest.id, tabId, title)
    const latest = get().manifest ?? manifest
    set({ manifest: { ...latest, tabs: latest.tabs.map((t) => (t.id === tabId ? tab : t)) } })
  },

  async duplicateTab(tabId) {
    const manifest = get().manifest
    if (!manifest) return
    const tab = await core.tabDuplicate(manifest.id, tabId)
    set({ manifest: withTab(get().manifest ?? manifest, tab, tabId) })
    get().switchTab(tab.id)
    void get().refreshList()
  },

  async moveTab(tabId, index) {
    const manifest = get().manifest
    if (!manifest) return
    const from = manifest.tabs.findIndex((t) => t.id === tabId)
    const ids = manifest.tabs.map((t) => t.id)
    const order = moveId(ids, from, index)
    if (from < 0 || order.every((id, i) => id === ids[i])) return
    const byId = new Map(manifest.tabs.map((t) => [t.id, t]))
    set({ manifest: { ...manifest, tabs: order.map((id) => byId.get(id)!) } })
    // Writes go one after another, so a held ⌥⌘↓ can't land an older order last.
    const write = orderWrites.catch(() => {}).then(() => core.workspaceUpdate(manifest.id, { tabOrder: order }))
    orderWrites = write
    try {
      await write
    } catch (e) {
      // Roll back only if no later move has replaced this order.
      const latest = get().manifest
      const unchanged = latest?.id === manifest.id && latest.tabs.every((t, i) => t.id === order[i])
      if (latest && unchanged) set({ manifest: { ...latest, tabs: manifest.tabs } })
      throw e
    }
  },

  async deleteTab(tabId) {
    const manifest = get().manifest
    if (!manifest) return
    const next = await core.tabDelete(manifest.id, tabId)
    const active = get().activeTabId === tabId ? next.lastTabId : get().activeTabId
    set({ manifest: next, activeTabId: pickTab(next, active) })
    void get().refreshList()
  },

  async setBoard(board) {
    const manifest = get().manifest
    if (!manifest) return
    const applied = { ...manifest, board }
    set({ manifest: applied })
    try {
      set({ manifest: await core.workspaceUpdate(manifest.id, { board }) })
    } catch (e) {
      // Undo the optimistic change, unless another inkboard or a newer board has replaced it.
      const now = get().manifest
      if (now?.id === manifest.id && now.board === board) set({ manifest: { ...now, board: manifest.board } })
      throw e
    }
  },

  setAgent(agent) {
    const manifest = get().manifest
    if (!manifest || manifest.agent === agent) return
    set({ manifest: { ...manifest, agent } })
    core.workspaceUpdate(manifest.id, { agent }).catch((e) => reportFailure('remember agent', e))
  },

  setSaveState: (saveState) => set({ saveState }),
}))

export function activeTab(state: Pick<WorkspaceState, 'manifest' | 'activeTabId'>): TabMeta | null {
  return state.manifest?.tabs.find((t) => t.id === state.activeTabId) ?? null
}
