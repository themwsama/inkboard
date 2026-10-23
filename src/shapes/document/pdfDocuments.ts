// Pages of linked PDFs and Word documents, drawn with PDF.js (07 §6). The library and its worker
// load on first use. Open documents are shared by every item that shows the same file version;
// beyond DOC_CACHE_SIZE, ones no item shows any more are closed.
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import { DOC_CACHE_SIZE, DOC_MAX_RENDER_PX } from '../../app/constants'
import { core } from '../../ipc/commands'

type PdfJs = typeof import('pdfjs-dist')

export interface OpenDocument {
  pdf: PDFDocumentProxy
  pages: number
  /** Height over width of the first page; every page is laid out at this ratio. */
  aspect: number
}

interface Entry {
  opening: Promise<OpenDocument>
  users: number
}

let library: Promise<PdfJs> | null = null
const entries = new Map<string, Entry>()

// The legacy build runs in the macOS 13 webview (Safari 16), the oldest the app supports.
function pdfJs(): Promise<PdfJs> {
  library ??= Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs') as Promise<PdfJs>,
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]).then(
    ([lib, worker]) => {
      lib.GlobalWorkerOptions.workerSrc = worker.default
      return lib
    },
    (e: unknown) => {
      library = null
      throw e
    },
  )
  return library
}

async function open(linkId: string, version: number): Promise<OpenDocument> {
  const [lib, data] = await Promise.all([pdfJs(), core.linkPdf(linkId, version)])
  // No font files to fetch: fonts a PDF does not embed come from the Mac.
  const pdf = await lib.getDocument({ data, useSystemFonts: true }).promise
  const { width, height } = (await pdf.getPage(1)).getViewport({ scale: 1 })
  return { pdf, pages: pdf.numPages, aspect: height / width }
}

function closeUnused() {
  for (const [key, entry] of entries) {
    if (entries.size <= DOC_CACHE_SIZE) return
    if (entry.users > 0) continue
    entries.delete(key)
    entry.opening.then((d) => d.pdf.loadingTask.destroy()).catch(() => undefined)
  }
}

/** Opens a document for one item. Call the returned `release` when the item stops showing it. */
export function acquireDocument(linkId: string, version: number): { opening: Promise<OpenDocument>; release(): void } {
  const key = `${linkId}@${version}`
  let entry = entries.get(key)
  if (entry) entries.delete(key) // re-inserted below as the most recently used
  entry ??= { opening: open(linkId, version), users: 0 }
  const current = entry
  current.users++
  entries.set(key, current)
  // A failed open is forgotten, so the next item to show the file tries again.
  current.opening.catch(() => entries.get(key) === current && entries.delete(key))
  let released = false
  return {
    opening: current.opening,
    release() {
      if (released) return
      released = true
      current.users--
      closeUnused()
    },
  }
}

/**
 * Draws page `n` to fit `width` CSS pixels at `density` device pixels per CSS pixel. It is drawn
 * off screen and copied in when done, so a sharper redraw never flashes blank.
 */
export function drawPage(
  doc: OpenDocument,
  n: number,
  canvas: HTMLCanvasElement,
  width: number,
  density: number,
): { done: Promise<void>; cancel(): void } {
  let task: RenderTask | null = null
  let cancelled = false
  const done = doc.pdf.getPage(n).then(async (page) => {
    if (cancelled) return
    const base = page.getViewport({ scale: 1 })
    const longest = Math.max(base.width, base.height)
    const scale = Math.min((width * density) / base.width, DOC_MAX_RENDER_PX / longest)
    const viewport = page.getViewport({ scale })
    const scratch = document.createElement('canvas')
    scratch.width = Math.ceil(viewport.width)
    scratch.height = Math.ceil(viewport.height)
    task = page.render({ canvas: scratch, viewport })
    await task.promise
    if (cancelled) return
    canvas.width = scratch.width
    canvas.height = scratch.height
    canvas.getContext('2d')?.drawImage(scratch, 0, 0)
  })
  return {
    done: done.catch((e: unknown) => {
      if (!cancelled) throw e
    }),
    cancel() {
      cancelled = true
      task?.cancel()
    },
  }
}
