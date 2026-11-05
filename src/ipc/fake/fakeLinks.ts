// Linked and generated files for the fake core (07): a pretend Mac file system and each
// inkboard's links.json and assets/. Follows the rules of src-tauri/src/links.
import { fakeDocx, fakePdf } from './fakeDocs'
import type {
  AppError,
  AssetRef,
  CleanupScan,
  ClipRecord,
  FileState,
  FileStatus,
  LinkKind,
  LinkSource,
  LinkRef,
  OpenResult,
  OpenTarget,
} from '../types'

/** A 2×2 PNG, drawn for every fake image (the reported size comes from the fixture). */
const PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEUlEQVR4nGPwyr/xH4QZYAwAV0IKQRFUWoMAAAAASUVORK5CYII='
export const MAX_LINKED_BYTES = 200_000_000
const HOME = '/Users/you'

export interface FakeFile {
  kind: LinkKind
  size: number
  width?: number
  height?: number
  /** A PDF's or Word document's page count and page size in points (Letter when unset). */
  pages?: number
  pageSize?: [number, number]
  /** A Word document's bytes; a sample document when unset. */
  source?: Uint8Array
}

interface FakeLink {
  name: string
  kind: LinkKind
  path: string
  fileId: number
  size: number
  width?: number
  height?: number
  textPath?: string
  status: FileState
}

interface FakeAsset {
  size: number
  mimeType: string
  url: string
  width?: number
  height?: number
}

/** Files on the pretend Mac. Tests add, delete and unplug them. */
const STARTING_FILES: Record<string, FakeFile> = {
  [`${HOME}/Pictures/carnot.png`]: { kind: 'image', size: 182_000, width: 1200, height: 800 },
  [`${HOME}/Pictures/diagram.png`]: { kind: 'image', size: 96_000, width: 800, height: 800 },
  [`${HOME}/Documents/lecture-slides.pdf`]: { kind: 'pdf', size: 2_400_000, pages: 12, pageSize: [792, 612] },
  [`${HOME}/Documents/essay-draft.docx`]: { kind: 'docx', size: 48_000, pages: 3 },
  [`${HOME}/Documents/notes.key`]: { kind: 'other', size: 900_000 },
}

const featureOff: AppError = { code: 'feature_disabled', message: 'File import is turned off' }
const DERIVED_TEXT_BYTES = 2_000
const conflict = (message: string): AppError => ({ code: 'conflict', message })
type Rec = { typeName?: string; props?: Record<string, unknown>; meta?: Record<string, unknown> }
const LINK_ID = /^l_[0-9a-f]{4,32}$/

/** The links and generated files the items of these boards use (the same rules as the core's scan). */
function usedBy(snapshots: unknown[]) {
  const used = { links: new Set<string>(), paths: new Set<string>() }
  const strings = (value: unknown, visit: (s: string) => void) => {
    if (typeof value === 'string') visit(value)
    else if (Array.isArray(value)) value.forEach((v) => strings(v, visit))
    else if (value && typeof value === 'object') Object.values(value).forEach((v) => strings(v, visit))
  }
  const add = (s: string) => {
    if (s.startsWith('asset://link/')) used.links.add(s.slice('asset://link/'.length))
    else {
      const path = s.startsWith('asset://') ? s.slice('asset://'.length) : s
      if (path.startsWith('assets/')) used.paths.add(path)
    }
  }
  const linkIds = (value: unknown) => {
    if (Array.isArray(value)) return value.forEach(linkIds)
    if (!value || typeof value !== 'object') return
    for (const [k, v] of Object.entries(value)) {
      if (k === 'linkId' && typeof v === 'string' && LINK_ID.test(v)) used.links.add(v)
      else linkIds(v)
    }
  }
  for (const snap of snapshots) {
    const store = (snap as { store?: Record<string, Rec> } | null)?.store ?? {}
    for (const record of Object.values(store).filter((r) => r.typeName === 'shape')) {
      const asset = store[record.props?.assetId as string]
      if (asset) {
        if (typeof asset.meta?.linkId === 'string') used.links.add(asset.meta.linkId)
        strings(asset.props, add)
      }
      strings(record, add)
      linkIds(record)
    }
  }
  return used
}
const notFound = (message: string): AppError => ({ code: 'not_found', message })
const invalid = (message: string): AppError => ({ code: 'invalid_input', message })
const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const tilde = (path: string) => (path.startsWith(`${HOME}/`) ? `~${path.slice(HOME.length)}` : path)
const isImageFamily = (kind: LinkKind) => kind === 'image'
function requireSameFamily(kind: LinkKind, replaces: LinkKind) {
  if (isImageFamily(kind) === isImageFamily(replaces)) return
  throw invalid(isImageFamily(replaces) ? 'Pick an image to replace this item' : 'Pick a document to replace this item')
}
const OPENABLE_EXTENSIONS: Record<LinkKind, string[]> = {
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic'],
  pdf: ['pdf'],
  docx: ['docx', 'doc'],
  other: [],
}
const extensionOf = (path: string) => (baseName(path).includes('.') ? path.slice(path.lastIndexOf('.') + 1) : '')
/** Like links/open.rs: an accepted type, named by its extension, of the item's kind. */
const isOpenable = (path: string, file: FakeFile, kind?: LinkKind) =>
  OPENABLE_EXTENSIONS[file.kind].includes(extensionOf(path).toLowerCase()) && (kind === undefined || kind === file.kind)

