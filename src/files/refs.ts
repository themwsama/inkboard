// What an image, file card or document points at (03 §5): a linked file elsewhere on the Mac, or a
// generated file inside the inkboard. Image assets keep it in their `src` (04 §7).
import type { TLAsset, TLRecord, TLShape } from 'tldraw'

export type FileRef = { type: 'link'; linkId: string } | { type: 'asset'; path: string }

const LINK_SRC = 'asset://link/'
const ASSET_SRC = 'asset://'
const LINK_ID = /^l_[0-9a-f]{4,32}$/

export function refOfSrc(src: string | null | undefined): FileRef | null {
  if (!src) return null
  if (src.startsWith(LINK_SRC)) {
    const linkId = src.slice(LINK_SRC.length)
    return LINK_ID.test(linkId) ? { type: 'link', linkId } : null
  }
  if (src.startsWith(`${ASSET_SRC}assets/`) || /^asset:\/\/videos\/[^/]+\/frames\/[^/]+$/.test(src))
    return { type: 'asset', path: src.slice(ASSET_SRC.length) }
  return null
}

export function srcOfRef(ref: FileRef): string {
  return ref.type === 'link' ? `${LINK_SRC}${ref.linkId}` : `${ASSET_SRC}${ref.path}`
}

/** Shapes that keep their file in `props.ref`: file cards and documents shown as pages. */
const FILE_ITEM_TYPES: ReadonlySet<string> = new Set(['filecard', 'document'])
export const isFileItemType = (type: string) => FILE_ITEM_TYPES.has(type)

/** A file item's `props.ref`, checked: board files are untrusted. */
export function parseRef(value: unknown): FileRef | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Record<string, unknown>
  if (v.type === 'link' && typeof v.linkId === 'string' && LINK_ID.test(v.linkId)) {
    return { type: 'link', linkId: v.linkId }
  }
  if (v.type === 'asset' && typeof v.path === 'string' && v.path.startsWith('assets/')) {
    return { type: 'asset', path: v.path }
  }
  return null
}

interface RecordSource {
  getAsset(id: TLAsset['id']): TLAsset | undefined
}

/** The file an image, file card or document shape uses. */
export function refOfShape(source: RecordSource, shape: TLShape): FileRef | null {
  if (isFileItemType(shape.type)) return parseRef((shape.props as { ref?: unknown }).ref)
  if (shape.type !== 'image') return null
  const assetId = (shape.props as { assetId?: TLAsset['id'] | null }).assetId
  const asset = assetId ? source.getAsset(assetId) : undefined
  return asset?.type === 'image' ? refOfSrc(asset.props.src) : null
}

export interface FileRefs {
  linkIds: string[]
  assetPaths: string[]
}

/** Every linked and generated file the records use, for `link_resolve`. */
export function refsInRecords(records: Iterable<TLRecord>): FileRefs {
  const links = new Set<string>()
  const assets = new Set<string>()
  for (const r of records) {
    const ref =
      r.typeName === 'asset' && r.type === 'image'
        ? refOfSrc(r.props.src)
        : r.typeName === 'shape' && isFileItemType(r.type)
          ? parseRef((r.props as { ref?: unknown }).ref)
          : null
    if (ref?.type === 'link') links.add(ref.linkId)
    if (ref?.type === 'asset') assets.add(ref.path)
  }
  return { linkIds: [...links], assetPaths: [...assets] }
}
