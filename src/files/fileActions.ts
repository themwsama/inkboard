// What the user can do with a file item: open it, relink a missing file, remove the item (04 §11).
import {
  AssetRecordType,
  type Editor,
  type TLImageAsset,
  type TLImageShape,
  type TLShape,
  type TLShapeId,
  type TLShapePartial,
} from 'tldraw'
import { core } from '../ipc/commands'
import { errorMessage, logError } from '../ipc/errors'
import type { FileStatus, LinkRef } from '../ipc/types'
import type { DocumentShape } from '../shapes/document/types'
import type { FileCardShape } from '../shapes/filecard/types'
import { useUi } from '../state/uiStore'
import { useWorkspace } from '../state/workspaceStore'
import { useLinkStatus } from './linkStatusStore'
import { kindOfItem } from './placeFiles'
import { isFileItemType, refOfShape, srcOfRef, type FileRef } from './refs'

export const openWorkspaceId = () => useWorkspace.getState().manifest?.id ?? null

function fail(action: string, e: unknown) {
  logError(action, e)
  useUi.getState().toast(errorMessage(e), 'close')
}

export const REVEALED_TOAST = 'Shown in Finder · not a file Inkboard opens'

/** Opens the file in its default macOS app, or only shows it in Finder when it is not an accepted
 * type matching its item (07 §1). Originals are only opened, never changed. */
export async function openFile(ref: FileRef) {
  const workspaceId = openWorkspaceId()
  if (!workspaceId) return
  try {
    const result = await core.assetOpen(
      workspaceId,
      ref.type === 'link' ? { linkId: ref.linkId } : { assetPath: ref.path },
    )
    if (result === 'revealed') useUi.getState().toast(REVEALED_TOAST)
  } catch (e) {
    fail('open a file', e)
  }
}

/** The folder of a `~`-relative location, for the file picker. */
function folderOf(location: string | undefined): string | undefined {
  if (!location || !location.includes('/')) return undefined
  return location.slice(0, location.lastIndexOf('/'))
}

type FileItemShape = FileCardShape | DocumentShape
type FileItemProps = Omit<FileCardShape['props'], 'kind'> & {
  kind: FileCardShape['props']['kind'] | DocumentShape['props']['kind']
}

/** Updates a file card or document; `kind` comes from `kindOfItem`, so it fits the item's type. */
function updateFileItem(editor: Editor, item: FileItemShape, props: Partial<FileItemProps>) {
  editor.updateShape({ id: item.id, type: item.type, props } as TLShapePartial<FileItemShape>)
}

/** Points a missing generated file's item at a file the user picked, which becomes a link. */
function relinkItem(editor: Editor, shape: TLShape, link: LinkRef) {
  const ref: FileRef = { type: 'link', linkId: link.linkId }
  editor.run(() => {
    if (isFileItemType(shape.type)) {
      const item = shape as FileItemShape
      const kind = kindOfItem(item.type, link.kind, item.props.kind)
      updateFileItem(editor, item, { ref, kind, name: link.name, size: link.size, textPath: link.textPath })
      return
    }
    const image = shape as TLImageShape
    const assetId = image.props.assetId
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
    editor.updateShape({ id: shape.id, type: 'image', props: { assetId: id, h: fittedHeight(image, link) } })
  })
}

/** The height that gives an image item the aspect ratio of a picture, keeping its width. */
function fittedHeight(shape: TLImageShape, size: { width?: number; height?: number }): number {
  return size.width && size.height ? (shape.props.w * size.height) / size.width : shape.props.h
}

/** After Locate…, every item using the link takes the name, kind, size and aspect of the new file. */
function fitItemsToRelocated(editor: Editor, linkId: string, status: FileStatus) {
  const assets = editor.getAssets().filter((a): a is TLImageAsset => a.type === 'image' && a.meta.linkId === linkId)
  const assetIds = new Set(assets.map((a) => a.id))
  const shapes = [...editor.getCurrentPageShapeIds()].map((id) => editor.getShape(id)!)
  editor.run(() => {
    editor.updateAssets(
      assets.map((a) => ({
        ...a,
        props: {
          ...a.props,
          name: status.name ?? a.props.name,
          fileSize: status.size ?? a.props.fileSize,
          w: status.width ?? a.props.w,
          h: status.height ?? a.props.h,
        },
      })),
    )
    for (const shape of shapes) {
      if (shape.type === 'image') {
        const image = shape as TLImageShape
        if (image.props.assetId && assetIds.has(image.props.assetId)) {
          editor.updateShape({ id: image.id, type: 'image', props: { h: fittedHeight(image, status) } })
        }
      } else if (isFileItemType(shape.type)) {
        const item = shape as FileItemShape
        if (item.props.ref.type !== 'link' || item.props.ref.linkId !== linkId) continue
        updateFileItem(editor, item, {
          ...(status.kind ? { kind: kindOfItem(item.type, status.kind, item.props.kind) } : {}),
          ...(status.name ? { name: status.name } : {}),
          ...(status.size !== undefined ? { size: status.size } : {}),
        })
      }
    }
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
      const status = await core.linkRelocate(workspaceId, ref.linkId, picked)
      state.apply(workspaceId, [status])
      editor.markHistoryStoppingPoint('locate file')
      fitItemsToRelocated(editor, ref.linkId, status)
      return
    }
    const replaces = shape.type === 'image' ? 'image' : (shape as FileItemShape).props.kind
    const link = await core.linkAdd(workspaceId, { sourcePath: picked, replaces })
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