export class FakeLinks {
  readonly files = new Map<string, FakeFile & { fileId: number }>()
  /** Volumes that are unplugged: files under them are offline, not missing. */
  readonly unplugged = new Set<string>()
  readonly opened: OpenTarget[] = []
  readonly revealed: OpenTarget[] = []
  /** Generated files a cleanup moved to the Trash. */
  readonly trashed: string[] = []
  clipboardPaths: string[] = []
  private links = new Map<string, Map<string, FakeLink>>()
  private assets = new Map<string, Map<string, FakeAsset>>()
  private nextFileId = 100
  private nextLink = 0x1000
  private nextAsset = 0x1f00

  constructor(
    private readonly isOn: () => boolean,
    private readonly emitStatus: (workspaceId: string, status: FileStatus) => void,
    /** The tldraw snapshots of every tab of an inkboard (null for a blank tab). */
    private readonly snapshotsOf: (workspaceId: string) => unknown[] = () => [],
  ) {
    for (const [path, file] of Object.entries(STARTING_FILES)) this.addFile(path, file)
  }

  // ---- test helpers ----
  addFile(path: string, file: FakeFile) {
    this.files.set(path, { ...file, fileId: this.nextFileId++ })
  }

  deleteFile(path: string) {
    this.files.delete(path)
  }

  moveFile(from: string, to: string) {
    const file = this.files.get(from)
    if (!file) return
    this.files.delete(from)
    this.files.set(to, file)
  }

  linksOf(workspaceId: string) {
    return Object.fromEntries(this.linkMap(workspaceId))
  }

  assetsOf(workspaceId: string) {
    return [...this.assetMap(workspaceId).keys()]
  }

  deleteAsset(workspaceId: string, path: string) {
    if (this.assetMap(workspaceId).delete(path)) this.emitStatus(workspaceId, { assetPath: path, status: 'missing' })
  }

  // ---- commands ----
  private require() {
    if (!this.isOn()) throw featureOff
  }

  private linkMap(workspaceId: string) {
    const map = this.links.get(workspaceId) ?? new Map<string, FakeLink>()
    this.links.set(workspaceId, map)
    return map
  }

  private assetMap(workspaceId: string) {
    const map = this.assets.get(workspaceId) ?? new Map<string, FakeAsset>()
    this.assets.set(workspaceId, map)
    return map
  }

  private stateOf(path: string): FileState {
    if (this.files.has(path)) return 'ok'
    return [...this.unplugged].some((v) => path.startsWith(`${v}/`)) ? 'offline' : 'missing'
  }

  private newId(workspaceId: string) {
    const taken = this.linkMap(workspaceId)
    let id = `l_${(this.nextLink++).toString(16)}`
    while (taken.has(id)) id = `l_${(this.nextLink++).toString(16)}`
    return id
  }

  private toRef(linkId: string, link: FakeLink): LinkRef {
    const { name, kind, size, width, height, textPath, status } = link
    return { linkId, kind, name, size, width, height, textPath, status }
  }

  private status(linkId: string, link: FakeLink): FileStatus {
    return {
      linkId,
      status: link.status,
      location: tilde(link.path),
      name: link.name,
      kind: link.kind,
      size: link.size,
    }
  }

