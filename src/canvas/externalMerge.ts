// Applies a tab file changed outside Inkboard to the open store (02 §7.2).
import type { TLRecord, TLStore } from 'tldraw'
import type { TldrawSnapshot } from '../ipc/types'

export interface MergePlan {
  put: TLRecord[]
  remove: TLRecord['id'][]
}

/**
 * Records added or changed on disk are put; records gone from disk are removed unless they
 * have an unsaved local change.
 */
export function planMerge(
  current: Record<string, TLRecord>,
  disk: Record<string, TLRecord>,
  unsaved: ReadonlySet<string>,
): MergePlan {
  const put = Object.values(disk).filter((r) => JSON.stringify(current[r.id]) !== JSON.stringify(r))
  const remove = Object.keys(current).filter((id) => !(id in disk) && !unsaved.has(id)) as TLRecord['id'][]
  return { put, remove }
}

export function mergeFromDisk(store: TLStore, snapshot: TldrawSnapshot, unsaved: ReadonlySet<string>): boolean {
  const migrated = store.schema.migrateStoreSnapshot(snapshot as Parameters<TLStore['loadStoreSnapshot']>[0])
  if (migrated.type === 'error') throw new Error(`The tab file on disk could not be read (${migrated.reason})`)
  const current = store.serialize('document') as Record<string, TLRecord>
  const plan = planMerge(current, migrated.value as Record<string, TLRecord>, unsaved)
  if (plan.put.length === 0 && plan.remove.length === 0) return false
  store.mergeRemoteChanges(() => {
    if (plan.remove.length) store.remove(plan.remove)
    if (plan.put.length) store.put(plan.put)
  })
  return true
}
