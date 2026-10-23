// Lined-sheet rich text → Word (.docx) (07 §7), with the same mapping the reader uses, so a Word file
// opened as sheets and exported again keeps its supported formatting. Google Docs opens the result
// through File → Open → Upload.
import type { JSONContent } from '@tiptap/core'
import { strToU8, zipSync } from 'fflate'
import { DOCX_BODY_HALF_POINTS, H1_FONT_PX, H2_FONT_PX, MARGIN_BOTTOM, MARGIN_TOP, MARGIN_X } from '../../app/constants'
import { HIGHLIGHTS, type HighlightName } from '../../richtext/extensions'
import { INKS, type Ink } from '../../canvas/palette'
import type { SheetFont } from '../../shapes/sheet/types'
import { halfPointsOfPx, WORD_FONTS } from './model'
import type { DocxPalette } from './palette'
import { escapeXml, stripInvalidXml } from './xml'

const NS = [
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"',
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"',
].join(' ')
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
/** Twentieths of a point per CSS pixel (96 dpi): 1440 per inch. */
const TWIPS_PER_PX = 15
const LETTER_TWIPS = { w: 12240, h: 15840 }
/** Indent per list level, in twips (half an inch). */
const LIST_INDENT = 720
const LIST_HANGING = 360
const LEVELS = 9
const BULLETS = ['•', '◦', '▪']
const ORDERED_FORMATS = ['decimal', 'lowerLetter', 'lowerRoman']
const BOX = { open: '☐', done: '☑' }

/** Numbering ids in the written file: bullets, open and done checklist items; numbered lists follow. */
const NUM = { bullet: 1, open: 2, done: 3, firstOrdered: 4 }

type Mark = NonNullable<JSONContent['marks']>[number]

const nameOfVar = (value: unknown, prefix: string): string | null => {
  const m = new RegExp(`^var\\(--${prefix}-([a-z]+)\\)$`).exec(String(value ?? ''))
  return m ? m[1] : null
}

class Writer {
  private ordered: number[] = []
  private links: string[] = []
  private paragraphs: string[] = []

  constructor(private readonly palette: DocxPalette) {}

  write(doc: JSONContent): string {
    for (const block of doc.content ?? []) this.block(block, -1)
    return this.paragraphs.join('')
  }

  numberingStarts(): number[] {
    return this.ordered
  }

  linkTargets(): string[] {
    return this.links
  }

  private block(block: JSONContent, depth: number) {
    switch (block.type) {
      case 'heading': {
        const level = block.attrs?.level === 1 ? 1 : 2
        return this.paragraph(block, { style: `Heading${level}` })
      }
      case 'paragraph':
        return this.paragraph(block, depth >= 0 ? { indent: depth } : {})
      case 'bulletList':
        return this.list(block, depth + 1, () => NUM.bullet)
      case 'taskList':
        return this.list(block, depth + 1, (item) => (item.attrs?.checked ? NUM.done : NUM.open))
      case 'orderedList': {
        const start = Number(block.attrs?.start ?? 1)
        this.ordered.push(Number.isFinite(start) && start > 0 ? Math.round(start) : 1)
        const numId = NUM.firstOrdered + this.ordered.length - 1
        return this.list(block, depth + 1, () => numId)
      }
      default:
        // Unknown blocks keep their text as paragraphs.
        return (block.content ?? []).forEach((b) => this.block(b, depth))
    }
  }

  private list(list: JSONContent, depth: number, numOf: (item: JSONContent) => number) {
    const level = Math.min(depth, LEVELS - 1)
    for (const item of list.content ?? []) {
      const [first, ...rest] = item.content ?? []
      if (first?.type === 'paragraph' || first?.type === 'heading') {
        this.paragraph(first, { numId: numOf(item), level })
      } else {
        this.paragraph({ type: 'paragraph' }, { numId: numOf(item), level })
        if (first) this.block(first, depth)
      }
      rest.forEach((b) => this.block(b, depth))
    }
  }

  private paragraph(block: JSONContent, opts: { style?: string; numId?: number; level?: number; indent?: number }) {
    const pPr: string[] = []
    if (opts.style) pPr.push(`<w:pStyle w:val="${opts.style}"/>`)
    if (opts.numId) pPr.push(`<w:numPr><w:ilvl w:val="${opts.level ?? 0}"/><w:numId w:val="${opts.numId}"/></w:numPr>`)
    if (opts.indent !== undefined) pPr.push(`<w:ind w:left="${LIST_INDENT * (opts.indent + 1)}"/>`)
    const jc = { center: 'center', right: 'right', justify: 'both' }[String(block.attrs?.textAlign ?? '')]
    if (jc) pPr.push(`<w:jc w:val="${jc}"/>`)
    const runs = this.inline(block.content ?? [])
    this.paragraphs.push(`<w:p>${pPr.length ? `<w:pPr>${pPr.join('')}</w:pPr>` : ''}${runs}</w:p>`)
  }

