// What the user can do with a file item: open it, relink a missing file, remove the item (04 §11).
import { AssetRecordType, type Editor, type TLImageShape, type TLShape, type TLShapeId } from 'tldraw'
import { core } from '../ipc/commands'
import { errorMessage, logError } from '../ipc/errors'
import type { LinkRef } from '../ipc/types'
import { useUi } from '../state/uiStore'
import { useWorkspace } from '../state/workspaceStore'
import { useLinkStatus } from './linkStatusStore'
import { refOfShape, srcOfRef, type FileRef } from './refs'

export const openWorkspaceId = () => useWorkspace.getState().manifest?.id ?? null

function fail(action: string, e: unknown) {
  logError(action, e)
  useUi.getState().toast(errorMessage(e), 'close')
}

/** Opens the file in its default macOS app. Originals are only opened, never changed. */
export async function openFile(ref: FileRef) {
  const workspaceId = openWorkspaceId()
  if (!workspaceId) return
  try {
    await core.assetOpen(workspaceId, ref.type === 'link' ? { linkId: ref.linkId } : { assetPath: ref.path })
  } catch (e) {
    fail('open a file', e)
  }
}

/** The folder of a `~`-relative location, for the file picker. */
function folderOf(location: string | undefined): string | undefined {
  if (!location || !location.includes('/')) return undefined
  return location.slice(0, location.lastIndexOf('/'))
}

/** Points a missing generated file's item at a file the user picked, which becomes a link. */
function relinkItem(editor: Editor, shape: TLShape, link: LinkRef) {
  const ref: FileRef = { type: 'link', linkId: link.linkId }
  editor.run(() => {
    if (shape.type === 'filecard') {
      editor.updateShape({ id: shape.id, type: 'filecard', props: { ref, size: link.size, textPath: link.textPath } })
      return
    }
    const assetId = (shape as TLImageShape).props.assetId
    const old = assetId ? editor.getAsset(assetId) : undefined
    const id = AssetRecordType.createId()
    editor.createAssets([
      {
        id,
        typeName: 'asset',
        type: 'image',
        props: {
          name: link.name,
          src: srcOfRef(ref),
          w: link.width ?? (old?.type === 'image' ? old.props.w : 1),
          h: link.height ?? (old?.type === 'image' ? old.props.h : 1),
          mimeType: old?.type === 'image' ? old.props.mimeType : null,
          isAnimated: false,
          fileSize: link.size,
        },
        meta: { linkId: link.linkId },
      },
    ])
    editor.updateShape({ id: shape.id, type: 'image', props: { assetId: id } })
  })
}

/** Locate…: pick a replacement for a missing file; every item using the same link recovers. */
export async function locateFile(editor: Editor, shapeId: TLShapeId) {
  const workspaceId = openWorkspaceId()
  const shape = editor.getShape(shapeId)
  const ref = shape ? refOfShape(editor, shape) : null
  if (!workspaceId || !shape || !ref) return
  const state = useLinkStatus.getState()
  const location = ref.type === 'link' ? state.links[ref.linkId]?.location : undefined
  try {
    const picked = await core.pickFile(folderOf(location))
    if (!picked) return
    if (ref.type === 'link') {
      state.apply(workspaceId, [await core.linkRelocate(workspaceId, ref.linkId, picked)])
      return
    }
    const link = await core.linkAdd(workspaceId, { sourcePath: picked })
    const wantsImage = shape.type === 'image'
    if ((link.kind === 'image') !== wantsImage) {
      throw { message: wantsImage ? 'Pick an image to replace this item' : 'Pick a document to replace this item' }
    }
    useLinkStatus.getState().apply(workspaceId, [{ linkId: link.linkId, status: link.status, size: link.size }])
    editor.markHistoryStoppingPoint('locate file')
    relinkItem(editor, shape, link)
  } catch (e) {
    fail('locate a file', e)
  }
}

/** Remove: deletes the item as one undo step. */
export function removeItem(editor: Editor, shapeId: TLShapeId) {
  editor.markHistoryStoppingPoint('remove item')
  editor.deleteShapes([shapeId])
}
