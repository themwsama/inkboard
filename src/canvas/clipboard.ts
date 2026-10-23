// What a paste does (04 §7, 07 §4). A pasted URL becomes text: no link previews are fetched, so
// nothing leaves the Mac. With the fileImport feature, pasted files are linked in place and pasted
// image data is saved inside the inkboard; copied file items carry their link record, so a paste in
// another inkboard links the same file there.
import {
  defaultHandleExternalTldrawContent,
  type Editor,
  type JsonObject,
  type TLAsset,
  type TLContent,
  type TldrawOptions,
  type TLShape,
  type VecLike,
} from 'tldraw'
import { openWorkspaceId } from '../files/fileActions'
import { useLinkStatus } from '../files/linkStatusStore'
import { kindOfItem, linkFiles, saveImages } from '../files/placeFiles'
import { isFileItemType, parseRef, refOfSrc, refsInRecords, srcOfRef, type FileRef } from '../files/refs'
import { core } from '../ipc/commands'
import { logError } from '../ipc/errors'
import type { LinkRecord, LinkRef } from '../ipc/types'
import { useSettings } from '../state/settingsStore'

const isFileImportOn = () => useSettings.getState().features.fileImport

/** Carried in the clipboard on each file item: where it was copied from, and its link record. */
interface ClipInfo {
  workspaceId: string
  record?: LinkRecord
}

const CLIP_KEY = 'inkClip'

function clipOf(meta: JsonObject): ClipInfo | null {
  const v = meta[CLIP_KEY] as Partial<ClipInfo> | undefined
  return v && typeof v.workspaceId === 'string' ? (v as ClipInfo) : null
}

function withoutClip<T extends { meta: JsonObject }>(record: T): T {
  if (!(CLIP_KEY in record.meta)) return record
  const { [CLIP_KEY]: _clip, ...meta } = record.meta
  return { ...record, meta }
}

const refOfRecord = (r: TLAsset | TLShape): FileRef | null =>
  r.typeName === 'asset'
    ? r.type === 'image'
      ? refOfSrc(r.props.src)
      : null
    : isFileItemType(r.type)
      ? parseRef((r.props as { ref?: unknown }).ref)
      : null

// ---- copy ----

/**
 * tldraw inlines images as data: URLs before the copy hook runs. File items keep their own `src`
 * instead (an original is never copied into the clipboard) and carry their link record.
 */
async function tagCopiedFiles(editor: Editor, workspaceId: string, content: TLContent): Promise<TLContent> {
  const assets = content.assets.map((a) => {
    const original = editor.getAsset(a.id)
    return original?.type === 'image' && refOfSrc(original.props.src) ? original : a
  })
  const { linkIds } = refsInRecords([...assets, ...content.shapes])
  const records = new Map<string, LinkRecord>()
  if (linkIds.length > 0) {
    try {
      for (const r of await core.linkRecords(workspaceId, linkIds)) records.set(r.linkId, r.record)
    } catch (e) {
      logError('copy link records', e)
    }
  }
  const tag = <T extends TLAsset | TLShape>(r: T): T => {
    const ref = refOfRecord(r)
    if (!ref) return r
    const clip: ClipInfo = { workspaceId, record: ref.type === 'link' ? records.get(ref.linkId) : undefined }
    return { ...r, meta: { ...r.meta, [CLIP_KEY]: clip as unknown as JsonObject } }
  }
  return { ...content, assets: assets.map(tag), shapes: content.shapes.map(tag) }
}

// ---- paste ----