  private inline(nodes: JSONContent[]): string {
    let out = ''
    let link: { href: string; runs: string } | null = null
    const flush = () => {
      if (!link) return
      this.links.push(link.href)
      out += `<w:hyperlink r:id="rIdLink${this.links.length}">${link.runs}</w:hyperlink>`
      link = null
    }
    for (const node of nodes) {
      const href = node.marks?.find((m) => m.type === 'link')?.attrs?.href as string | undefined
      const run = this.run(node, !!href)
      if (href && link?.href === href) link.runs += run
      else {
        flush()
        if (href) link = { href, runs: run }
        else out += run
      }
    }
    flush()
    return out
  }

  private run(node: JSONContent, inLink: boolean): string {
    const rPr = this.runProps(node.marks ?? [], inLink)
    const props = rPr ? `<w:rPr>${rPr}</w:rPr>` : ''
    if (node.type === 'hardBreak') return `<w:r>${props}<w:br/></w:r>`
    if (node.type !== 'text' || !node.text) return ''
    const parts = stripInvalidXml(node.text)
      .split(/(\t|\n)/)
      .map((part) => {
        if (part === '\t') return '<w:tab/>'
        if (part === '\n') return '<w:br/>'
        return part ? `<w:t xml:space="preserve">${escapeXml(part)}</w:t>` : ''
      })
    return `<w:r>${props}${parts.join('')}</w:r>`
  }

  /** Run properties in the order the schema requires (rStyle, b, i, strike, color, sz, u, shd). */
  private runProps(marks: Mark[], inLink: boolean): string {
    const has = (type: string) => marks.some((m) => m.type === type)
    const style = marks.find((m) => m.type === 'textStyle')?.attrs ?? {}
    const ink = nameOfVar(style.color, 'ink') as Ink | null
    const hl = nameOfVar(marks.find((m) => m.type === 'highlight')?.attrs?.color, 'hl') as HighlightName | null
    const px = parseFloat(String(style.fontSize ?? ''))
    const out: string[] = []
    if (inLink) out.push('<w:rStyle w:val="Hyperlink"/>')
    if (has('bold')) out.push('<w:b/><w:bCs/>')
    if (has('italic')) out.push('<w:i/><w:iCs/>')
    if (has('strike')) out.push('<w:strike/>')
    if (ink && INKS.includes(ink) && ink !== 'black' && !inLink)
      out.push(`<w:color w:val="${this.palette.inks[ink]}"/>`)
    if (px > 0) out.push(`<w:sz w:val="${halfPointsOfPx(px)}"/><w:szCs w:val="${halfPointsOfPx(px)}"/>`)
    if (has('underline') && !inLink) out.push('<w:u w:val="single"/>')
    if (hl && HIGHLIGHTS.includes(hl)) {
      out.push(`<w:shd w:val="clear" w:color="auto" w:fill="${this.palette.highlights[hl]}"/>`)
    }
    return out.join('')
  }
}

function levelXml(ilvl: number, format: string, text: string, start = 1): string {
  return (
    `<w:lvl w:ilvl="${ilvl}"><w:start w:val="${start}"/><w:numFmt w:val="${format}"/>` +
    `<w:lvlText w:val="${escapeXml(text)}"/><w:lvlJc w:val="left"/>` +
    `<w:pPr><w:ind w:left="${LIST_INDENT * (ilvl + 1)}" w:hanging="${LIST_HANGING}"/></w:pPr></w:lvl>`
  )
}

function abstractNum(id: number, level: (ilvl: number) => string): string {
  const levels = Array.from({ length: LEVELS }, (_, i) => level(i)).join('')
  return `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="hybridMultilevel"/>${levels}</w:abstractNum>`
}

