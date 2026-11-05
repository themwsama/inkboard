// The last few opened tabs keep their store, history and camera in memory (04 §8, 02 §7.4).
import { createTLStore, defaultBindingUtils, defaultShapeUtils, type TLStore, type VecLike } from 'tldraw'
import { STORE_CACHE_SIZE } from '../app/constants'
import { core } from '../ipc/commands'
import type { BoardFile, BoardTemplate } from '../ipc/types'
import { SHAPE_UTILS } from '../shapes'
import { createAssetStore } from './assetStore'
import { mergeFromDisk } from './externalMerge'
import { BoardPersister, type SaveObserver } from './persistence'

const CUSTOM_TYPES = new Set<string>(SHAPE_UTILS.map((u) => u.type))
/** Every shape util in a board's schema: tldraw's defaults with Inkboard's replacements. */
export const ALL_SHAPE_UTILS = [...defaultShapeUtils.filter((u) => !CUSTOM_TYPES.has(u.type)), ...SHAPE_UTILS]

export interface CachedCamera {
  point: VecLike & { z: number }
}

export interface CachedBoard {
  key: string
  workspaceId: string
  tabId: string
  store: TLStore
  persister: BoardPersister
  /** Set until the UI has filled a tab the core created empty. */
  template: BoardTemplate | null
  camera: CachedCamera | null
}

const cache = new Map<string, CachedBoard>()
let observer: SaveObserver = { onSaving() {}, onSaved() {}, onError() {} }

export function setSaveObserver(next: SaveObserver) {
  observer = next
}

const keyOf = (workspaceId: string, tabId: string) => `${workspaceId}/${tabId}`

export function createBoardStore(workspaceId: string, board: BoardFile): TLStore {
  const store = createTLStore({
    shapeUtils: ALL_SHAPE_UTILS,
    bindingUtils: defaultBindingUtils,
    assets: createAssetStore(workspaceId),
  })
  if (board.tldraw) store.loadStoreSnapshot(board.tldraw as Parameters<TLStore['loadStoreSnapshot']>[0])
  return store
}

function evict(entry: CachedBoard) {
  cache.delete(entry.key)
  void entry.persister.flush().finally(() => entry.persister.dispose())
}

/**
 * Evicts the least recently used tabs beyond the cap. A tab with changes the core hasn't stored
 * (a save that is failing, say) is kept past the cap until it is saved, so no edit is dropped. The
 * most recently used tab is the one on screen and is never evicted: its persister must stay live.
 */
export function trimCache(keep?: CachedBoard) {
  const entries = [...cache.values()]
  const newest = entries.at(-1)
  for (const entry of entries) {
    if (cache.size <= STORE_CACHE_SIZE) return
    if (entry !== keep && entry !== newest && !entry.persister.isDirty) evict(entry)
  }
}

function remember(entry: CachedBoard) {
  cache.delete(entry.key)
  cache.set(entry.key, entry)
  trimCache(entry)
}

export function cachedBoard(workspaceId: string, tabId: string): CachedBoard | undefined {
  return cache.get(keyOf(workspaceId, tabId))
}

/** A board from the cache, or loaded from disk. Rejects with the core's error (e.g. `corrupt`). */
export async function openBoard(workspaceId: string, tabId: string): Promise<CachedBoard> {
  const hit = cachedBoard(workspaceId, tabId)
  if (hit) {
    remember(hit)
    return hit
  }
  return adoptBoard(workspaceId, tabId, await core.boardLoad(workspaceId, tabId))
}

/** Caches a board read from disk (a load or a restore), replacing any cached copy. */
export function adoptBoard(workspaceId: string, tabId: string, board: BoardFile): CachedBoard {
  const old = cachedBoard(workspaceId, tabId)
  if (old) evict(old)
  const store = createBoardStore(workspaceId, board)
  const entry: CachedBoard = {
    key: keyOf(workspaceId, tabId),
    workspaceId,
    tabId,
    store,
    persister: new BoardPersister(workspaceId, tabId, store, board.rev, {
      onSaving: () => observer.onSaving(),
      onSaved: () => observer.onSaved(),
      onError: (m) => observer.onError(m),
      onClean: () => trimCache(),
    }),
    template: board.tldraw ? null : (board.template ?? 'blank'),
    camera: null,
  }
  remember(entry)
  return entry
}

declare global {
  interface Window {
    /** The perf smoke checks the cache bound through this; the bundled app never sets it. */
    __inkboardCachedBoards?: () => number
  }
}

if (import.meta.env.MODE !== 'production') window.__inkboardCachedBoards = () => cache.size

/** Drops a tab from the cache without saving (it was deleted). */
export function forgetBoard(workspaceId: string, tabId: string) {
  const entry = cachedBoard(workspaceId, tabId)
  if (!entry) return
  cache.delete(entry.key)
  entry.persister.dispose()
}

/** The open tabs of an inkboard, for resolving the files they use. */
export function cachedBoardsOf(workspaceId: string): CachedBoard[] {
  return [...cache.values()].filter((e) => e.workspaceId === workspaceId)
}

export async function flushAll(): Promise<void> {
  await Promise.all([...cache.values()].map((e) => e.persister.flush()))
}

/** Saves every cached tab, then drops them all (the open inkboard is going away). */
export async function disposeAllBoards(): Promise<void> {
  await flushAll()
  for (const entry of [...cache.values()]) {
    cache.delete(entry.key)
    entry.persister.dispose()
  }
}

/**
 * A tab file changed on disk (02 §7.2). An open tab merges the new records; a tab not in the cache
 * reads the file next time it opens. Returns true when the open store changed.
 */
export async function externalChange(workspaceId: string, tabId: string): Promise<boolean> {
  const entry = cachedBoard(workspaceId, tabId)
  if (!entry) return false
  const board = await core.boardLoad(workspaceId, tabId)
  if (!board.tldraw) return false
  entry.persister.rev = Math.max(entry.persister.rev, board.rev)
  return mergeFromDisk(entry.store, board.tldraw, entry.persister.unsaved)
}
