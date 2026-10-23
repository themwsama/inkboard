// Word documents and sheets (07 §7): Edit as sheets turns a linked Word file into a chain of lined
// sheets; Export as Word writes a chain as a .docx. The linked original is only ever read.
import { createShapeId, type Editor, type TLShapeId } from 'tldraw'
import { CHAIN_GAP, PAGE_W } from '../app/constants'
import { safeName } from '../canvas/export'
import { core } from '../ipc/commands'
import { errorMessage, logError } from '../ipc/errors'
import type { DocumentShape } from '../shapes/document/types'
import type { FileCardShape } from '../shapes/filecard/types'
import { chainDoc } from '../shapes/sheet/chainDoc'
import { chainOf, isSheet } from '../shapes/sheet/geometry'
import { useSettings } from '../state/settingsStore'
import { useUi } from '../state/uiStore'
import { leftOutNotice } from './docx/model'
import { paletteFromTokens } from './docx/palette'
import { readDocx } from './docx/read'
import { writeDocx } from './docx/write'
import { openWorkspaceId } from './fileActions'
import { createDocument } from './placeFiles'
import { isFileItemType, parseRef } from './refs'

function fail(action: string, e: unknown) {
  logError(action, e)
  useUi.getState().toast(errorMessage(e), 'close')
}

/** The linked Word document an item shows, if it is one. */
function wordItem(editor: Editor, id: TLShapeId): { item: FileCardShape | DocumentShape; linkId: string } | null {
  const shape = editor.getShape(id)
  if (!shape || !isFileItemType(shape.type)) return null
  const item = shape as FileCardShape | DocumentShape
  const ref = parseRef(item.props.ref)
  return ref?.type === 'link' && item.props.kind === 'docx' ? { item, linkId: ref.linkId } : null
}

export const canEditAsSheets = (editor: Editor, id: TLShapeId) =>
  useSettings.getState().features.fileImport && wordItem(editor, id) !== null

export const editedToast = (name: string, notice: string | null) =>
  [`Made sheets from ${name}`, 'the original is unchanged', notice].filter(Boolean).join(' · ')

/** Edit as sheets: a new chain to the right of the item, as one undo step. */
export async function editAsSheets(editor: Editor, id: TLShapeId) {
  const workspaceId = openWorkspaceId()
  const word = wordItem(editor, id)
  const bounds = editor.getShapePageBounds(id)
  if (!workspaceId || !word || !bounds) return
  const { name } = word.item.props
  try {
    const { doc, font, leftOut } = readDocx(await core.linkSource(workspaceId, word.linkId), paletteFromTokens())
    const sheetId = createShapeId()
    editor.markHistoryStoppingPoint('edit as sheets')
    // The sheet re-flows on mount: text past its last line moves on to new sheets of the chain.
    editor.createShape({
      id: sheetId,
      type: 'sheet',
      x: bounds.maxX + CHAIN_GAP,
      y: bounds.minY,
      props: { w: PAGE_W, doc, chainId: `c_${sheetId.slice(6, 14)}`, index: 0, font, caption: `From ${name}` },
    })
    editor.select(sheetId)
    useUi.getState().toast(editedToast(name, leftOutNotice(leftOut)))
  } catch (e) {
    fail('edit a Word document as sheets', e)
  }
}

export const canExportWord = (editor: Editor, id: TLShapeId) =>
  useSettings.getState().features.export && isSheet(editor, editor.getShape(id))

const wordName = (caption: string | undefined, fallback: string) => {
  const from = caption?.match(/^From (.+?)(\.docx?)?$/i)?.[1]
  return `${safeName(from ?? fallback)}.docx`
}

/** Export as Word…: the sheet's whole chain as one .docx, with split blocks joined again. */
export async function exportWord(editor: Editor, id: TLShapeId, title: string) {
  const sheet = editor.getShape(id)
  if (!isSheet(editor, sheet)) return
  const chain = chainOf(editor, sheet.props.chainId)
  try {
    const bytes = writeDocx(chainDoc(chain.map((s) => s.props.doc)), chain[0].props.font, paletteFromTokens())
    const path = await core.pickSavePath(wordName(chain[0].props.caption, title), 'docx')
    if (!path) return
    await core.exportWrite(path, bytes)
    useUi.getState().toast(`Exported ${path.split('/').pop()}`)
  } catch (e) {
    fail('export as Word', e)
  }
}

/** Show pages: a PDF or Word file card becomes its pages in the same place, as one undo step. */
export function canShowPages(editor: Editor, id: TLShapeId): boolean {
  const shape = editor.getShape(id)
  if (shape?.type !== 'filecard') return false
  const card = shape as FileCardShape
  return card.props.kind !== 'other' && parseRef(card.props.ref)?.type === 'link'
}

export function showPages(editor: Editor, id: TLShapeId) {
  if (!canShowPages(editor, id)) return
  const card = editor.getShape(id) as FileCardShape
  const { name, size, textPath, kind } = card.props
  const ref = parseRef(card.props.ref)
  if (ref?.type !== 'link' || kind === 'other') return
  const link = { linkId: ref.linkId, kind, name, size, textPath, status: 'ok' as const }
  editor.markHistoryStoppingPoint('show pages')
  let shown: TLShapeId | null = null
  editor.run(() => {
    shown = createDocument(editor, link, { x: card.x, y: card.y })
    editor.deleteShapes([id])
  })
  if (shown) editor.select(shown)
}