function numberingXml(orderedStarts: number[]): string {
  const abstracts = [
    abstractNum(0, (i) => levelXml(i, 'bullet', BULLETS[i % BULLETS.length])),
    abstractNum(1, (i) => levelXml(i, ORDERED_FORMATS[i % ORDERED_FORMATS.length], `%${i + 1}.`)),
    abstractNum(2, (i) => levelXml(i, 'bullet', BOX.open)),
    abstractNum(3, (i) => levelXml(i, 'bullet', BOX.done)),
  ]
  const num = (id: number, abstract: number, override = '') =>
    `<w:num w:numId="${id}"><w:abstractNumId w:val="${abstract}"/>${override}</w:num>`
  const nums = [num(NUM.bullet, 0), num(NUM.open, 2), num(NUM.done, 3)]
  orderedStarts.forEach((start, i) =>
    nums.push(
      num(NUM.firstOrdered + i, 1, `<w:lvlOverride w:ilvl="0"><w:startOverride w:val="${start}"/></w:lvlOverride>`),
    ),
  )
  return `${XML_HEAD}<w:numbering ${NS}>${abstracts.join('')}${nums.join('')}</w:numbering>`
}

function stylesXml(font: SheetFont, palette: DocxPalette): string {
  const face = WORD_FONTS[font]
  const fonts = `<w:rFonts w:ascii="${face}" w:hAnsi="${face}" w:cs="${face}" w:eastAsia="${face}"/>`
  const heading = (level: 1 | 2, px: number) =>
    `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/>` +
    `<w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>` +
    `<w:pPr><w:keepNext/><w:outlineLvl w:val="${level - 1}"/></w:pPr>` +
    `<w:rPr><w:b/><w:bCs/><w:sz w:val="${halfPointsOfPx(px)}"/><w:szCs w:val="${halfPointsOfPx(px)}"/></w:rPr></w:style>`
  return (
    `${XML_HEAD}<w:styles ${NS}>` +
    `<w:docDefaults><w:rPrDefault><w:rPr>${fonts}` +
    `<w:sz w:val="${DOCX_BODY_HALF_POINTS}"/><w:szCs w:val="${DOCX_BODY_HALF_POINTS}"/></w:rPr></w:rPrDefault>` +
    `<w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>` +
    `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>` +
    heading(1, H1_FONT_PX) +
    heading(2, H2_FONT_PX) +
    `<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/>` +
    `<w:rPr><w:color w:val="${palette.inks.blue}"/><w:u w:val="single"/></w:rPr></w:style>` +
    `</w:styles>`
  )
}

function documentXml(body: string): string {
  const margin = (px: number) => px * TWIPS_PER_PX
  const sect =
    `<w:sectPr><w:pgSz w:w="${LETTER_TWIPS.w}" w:h="${LETTER_TWIPS.h}"/>` +
    `<w:pgMar w:top="${margin(MARGIN_TOP)}" w:right="${margin(MARGIN_X)}" w:bottom="${margin(MARGIN_BOTTOM)}" ` +
    `w:left="${margin(MARGIN_X)}" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>`
  return `${XML_HEAD}<w:document ${NS}><w:body>${body}${sect}</w:body></w:document>`
}

function documentRels(links: string[]): string {
  const rels = [
    `<Relationship Id="rIdStyles" Type="${REL}/styles" Target="styles.xml"/>`,
    `<Relationship Id="rIdNumbering" Type="${REL}/numbering" Target="numbering.xml"/>`,
    ...links.map(
      (href, i) =>
        `<Relationship Id="rIdLink${i + 1}" Type="${REL}/hyperlink" Target="${escapeXml(href)}" TargetMode="External"/>`,
    ),
  ]
  return `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`
}

const CONTENT_TYPES =
  `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
  `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
  `<Default Extension="xml" ContentType="application/xml"/>` +
  `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
  `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
  `<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>` +
  `</Types>`

const PACKAGE_RELS =
  `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`

/** A Word file of `doc`, on Letter pages with the sheet's margins, in the sheet's font. */
export function writeDocx(doc: JSONContent, font: SheetFont, palette: DocxPalette): Uint8Array {
  const writer = new Writer(palette)
  const body = writer.write(doc)
  return zipSync(
    {
      '[Content_Types].xml': strToU8(CONTENT_TYPES),
      '_rels/.rels': strToU8(PACKAGE_RELS),
      'word/document.xml': strToU8(documentXml(body)),
      'word/styles.xml': strToU8(stylesXml(font, palette)),
      'word/numbering.xml': strToU8(numberingXml(writer.numberingStarts())),
      'word/_rels/document.xml.rels': strToU8(documentRels(writer.linkTargets())),
    },
    { level: 6 },
  )
}
