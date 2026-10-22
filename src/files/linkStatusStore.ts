// The state of every linked and generated file in the open inkboard (04 §11, 02 §7.5), filled by
// `link_resolve` and `link-status-changed`. Shapes read it; their records never change.
import { create } from 'zustand'
import type { FileState, FileStatus, LinkStatusChangedEvent } from '../ipc/types'
import type { FileRef } from './refs'

export interface FileEntry {
  status: FileState
  /** Last known location, `~`-relative. */
  location?: string
  size?: number
  /** Bumped when the file comes back or moves, so a drawn image is fetched again. */
  version: number
}

interface LinkStatusState {
  workspaceId: string | null
  links: Record<string, FileEntry>
  assets: Record<string, FileEntry>
  reset(workspaceId: string | null): void
  apply(workspaceId: string, statuses: (FileStatus | LinkStatusChangedEvent)[]): void
}

function merge(old: FileEntry | undefined, next: FileStatus | LinkStatusChangedEvent): FileEntry {
  const size = 'size' in next ? next.size : undefined
  const location = next.location ?? old?.location
  if (!old) return { status: next.status, location, size, version: 0 }
  const changed = (old.status !== 'ok' && next.status === 'ok') || location !== old.location
  return { status: next.status, location, size: size ?? old.size, version: old.version + (changed ? 1 : 0) }
}

export const useLinkStatus = create<LinkStatusState>((set, get) => ({
  workspaceId: null,
  links: {},
  assets: {},
  reset: (workspaceId) => set({ workspaceId, links: {}, assets: {} }),
  apply(workspaceId, statuses) {
    if (get().workspaceId !== workspaceId) return
    const links = { ...get().links }
    const assets = { ...get().assets }
    for (const s of statuses) {
      if (s.linkId) links[s.linkId] = merge(links[s.linkId], s)
      if (s.assetPath) assets[s.assetPath] = merge(assets[s.assetPath], s)
    }
    set({ links, assets })
  },
}))

export function entryOf(state: Pick<LinkStatusState, 'links' | 'assets'>, ref: FileRef | null): FileEntry | undefined {
  if (!ref) return undefined
  return ref.type === 'link' ? state.links[ref.linkId] : state.assets[ref.path]
}

/** The entry of a file, or undefined while it has not been resolved yet (treated as ok). */
export function useFileEntry(ref: FileRef | null): FileEntry | undefined {
  return useLinkStatus((s) => entryOf(s, ref))
}

export const isGone = (entry: FileEntry | undefined) => entry?.status === 'missing' || entry?.status === 'offline'
