// Puts dropped and pasted files on the board (07 §1, 04 §7): images 240 wide at their natural ratio,
// PDF and Word documents as their pages, other files as file cards, cascading 28px per file, as one
// undo step.
import { AssetRecordType, createShapeId, type Editor, type TLShapeId, type VecLike } from 'tldraw'
import { CASCADE_OFFSET, DOCUMENT_H, DOCUMENT_W, DROPPED_IMAGE_W, FILECARD_H, FILECARD_W } from '../app/constants'
import { core } from '../ipc/commands'
import { errorMessage, logError } from '../ipc/errors'
import type { AssetRef, LinkKind, LinkRef } from '../ipc/types'
import type { DocumentKind } from '../shapes/document/types'
import type { FileCardKind } from '../shapes/filecard/types'
import { useUi } from '../state/uiStore'
import { useLinkStatus } from './linkStatusStore'
import { srcOfRef, type FileRef } from './refs'

/** What becomes one item on the board. */
export type Placeable = { link: LinkRef } | { asset: AssetRef }

/** Height of an image item 240 wide; a picture of unknown size is drawn 4:3. */
export function imageHeight(width?: number, height?: number): number {
  return width && height ? Math.round((DROPPED_IMAGE_W * height) / width) : Math.round((DROPPED_IMAGE_W * 3) / 4)
}

/** The badge of a file card for a linked file: images on a card read `FILE`. */
export const cardKindOf = (kind: LinkKind): FileCardKind => (kind === 'image' ? 'other' : kind)

const hasPages = (kind: LinkKind): kind is DocumentKind => kind === 'pdf' || kind === 'docx'

/**
 * The `kind` of a file item for a linked file: a card's badge, or a document's format. A document
 * relinked to a file without pages keeps its kind and shows that it can't show the pages.
 */
export function kindOfItem(type: string, kind: LinkKind, current?: string): FileCardKind | DocumentKind {
  if (type !== 'document') return cardKindOf(kind)
  if (hasPages(kind)) return kind
  return current === 'docx' ? 'docx' : 'pdf'
}

function createImage(editor: Editor, item: Placeable, at: VecLike): TLShapeId {
  const ref: FileRef =
    'link' in item ? { type: 'link', linkId: item.link.linkId } : { type: 'asset', path: item.asset.path }
  const info = 'link' in item ? item.link : item.asset
  const assetId = AssetRecordType.createId()
  const mimeType = 'asset' in item ? item.asset.mimeType : null
  editor.createAssets([
    {
      id: assetId,
      typeName: 'asset',
      type: 'image',
      props: {
        name: info.name,
        src: srcOfRef(ref),
        w: info.width ?? DROPPED_IMAGE_W,
        h: info.height ?? imageHeight(),
        mimeType,
        isAnimated: false,
        fileSize: info.size,
      },
      meta: 'link' in item ? { linkId: item.link.linkId } : {},
    },
  ])
  const id = createShapeId()
  editor.createShape({
    id,
    type: 'image',
    x: at.x,
    y: at.y,
    props: { assetId, w: DROPPED_IMAGE_W, h: imageHeight(info.width, info.height) },
  })
  return id
}

function createFileCard(editor: Editor, link: LinkRef, at: VecLike): TLShapeId {
  const id = createShapeId()
  editor.createShape({
    id,
    type: 'filecard',
    x: at.x,
    y: at.y,
    props: {
      w: FILECARD_W,
      h: FILECARD_H,
      kind: cardKindOf(link.kind),
      name: link.name,
      ref: { type: 'link', linkId: link.linkId },
      size: link.size,
      ...(link.textPath ? { textPath: link.textPath } : {}),
    },
  })
  return id
}

/** A PDF or Word document, shown as its pages; it takes its first page's shape once drawn. */
export function createDocument(editor: Editor, link: LinkRef & { kind: DocumentKind }, at: VecLike): TLShapeId {
  const id = createShapeId()
  editor.createShape({
    id,
    type: 'document',
    x: at.x,
    y: at.y,
    props: {
      w: DOCUMENT_W,
      h: DOCUMENT_H,
      kind: link.kind,
      name: link.name,
      ref: { type: 'link', linkId: link.linkId },
      size: link.size,
      mode: 'paged',
      page: 1,
      ...(link.textPath ? { textPath: link.textPath } : {}),
    },
  })
  return id
}

function createItem(editor: Editor, item: Placeable, at: VecLike): TLShapeId {
  if (!('link' in item) || item.link.kind === 'image') return createImage(editor, item, at)
  const { link } = item
  return hasPages(link.kind)
    ? createDocument(editor, { ...link, kind: link.kind }, at)
    : createFileCard(editor, link, at)
}

/** Creates the items at `point`, cascading, as one undo step, and selects them. */
export function placeItems(editor: Editor, items: Placeable[], point: VecLike): TLShapeId[] {
  if (items.length === 0) return []
  editor.markHistoryStoppingPoint('add files')
  let ids: TLShapeId[] = []
  editor.run(() => {
    ids = items.map((item, i) => {
      const at = { x: point.x + i * CASCADE_OFFSET, y: point.y + i * CASCADE_OFFSET }
      return createItem(editor, item, at)
    })
  })
  editor.select(...ids)
  return ids
}

export const addedToast = (n: number) => `Added ${n} ${n === 1 ? 'file' : 'files'} · linked from their current location`

/** Links files where they are (never copied) and places them. Files that fail are reported. */
export async function linkFiles(editor: Editor, workspaceId: string, paths: string[], point: VecLike) {
  const results = await Promise.allSettled(paths.map((p) => core.linkAdd(workspaceId, { sourcePath: p })))
  const links = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
  const failed = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []))
  failed.forEach((e) => logError('link a file', e))
  useLinkStatus.getState().apply(
    workspaceId,
    links.map((l) => ({ linkId: l.linkId, status: l.status, size: l.size })),
  )
  placeItems(
    editor,
    links.map((link) => ({ link })),
    point,
  )
  const ui = useUi.getState()
  if (links.length > 0) ui.toast(addedToast(links.length))
  if (failed.length > 0) ui.toast(errorMessage(failed[0]), 'close')
}

/** Saves image data that has no file (a screenshot) inside the inkboard and places it. */
export async function saveImages(editor: Editor, workspaceId: string, files: File[], point: VecLike) {
  const results = await Promise.allSettled(
    files.map(async (f) => core.assetSave(workspaceId, new Uint8Array(await f.arrayBuffer()), f.name || 'image.png')),
  )
  const assets = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
  results.forEach((r) => r.status === 'rejected' && logError('save pasted image', r.reason))
  useLinkStatus.getState().apply(
    workspaceId,
    assets.map((a) => ({ assetPath: a.path, status: 'ok' as const })),
  )
  placeItems(
    editor,
    assets.map((asset) => ({ asset })),
    point,
  )
  const failed = results.find((r) => r.status === 'rejected')
  if (failed?.status === 'rejected') useUi.getState().toast(errorMessage(failed.reason), 'close')
}