  linkAdd(workspaceId: string, source: LinkSource): LinkRef {
    this.require()
    const path = 'sourcePath' in source ? source.sourcePath : source.record.path
    if (!path.startsWith('/')) throw invalid('Give either an absolute file path or a link record')
    const file = this.files.get(path)
    const links = this.linkMap(workspaceId)
    if (!file) {
      if ('sourcePath' in source) throw notFound("That file can't be found")
      // An unresolved record is stored as-is under a new id (07 §4).
      const { record } = source
      const id = this.newId(workspaceId)
      const { name, kind, identity } = record
      const link: FakeLink = {
        name,
        kind,
        path,
        fileId: identity.fileId,
        size: identity.size,
        status: this.stateOf(path),
      }
      links.set(id, link)
      return this.toRef(id, link)
    }
    if ('replaces' in source && source.replaces) requireSameFamily(file.kind, source.replaces)
    const same = [...links].find(([, l]) => l.fileId === file.fileId && l.status === 'ok')
    if (same) return this.toRef(same[0], same[1])
    const id = this.newId(workspaceId)
    const hasText = (file.kind === 'pdf' || file.kind === 'docx') && file.size <= MAX_LINKED_BYTES
    const textPath = hasText ? `assets/text/${id}.txt` : undefined
    const link: FakeLink = {
      name: baseName(path),
      kind: file.kind,
      path,
      fileId: file.fileId,
      size: file.size,
      width: file.width,
      height: file.height,
      textPath,
      status: 'ok',
    }
    links.set(id, link)
    return this.toRef(id, link)
  }

  linkResolve(workspaceId: string, linkIds?: string[], assetPaths?: string[]): FileStatus[] {
    const links = this.linkMap(workspaceId)
    const ids = linkIds ?? [...links.keys()]
    const statuses = ids.flatMap((id) => {
      const link = links.get(id)
      if (!link) return []
      const moved = [...this.files].find(([, f]) => f.fileId === link.fileId)?.[0]
      const path = this.files.has(link.path) ? link.path : (moved ?? link.path)
      const next = { ...link, path, status: this.stateOf(path) }
      links.set(id, next)
      if (next.status !== link.status) this.emitStatus(workspaceId, this.status(id, next))
      return [this.status(id, next)]
    })
    const assets = this.assetMap(workspaceId)
    const assetStatuses = (assetPaths ?? []).map((p): FileStatus => ({
      assetPath: p,
      status: assets.has(p) ? 'ok' : 'missing',
      size: assets.get(p)?.size,
    }))
    return [...statuses, ...assetStatuses]
  }

  linkRelocate(workspaceId: string, linkId: string, newPath: string): FileStatus {
    const links = this.linkMap(workspaceId)
    const link = links.get(linkId)
    if (!link) throw notFound('That link no longer exists')
    const file = this.files.get(newPath)
    if (!file) throw notFound("That file can't be found")
    requireSameFamily(file.kind, link.kind)
    const next: FakeLink = {
      ...link,
      name: baseName(newPath),
      kind: file.kind,
      path: newPath,
      fileId: file.fileId,
      size: file.size,
      width: file.width,
      height: file.height,
      status: 'ok',
    }
    links.set(linkId, next)
    const status = this.status(linkId, next)
    this.emitStatus(workspaceId, status)
    return { ...status, width: next.width, height: next.height }
  }

  linkRecords(workspaceId: string, linkIds: string[]): ClipRecord[] {
    const links = this.linkMap(workspaceId)
    return linkIds.flatMap((linkId) => {
      const l = links.get(linkId)
      if (!l) return []
      const identity = { volumeUuid: 'VOL', fileId: l.fileId, size: l.size, mtime: '' }
      return [{ linkId, record: { name: l.name, kind: l.kind, path: l.path, bookmark: null, identity } }]
    })
  }

  assetSave(workspaceId: string, bytes: Uint8Array, name: string): AssetRef {
    this.require()
    if (bytes.byteLength === 0) throw invalid('Image data is missing')
    const ext = name.toLowerCase().endsWith('.jpg') || name.toLowerCase().endsWith('.jpeg') ? 'jpg' : 'png'
    const path = `assets/pasted/img-2026-10-22-${(this.nextAsset++).toString(16)}.${ext}`
    const asset: FakeAsset = {
      size: bytes.byteLength,
      mimeType: `image/${ext === 'jpg' ? 'jpeg' : 'png'}`,
      url: PNG_DATA_URL,
    }
    this.assetMap(workspaceId).set(path, { ...asset, width: 2, height: 2 })
    return { path, name, size: asset.size, mimeType: asset.mimeType, width: 2, height: 2 }
  }

