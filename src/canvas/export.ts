// Export the visible tab as PNG or PDF (04 §6). Only reachable when the `export` feature is on.
import { PDFDocument } from 'pdf-lib'
import type { Editor, TLShapeId } from 'tldraw'
import { core } from '../ipc/commands'
import { sheetsInOrder } from '../shapes/sheet/geometry'

const EXPORT_SCALE = 2
/** US Letter in PDF points. */
const LETTER = { w: 612, h: 792 }
const CANVAS_PAGE_MARGIN = 36

async function png(editor: Editor, ids: TLShapeId[], background: boolean): Promise<Uint8Array> {
  const { blob } = await editor.toImage(ids, { format: 'png', scale: EXPORT_SCALE, background, padding: 0 })
  return new Uint8Array(await blob.arrayBuffer())
}

export const safeName = (title: string) => title.replace(/[/\\:*?"<>|]/g, '-').trim() || 'Untitled'

/** False for a tab with no items; there is nothing to write. */
export const hasContent = (editor: Editor) => editor.getCurrentPageShapeIds().size > 0

/** Returns the saved path, or null when the user cancelled or there is nothing to export. */
export async function exportPng(editor: Editor, title: string): Promise<string | null> {
  const ids = [...editor.getCurrentPageShapeIds()]
  if (ids.length === 0) return null
  const path = await core.pickSavePath(`${safeName(title)}.png`, 'png')
  if (!path) return null
  await core.exportWrite(path, await png(editor, ids, true))
  return path
}

/** One Letter page per sheet in tab order, then one "Canvas" page with everything else. */
export async function buildPdf(editor: Editor): Promise<Uint8Array | null> {
  const sheets = sheetsInOrder(editor)
  const sheetIds = new Set<TLShapeId>(sheets.map((s) => s.id))
  const others = editor
    .getCurrentPageShapesSorted()
    .filter((s) => !sheetIds.has(s.id) && s.parentId === editor.getCurrentPageId())
  if (sheets.length === 0 && others.length === 0) return null
  const pdf = await PDFDocument.create()
  for (const sheet of sheets) {
    const image = await pdf.embedPng(await png(editor, [sheet.id], false))
    pdf.addPage([LETTER.w, LETTER.h]).drawImage(image, { x: 0, y: 0, width: LETTER.w, height: LETTER.h })
  }
  if (others.length > 0) {
    const image = await pdf.embedPng(
      await png(
        editor,
        others.map((s) => s.id),
        true,
      ),
    )
    const box = { w: LETTER.w - 2 * CANVAS_PAGE_MARGIN, h: LETTER.h - 2 * CANVAS_PAGE_MARGIN }
    const fit = Math.min(box.w / image.width, box.h / image.height, 1)
    const [w, h] = [image.width * fit, image.height * fit]
    pdf
      .addPage([LETTER.w, LETTER.h])
      .drawImage(image, { x: (LETTER.w - w) / 2, y: (LETTER.h - h) / 2, width: w, height: h })
  }
  pdf.setTitle('Inkboard export')
  return pdf.save()
}

/**
 * Asks where to save first, so a cancelled dialog costs no rendering. Returns null when the user
 * cancelled, there is nothing to export, or the editor was disposed (the tab closed) mid-render.
 */
export async function exportPdf(editor: Editor, title: string): Promise<string | null> {
  if (!hasContent(editor)) return null
  const path = await core.pickSavePath(`${safeName(title)}.pdf`, 'pdf')
  if (!path || editor.isDisposed) return null
  let bytes: Uint8Array | null
  try {
    bytes = await buildPdf(editor)
  } catch (e) {
    if (editor.isDisposed) return null
    throw e
  }
  if (!bytes || editor.isDisposed) return null
  await core.exportWrite(path, bytes)
  return path
}
