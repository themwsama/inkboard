// ⌘F (find on the tab) and ⌘⇧F (find in the inkboard) state (Phase 6).
import { create } from 'zustand'
import { core } from '../ipc/commands'
import { errorMessage } from '../ipc/errors'
import type { SearchHit } from '../ipc/types'
import { words } from './text'

interface SearchState {
  findOpen: boolean
  findQuery: string
  /** The match the view is on, an index into the current matches. */
  findIndex: number
  panelOpen: boolean
  panelQuery: string
  hits: SearchHit[]
  /** The query the hits answer; a later answer to an older query is dropped. */
  hitsFor: string
  error: string | null
  openFind(): void
  closeFind(): void
  setFindQuery(query: string): void
  step(by: number, count: number): void
  openPanel(): void
  closePanel(): void
  setPanelQuery(workspaceId: string, query: string): Promise<void>
}

export const useSearch = create<SearchState>((set, get) => ({
  findOpen: false,
  findQuery: '',
  findIndex: 0,
  panelOpen: false,
  panelQuery: '',
  hits: [],
  hitsFor: '',
  error: null,
  openFind: () => set({ findOpen: true, panelOpen: false }),
  closeFind: () => set({ findOpen: false }),
  setFindQuery: (findQuery) => set({ findQuery, findIndex: 0 }),
  step: (by, count) => set({ findIndex: count ? (((get().findIndex + by) % count) + count) % count : 0 }),
  openPanel: () => set({ panelOpen: true, findOpen: false }),
  closePanel: () => set({ panelOpen: false }),
  async setPanelQuery(workspaceId, panelQuery) {
    set({ panelQuery })
    if (!words(panelQuery).length) return set({ hits: [], hitsFor: panelQuery, error: null })
    try {
      const hits = await core.search(workspaceId, panelQuery)
      if (get().panelQuery === panelQuery) set({ hits, hitsFor: panelQuery, error: null })
    } catch (e) {
      if (get().panelQuery === panelQuery) set({ hits: [], hitsFor: panelQuery, error: errorMessage(e) })
    }
  },
}))
