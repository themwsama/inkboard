// Re-resolves the files the open tabs use (02 §7.5): when a tab loads and when the window regains
// focus. The core follows moved files and reports missing ones; the results fill linkStatusStore.
import type { TLStore } from 'tldraw'
import { cachedBoardsOf } from '../canvas/storeCache'
import { core } from '../ipc/commands'
import { logError } from '../ipc/errors'
import { useLinkStatus } from './linkStatusStore'
import { refsInRecords } from './refs'

export async function resolveFiles(workspaceId: string, stores: TLStore[]): Promise<void> {
  const { linkIds, assetPaths } = refsInRecords(stores.flatMap((s) => s.allRecords()))
  if (linkIds.length === 0 && assetPaths.length === 0) return
  try {
    useLinkStatus.getState().apply(workspaceId, await core.linkResolve(workspaceId, linkIds, assetPaths))
  } catch (e) {
    logError('resolve linked files', e)
  }
}

/** Every open tab of the inkboard. */
export function resolveOpenTabs(workspaceId: string): Promise<void> {
  return resolveFiles(
    workspaceId,
    cachedBoardsOf(workspaceId).map((b) => b.store),
  )
}
