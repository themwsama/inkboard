// Store listener to board_save: immediate, one write in flight per tab, coalesced to the latest
// snapshot (02 §7.1).
import type { TLStore } from 'tldraw'
import { core } from '../ipc/commands'
import { errorMessage, logError } from '../ipc/errors'
import type { TldrawSnapshot } from '../ipc/types'

export interface SaveObserver {
  onSaving(): void
  onSaved(): void
  onError(message: string): void
  /** A tab's changes are all stored (the cache may now evict it). */
  onClean?(): void
}

const SAVE_RETRY_MS = 2000

let inFlightTotal = 0
/** Tabs whose last save failed; the indicator keeps showing Saving… until they recover. */
const failing = new Set<string>()

export class BoardPersister {
  rev: number
  private inFlight: Promise<void> | null = null
  private pending = false
  private seq = 0
  private retry: ReturnType<typeof setTimeout> | null = null
  /** Record ids changed since the last save that included them, with the change sequence. */
  private readonly changed = new Map<string, number>()
  private readonly unlisten: () => void

  constructor(
    private readonly workspaceId: string,
    private readonly tabId: string,
    private readonly store: TLStore,
    rev: number,
    private readonly observer: SaveObserver,
  ) {
    this.rev = rev
    this.unlisten = store.listen(
      ({ changes }) => {
        const ids = [...Object.keys(changes.added), ...Object.keys(changes.updated), ...Object.keys(changes.removed)]
        this.seq++
        ids.forEach((id) => this.changed.set(id, this.seq))
        this.save()
      },
      { source: 'user', scope: 'document' },
    )
  }

  /** Ids with local changes the core has not stored yet. */
  get unsaved(): ReadonlySet<string> {
    return new Set(this.changed.keys())
  }

  get isDirty(): boolean {
    return this.changed.size > 0
  }

  save(): void {
    if (this.inFlight) {
      this.pending = true
      return
    }
    this.inFlight = this.write().finally(() => {
      this.inFlight = null
      if (this.pending) {
        this.pending = false
        this.save()
      }
    })
  }

  /** Resolves once every change made so far is on disk (or failed). */
  async flush(): Promise<void> {
    while (this.inFlight) await this.inFlight
  }

  dispose(): void {
    this.unlisten()
    failing.delete(this.tabId)
    if (this.retry) clearTimeout(this.retry)
  }

  private async write(): Promise<void> {
    const seqAtStart = this.seq
    const snapshot = this.store.getStoreSnapshot('document') as unknown as TldrawSnapshot
    const rev = this.rev + 1
    if (inFlightTotal++ === 0) this.observer.onSaving()
    try {
      const result = await core.boardSave(this.workspaceId, this.tabId, snapshot, rev)
      this.rev = Math.max(this.rev, result.rev)
      for (const [id, seq] of this.changed) if (seq <= seqAtStart) this.changed.delete(id)
      failing.delete(this.tabId)
      if (!this.isDirty) this.observer.onClean?.()
    } catch (e) {
      logError(`save tab ${this.tabId}`, e)
      if (!failing.has(this.tabId)) this.observer.onError(errorMessage(e))
      failing.add(this.tabId)
      if (!this.retry) {
        this.retry = setTimeout(() => {
          this.retry = null
          if (this.isDirty) this.save()
        }, SAVE_RETRY_MS)
      }
    } finally {
      if (--inFlightTotal === 0 && failing.size === 0) this.observer.onSaved()
    }
  }
}
