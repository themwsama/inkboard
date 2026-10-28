// Documents the fake core serves (07 §6–7): a PDF with numbered pages and a sample Word essay.
// Loaded on first use, so the app's own bundle does not carry pdf-lib.
import type { JSONContent } from '@tiptap/core'

const LETTER: [number, number] = [612, 792]
const PAGE_LABEL_PT = 48
const GREY = 0.35

const pdfCache = new Map<string, Promise<Uint8Array>>()
let docxCache: Promise<Uint8Array> | null = null

/** A PDF whose pages each say their number, so tests can tell pages apart. Built once per shape. */
export async function fakePdf(pages: number, size: [number, number] = LETTER): Promise<Uint8Array> {
  const key = `${pages}:${size.join('x')}`
  let made = pdfCache.get(key)
  if (!made) {
    made = drawPdf(pages, size)
    pdfCache.set(key, made)
    made.catch(() => pdfCache.delete(key))
  }
  return (await made).slice()
}

async function drawPdf(pages: number, size: [number, number]): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib')
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  for (let n = 1; n <= pages; n++) {
    const page = pdf.addPage(size)
    const label = `Page ${n}`
    const width = font.widthOfTextAtSize(label, PAGE_LABEL_PT)
    page.drawText(label, {
      x: (size[0] - width) / 2,
      y: size[1] / 2,
      size: PAGE_LABEL_PT,
      font,
      color: rgb(GREY, GREY, GREY),
    })
  }
  return pdf.save()
}

const text = (t: string, ...marks: NonNullable<JSONContent['marks']>): JSONContent =>
  marks.length ? { type: 'text', text: t, marks } : { type: 'text', text: t }
const paragraph = (...content: JSONContent[]): JSONContent => ({ type: 'paragraph', content })
const item = (t: string): JSONContent => ({ type: 'listItem', content: [paragraph(text(t))] })
const task = (t: string, checked: boolean): JSONContent => ({
  type: 'taskItem',
  attrs: { checked },
  content: [paragraph(text(t))],
})

const FILLER =
  'A heat engine takes heat from a hot reservoir, turns part of it into work and gives the rest to a cold ' +
  'reservoir. No engine working between the same two temperatures can do better than a reversible one.'

/** An essay long enough to run onto a second sheet, using every format sheets keep. */
const ESSAY: JSONContent = {
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 1 }, content: [text('Essay draft')] },
    paragraph(
      text('The '),
      text('Carnot', { type: 'bold' }),
      text(' cycle is '),
      text('reversible', { type: 'italic' }),
      text(', and its efficiency depends '),
      text('only', { type: 'underline' }),
      text(' on '),
      text('two temperatures', { type: 'highlight', attrs: { color: 'var(--hl-yellow)' } }),
      text('.'),
    ),
    { type: 'heading', attrs: { level: 2 }, content: [text('Outline')] },
    { type: 'bulletList', content: [item('Isothermal expansion'), item('Adiabatic expansion'), item('Compression')] },
    { type: 'taskList', content: [task('Find a source', true), task('Write the conclusion', false)] },
    paragraph(
      text('See '),
      text('the lecture notes', { type: 'link', attrs: { href: 'https://example.com/carnot' } }),
      text('.'),
    ),
    ...Array.from({ length: 30 }, () => paragraph(text(FILLER))),
  ],
}

/** The sample Word document behind a fake .docx link. Built once; each caller gets a copy. */
export async function fakeDocx(): Promise<Uint8Array> {
  docxCache ??= writeEssay()
  docxCache.catch(() => (docxCache = null))
  return (await docxCache).slice()
}

/** Loads the document modules ahead of a test, so its own time budget is not spent importing them. */
export async function preloadFakeDocs(): Promise<void> {
  await Promise.all([fakePdf(1), fakeDocx()])
}

async function writeEssay(): Promise<Uint8Array> {
  const [{ writeDocx }, { paletteFromTokens }] = await Promise.all([
    import('../../files/docx/write'),
    import('../../files/docx/palette'),
  ])
  return writeDocx(ESSAY, 'serif', paletteFromTokens())
}