  assetCopy(workspaceId: string, fromWorkspaceId: string, path: string): AssetRef {
    this.require()
    const asset = this.assetMap(fromWorkspaceId).get(path)
    if (!asset) throw notFound("That file can't be found")
    const target = this.assetMap(workspaceId)
    let copy = path
    for (let n = 2; target.has(copy) && fromWorkspaceId !== workspaceId; n++) copy = path.replace(/(\.\w+)$/, `-${n}$1`)
    target.set(copy, asset)
    const { size, mimeType, width, height } = asset
    return { path: copy, name: baseName(copy), size, mimeType, width, height }
  }

  assetOpen(workspaceId: string, target: OpenTarget): OpenResult {
    if ('assetPath' in target) {
      if (!this.assetMap(workspaceId).has(target.assetPath)) throw notFound("That file can't be found")
      this.opened.push(target)
      return 'opened'
    }
    const link = this.linkMap(workspaceId).get(target.linkId)
    const file = link ? this.files.get(link.path) : undefined
    if (!link || !file) throw notFound("That file can't be found")
    if (!isOpenable(link.path, file, link.kind)) {
      this.revealed.push(target)
      return 'revealed'
    }
    this.opened.push(target)
    return 'opened'
  }

  /** Like links/cleanup.rs: link entries and generated files no item of any tab uses. */
  cleanupScan(workspaceId: string): CleanupScan {
    this.require()
    const used = usedBy(this.snapshotsOf(workspaceId))
    const links = this.linkMap(workspaceId)
    const unused = [...links].filter(([id]) => !used.links.has(id))
    const keep = new Set(used.paths)
    for (const [id, link] of links) if (used.links.has(id) && link.textPath) keep.add(link.textPath)
    const sizes = new Map<string, number>()
    for (const link of links.values()) if (link.textPath) sizes.set(link.textPath, DERIVED_TEXT_BYTES)
    for (const [path, asset] of this.assetMap(workspaceId)) sizes.set(path, asset.size)
    const files = [...sizes.keys()].filter((p) => !keep.has(p)).sort()
    return { unusedLinks: unused.length, files, bytes: files.reduce((n, p) => n + (sizes.get(p) ?? 0), 0) }
  }

  cleanupApply(workspaceId: string, expected: CleanupScan): CleanupScan {
    const scan = this.cleanupScan(workspaceId)
    if (JSON.stringify(scan) !== JSON.stringify(expected)) throw conflict('The unused files changed. Check again.')
    const used = usedBy(this.snapshotsOf(workspaceId))
    const links = this.linkMap(workspaceId)
    for (const id of [...links.keys()]) if (!used.links.has(id)) links.delete(id)
    for (const path of scan.files) this.assetMap(workspaceId).delete(path)
    this.trashed.push(...scan.files)
    return scan
  }

  clipboardFiles(): string[] {
    this.require()
    return [...this.clipboardPaths]
  }

  linkUrl(workspaceId: string | null, linkId: string): string {
    const link = workspaceId ? this.linkMap(workspaceId).get(linkId) : undefined
    const file = link ? this.files.get(link.path) : undefined
    return file && file.size <= MAX_LINKED_BYTES ? `${PNG_DATA_URL}#${linkId}` : `${PNG_DATA_URL}#missing`
  }

  /** The file behind a link, if the link exists and its file can be read. */
  private readable(workspaceId: string | null, linkId: string) {
    const link = workspaceId ? this.linkMap(workspaceId).get(linkId) : undefined
    const file = link ? this.files.get(link.path) : undefined
    if (!link || !file) throw notFound("That file can't be found")
    if (file.size > MAX_LINKED_BYTES) throw invalid('This file is too large to show')
    return { link, file }
  }

  async linkPdf(workspaceId: string | null, linkId: string): Promise<Uint8Array> {
    this.require()
    const { file } = this.readable(workspaceId, linkId)
    if (file.kind !== 'pdf' && file.kind !== 'docx') throw notFound("That file can't be found")
    return fakePdf(file.pages ?? 1, file.pageSize)
  }

  async linkSource(workspaceId: string, linkId: string): Promise<Uint8Array> {
    this.require()
    const { link, file } = this.readable(workspaceId, linkId)
    if (link.kind !== 'docx') throw invalid('Only a Word document can become sheets')
    return file.source ?? fakeDocx()
  }

  assetUrl(workspaceId: string, path: string): string {
    if (!this.assetMap(workspaceId).has(path)) throw notFound("That file can't be found")
    return `${PNG_DATA_URL}#${path}`
  }
}