/** Rewrites file items copied in another inkboard to links and files of this one (07 §4). */
async function adoptPastedFiles(content: TLContent, workspaceId: string): Promise<TLContent> {
  /** The item's ref in this inkboard, and the link it now uses. */
  type Adopted = { ref: FileRef; link?: LinkRef }
  const refs = new Map<string, Promise<Adopted | null>>()
  const adopt = (ref: FileRef, clip: ClipInfo): Promise<Adopted | null> => {
    const key = ref.type === 'link' ? ref.linkId : ref.path
    const known = refs.get(key)
    if (known) return known
    const next = (async (): Promise<Adopted | null> => {
      if (ref.type === 'asset') {
        const copied = await core.assetCopy(workspaceId, clip.workspaceId, ref.path)
        useLinkStatus.getState().apply(workspaceId, [{ assetPath: copied.path, status: 'ok' }])
        return { ref: { type: 'asset', path: copied.path } }
      }
      if (!clip.record) return null
      const link = await core.linkAdd(workspaceId, { record: clip.record })
      useLinkStatus.getState().apply(workspaceId, [{ linkId: link.linkId, status: link.status, size: link.size }])
      return { ref: { type: 'link', linkId: link.linkId }, link }
    })().catch((e) => {
      logError('paste a file item', e)
      return null
    })
    refs.set(key, next)
    return next
  }

  const rewrite = async <T extends TLAsset | TLShape>(r: T): Promise<T> => {
    const clip = clipOf(r.meta)
    const ref = refOfRecord(r)
    const plain = withoutClip(r)
    if (!clip || !ref || clip.workspaceId === workspaceId || !isFileImportOn()) return plain
    const adopted = await adopt(ref, clip)
    if (!adopted) return plain
    const { ref: next, link } = adopted
    if (plain.typeName === 'asset' && plain.type === 'image') {
      const meta = next.type === 'link' ? { ...plain.meta, linkId: next.linkId } : plain.meta
      return { ...plain, meta, props: { ...plain.props, src: srcOfRef(next) } }
    }
    if (!link) return { ...plain, props: { ...plain.props, ref: next } }
    const { textPath: _stale, ...props } = plain.props as { textPath?: string }
    const fromLink = {
      kind: kindOfItem(plain.type, link.kind, (plain.props as { kind?: string }).kind),
      size: link.size,
      ...(link.textPath ? { textPath: link.textPath } : {}),
    }
    return { ...plain, props: { ...props, ref: next, ...fromLink } }
  }

  const [assets, shapes] = await Promise.all([
    Promise.all(content.assets.map(rewrite)),
    Promise.all(content.shapes.map(rewrite)),
  ])
  return { ...content, assets, shapes }
}

const pastePoint = (editor: Editor, point?: VecLike) => point ?? editor.getViewportPageBounds().center

/** Pasted files: linked where they are when Finder copied them, saved when they are image data. */
async function pasteFiles(editor: Editor, files: File[], point?: VecLike) {
  const workspaceId = openWorkspaceId()
  if (!workspaceId || !isFileImportOn()) return
  const at = pastePoint(editor, point)
  const paths = await core.clipboardFiles().catch((e) => {
    logError('read copied files', e)
    return [] as string[]
  })
  if (paths.length > 0) return linkFiles(editor, workspaceId, paths, at)
  const images = files.filter((f) => f.type.startsWith('image/'))
  if (images.length > 0) return saveImages(editor, workspaceId, images, at)
}

export function registerPasteHandlers(editor: Editor) {
  editor.registerExternalContentHandler('files', async ({ files, point }) => {
    await pasteFiles(editor, files, point)
  })
  editor.registerExternalContentHandler('file-replace', async () => undefined)
  editor.registerExternalContentHandler('url', async ({ url, point, sources }) => {
    await editor.putExternalContent({ type: 'text', text: url, point, sources })
  })
  editor.registerExternalContentHandler('tldraw', async ({ content, point }) => {
    const workspaceId = openWorkspaceId()
    const adopted = workspaceId ? await adoptPastedFiles(content, workspaceId) : content
    await defaultHandleExternalTldrawContent(editor, { content: adopted, point })
  })
}

/**
 * Clipboard options for an editor showing a board of `workspaceId`. The copy hook runs only after
 * tldraw awaits its assets, by when another inkboard may be open, so the source is bound here.
 */
export const clipboardOptions = (workspaceId: string): Partial<TldrawOptions> => ({
  onBeforeCopyToClipboard: ({ editor, content }) => tagCopiedFiles(editor, workspaceId, content),
  // A ⌘V with files (Finder, a screenshot) is handled here, so a file's name is never pasted as text.
  onClipboardPasteRaw(info) {
    if (info.source !== 'native-event' || !isFileImportOn()) return
    const data = info.clipboardData
    if (!data || !Array.from(data.types).includes('Files')) return
    const files = Array.from(data.files)
    void pasteFiles(info.editor, files, info.point).catch((e) => logError('paste files', e))
    return false
  },
})
