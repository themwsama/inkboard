// Word (.docx) → lined-sheet rich text (07 §7). Headings, bold, italic, underline, strike, highlight,
// font size, ink colors, alignment, bullet and numbered lists, checklists and links map across;
// everything else is left out and named in the notice. The file is only read.
import type { JSONContent } from '@tiptap/core'
import { strFromU8, unzipSync } from 'fflate'
import { highlightVar, inkVar } from '../../richtext/extensions'
import {
  buildLists,
  CHECKED,
  leadingCheckbox,
  settle,
  trimStart,
  typedList,
  UNCHECKED,
  type ListInfo,
  type ReadParagraph,
} from './blocks'
import { sheetFontOf, type LeftOut, type SheetsFromWord } from './model'
import { highlightOfFill, highlightOfName, inkOfColor, type DocxPalette } from './palette'
import { RunReader, type Mark, type RunContext, type RunProps } from './runs'
import { attr, child, childVal, children, descendants, elements, parseXml, toggle } from './xml'

/** Word's size when a document sets none: 10 pt. */
const WORD_DEFAULT_HALF_POINTS = 20
const MAX_LEVEL = 8

interface StyleInfo {
  name: string
  basedOn: string | null
  run: RunProps
  numbering: { numId: string; ilvl: number } | null
  outline: number | null
}

interface Level {
  format: string
  text: string
  start: number
}

const NOT_WORD = "This file isn't a Word document"

/** The key counted for more than half of all, or null when none is. */
function majority<K>(counts: Map<K, number>): K | null {
  const total = [...counts.values()].reduce((a, b) => a + b, 0)
  for (const [k, n] of counts) if (n * 2 > total) return k
  return null
}

class Reader implements RunContext {
  readonly leftOut = new Set<LeftOut>()
  private styles = new Map<string, StyleInfo>()
  private defaultParagraphStyle: string | null = null
  private base: RunProps = {}
  private nums = new Map<string, { levels: Level[]; starts: Map<number, number> }>()
  private links = new Map<string, string>()
  private sizes = new Map<number, number>()
  private fonts = new Map<string, number>()
  private styleFont: string | null = null

  constructor(
    private readonly files: Record<string, Uint8Array>,
    private readonly palette: DocxPalette,
  ) {}

  private part(path: string): Document | null {
    const bytes = this.files[path]
    return bytes ? parseXml(strFromU8(bytes)) : null
  }

  /** The main document part, as `_rels/.rels` names it. */
  mainPath(): string {
    const rels = this.part('_rels/.rels')
    const main = descendants(rels, 'Relationship').find((r) => attr(r, 'Type')?.endsWith('/officeDocument'))
    const target = attr(main, 'Target')?.replace(/^\//, '')
    return target && this.files[target] ? target : 'word/document.xml'
  }

  load(mainPath: string) {
    const dir = mainPath.slice(0, mainPath.lastIndexOf('/') + 1)
    const rels = descendants(this.part(`${dir}_rels/${mainPath.slice(dir.length)}.rels`), 'Relationship')
    const resolve = (target: string) => (target.startsWith('/') ? target.slice(1) : `${dir}${target}`)
    const partOf = (suffix: string, fallback: string) => {
      const rel = rels.find((r) => attr(r, 'Type')?.endsWith(suffix) && attr(r, 'TargetMode') !== 'External')
      return rel ? resolve(attr(rel, 'Target') ?? '') : fallback
    }
    for (const r of rels) {
      const id = attr(r, 'Id')
      const target = attr(r, 'Target')
      if (id && target && attr(r, 'Type')?.endsWith('/hyperlink')) this.links.set(id, target)
    }
    this.readStyles(this.part(partOf('/styles', 'word/styles.xml')))
    this.readNumbering(this.part(partOf('/numbering', 'word/numbering.xml')))
    this.styleFont ??= this.themeFont(this.part(partOf('/theme', 'word/theme/theme1.xml')))
  }

  // ---- styles and numbering ----

  private readRunProps(rPr: Element | null): RunProps {
    if (!rPr) return {}
    const props: RunProps = {}
    const set = <K extends keyof RunProps>(key: K, value: RunProps[K] | undefined) => {
      if (value !== undefined) props[key] = value
    }
    set('bold', toggle(rPr, 'b'))
    set('italic', toggle(rPr, 'i'))
    const u = child(rPr, 'u')
    if (u) props.underline = attr(u, 'val') !== 'none'
    set('strike', toggle(rPr, 'strike') ?? toggle(rPr, 'dstrike'))
    set('hidden', toggle(rPr, 'vanish'))
    const sz = Number(childVal(rPr, 'sz'))
    if (sz > 0) props.halfPoints = sz
    const fonts = child(rPr, 'rFonts')
    if (fonts) set('font', attr(fonts, 'ascii') ?? attr(fonts, 'hAnsi') ?? undefined)
    const color = child(rPr, 'color')
    if (color) props.color = attr(color, 'val')
    const highlight = child(rPr, 'highlight')
    const shd = child(rPr, 'shd')
    if (highlight) props.highlight = highlightOfName(attr(highlight, 'val'))
    else if (shd) props.highlight = highlightOfFill(attr(shd, 'fill'), this.palette)
    return props
  }

  private readStyles(doc: Document | null) {
    const root = doc?.documentElement
    this.base = this.readRunProps(child(child(child(root, 'docDefaults'), 'rPrDefault'), 'rPr'))
    for (const s of children(root, 'style')) {
      const id = attr(s, 'styleId')
      if (!id) continue
      const pPr = child(s, 'pPr')
      const numPr = child(pPr, 'numPr')
      const numId = childVal(numPr, 'numId')
      const outline = childVal(pPr, 'outlineLvl')
      this.styles.set(id, {
        name: (childVal(s, 'name') ?? id).toLowerCase(),
        basedOn: childVal(s, 'basedOn'),
        run: this.readRunProps(child(s, 'rPr')),
        numbering: numId ? { numId, ilvl: Number(childVal(numPr, 'ilvl') ?? 0) } : null,
        outline: outline === null ? null : Number(outline),
      })
      const isDefault = ['1', 'true', 'on'].includes(attr(s, 'default') ?? '')
      if (attr(s, 'type') === 'paragraph' && isDefault) this.defaultParagraphStyle = id
    }
    this.styleFont = this.runOfStyles(this.defaultParagraphStyle).font ?? null
  }

  private themeFont(theme: Document | null): string | null {
    return attr(child(descendants(theme, 'minorFont')[0] ?? null, 'latin'), 'typeface')
  }

  /** A style and the styles it is based on, nearest first. */
  private styleChain(id: string | null): StyleInfo[] {
    const chain: StyleInfo[] = []
    const seen = new Set<string>()
    for (let s = id; s && !seen.has(s);) {
      seen.add(s)
      const style = this.styles.get(s)
      if (!style) break
      chain.push(style)
      s = style.basedOn
    }
    return chain
  }

  /** Document defaults, then the style chain from its root down to `id`. */
  private runOfStyles(id: string | null, base: RunProps = this.base): RunProps {
    return this.styleChain(id).reduceRight<RunProps>((acc, s) => ({ ...acc, ...s.run }), { ...base })
  }

  private readNumbering(doc: Document | null) {
    const root = doc?.documentElement
    const abstracts = new Map<string, Level[]>()
    for (const a of children(root, 'abstractNum')) {
      const levels: Level[] = []
      for (const lvl of children(a, 'lvl')) {
        levels[Number(attr(lvl, 'ilvl') ?? 0)] = {
          format: childVal(lvl, 'numFmt') ?? 'decimal',
          text: childVal(lvl, 'lvlText') ?? '',
          start: Number(childVal(lvl, 'start') ?? 1),
        }
      }
      abstracts.set(attr(a, 'abstractNumId') ?? '', levels)
    }
    for (const n of children(root, 'num')) {
      const starts = new Map<number, number>()
      for (const o of children(n, 'lvlOverride')) {
        const start = childVal(o, 'startOverride')
        if (start !== null) starts.set(Number(attr(o, 'ilvl') ?? 0), Number(start))
      }
      const levels = abstracts.get(childVal(n, 'abstractNumId') ?? '') ?? []
      this.nums.set(attr(n, 'numId') ?? '', { levels, starts })
    }
  }

  private listOf(numId: string | null, ilvl: number): ListInfo | null {
    if (!numId || numId === '0') return null
    const num = this.nums.get(numId)
    const level = Math.min(Math.max(ilvl, 0), MAX_LEVEL)
    const def = num?.levels[level] ?? num?.levels[0]
    if (!num || !def || def.format === 'none') return null
    const start = num.starts.get(level) ?? def.start
    const info = { level, numId, start, checked: false }
    if (def.format !== 'bullet') return { ...info, kind: 'orderedList' }
    if (CHECKED.test(def.text)) return { ...info, kind: 'taskList', checked: true }
    if (UNCHECKED.test(def.text)) return { ...info, kind: 'taskList' }
    return { ...info, kind: 'bulletList' }
  }

  private headingLevel(styleId: string | null, outline: string | null): 1 | 2 | null {
    const chain = this.styleChain(styleId)
    const name = chain.map((s) => s.name).find((n) => /^(heading \d|title)$/.test(n))
    const fromOutline = outline !== null ? Number(outline) : (chain.find((s) => s.outline !== null)?.outline ?? null)
    const n = name === 'title' ? 0 : name ? Number(name.slice(8)) - 1 : fromOutline
    if (n === null || !Number.isFinite(n) || n < 0 || n > MAX_LEVEL) return null
    if (n >= 2) this.leftOut.add('headings')
    return n === 0 ? 1 : 2
  }

  // ---- RunContext ----

  runPropsOf(rPr: Element | null): RunProps {
    return { ...this.runOfStyles(childVal(rPr, 'rStyle'), {}), ...this.readRunProps(rPr) }
  }

  linkOf(el: Element): string | null {
    const id = attr(el, 'id')
    return id ? (this.links.get(id) ?? null) : null
  }

  marksOf(props: RunProps, inLink: boolean): Mark[] {
    const marks: Mark[] = []
    if (props.bold) marks.push({ type: 'bold' })
    if (props.italic) marks.push({ type: 'italic' })
    // A link's own underline and color are how Word draws links, not formatting.
    if (props.underline && !inLink) marks.push({ type: 'underline' })
    if (props.strike) marks.push({ type: 'strike' })
    if (props.highlight) marks.push({ type: 'highlight', attrs: { color: highlightVar(props.highlight) } })
    const ink = inLink ? null : inkOfColor(props.color ?? null, this.palette)
    const style: Record<string, unknown> = { halfPoints: props.halfPoints ?? WORD_DEFAULT_HALF_POINTS }
    if (ink) style.color = inkVar(ink)
    marks.push({ type: 'textStyle', attrs: style })
    return marks
  }

  tally(props: RunProps, chars: number) {
    const hp = props.halfPoints ?? WORD_DEFAULT_HALF_POINTS
    this.sizes.set(hp, (this.sizes.get(hp) ?? 0) + chars)
    if (props.font) this.fonts.set(props.font, (this.fonts.get(props.font) ?? 0) + chars)
  }

  // ---- body ----

  read(main: Document): SheetsFromWord {
    const body = child(main.documentElement, 'body')
    const sect = child(body, 'sectPr')
    if (child(sect, 'headerReference') || child(sect, 'footerReference')) this.leftOut.add('headers')
    const paragraphs = this.blocks(body).map(typedList)
    // Body text is the size most of the text is set in (TextEdit sets every run's size directly),
    // else the size the styles give it.
    const styled = this.runOfStyles(this.defaultParagraphStyle).halfPoints
    const bodyHalfPoints = majority(this.sizes) ?? styled ?? WORD_DEFAULT_HALF_POINTS
    // A document with heading styles uses them; one without may set its headings as big bold lines.
    const promote = ![...this.styles.values()].some((s) => /^(heading \d|title)$/.test(s.name))
    const content = buildLists(paragraphs.map((p) => settle(p, bodyHalfPoints, promote)))
    return {
      doc: { type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] },
      font: sheetFontOf(majority(this.fonts) ?? this.styleFont),
      leftOut: [...this.leftOut],
    }
  }

  private blocks(parent: Element | null): ReadParagraph[] {
    return elements(parent).flatMap((el): ReadParagraph[] => {
      switch (el.localName) {
        case 'p':
          return [this.paragraph(el)]
        case 'tbl':
          this.leftOut.add('tables')
          return descendants(el, 'tc').flatMap((cell) => this.blocks(cell))
        case 'sdt':
          return this.blocks(child(el, 'sdtContent'))
        case 'customXml':
        case 'ins':
          return this.blocks(el)
        default:
          return []
      }
    })
  }

  private paragraph(p: Element): ReadParagraph {
    const pPr = child(p, 'pPr')
    if (child(child(pPr, 'sectPr'), 'headerReference') || child(child(pPr, 'sectPr'), 'footerReference')) {
      this.leftOut.add('headers')
    }
    const styleId = childVal(pPr, 'pStyle') ?? this.defaultParagraphStyle
    const numPr = child(pPr, 'numPr')
    const styleNum = this.styleChain(styleId).find((s) => s.numbering)?.numbering ?? null
    const numId = childVal(numPr, 'numId') ?? styleNum?.numId ?? null
    let list = this.listOf(numId, Number(childVal(numPr, 'ilvl') ?? styleNum?.ilvl ?? 0))
    const heading = list ? null : this.headingLevel(styleId, childVal(pPr, 'outlineLvl'))
    // Inside a heading only direct formatting counts: the heading's own look comes from its level.
    const runs = new RunReader(this, heading ? {} : this.runOfStyles(styleId), !heading)
    runs.read(p)
    let content = runs.content()
    const box = runs.checkbox
      ? { checked: runs.checkbox.checked, content: trimStart(content) }
      : leadingCheckbox(content)
    if (box) {
      content = box.content
      list = { kind: 'taskList', level: list?.level ?? 0, numId: list?.numId ?? 'box', start: 1, checked: box.checked }
    }
    const align = alignOf(childVal(pPr, 'jc'))
    const attrs: Record<string, unknown> = {}
    if (heading) attrs.level = heading
    if (align) attrs.textAlign = align
    const block: JSONContent = { type: heading ? 'heading' : 'paragraph' }
    if (Object.keys(attrs).length) block.attrs = attrs
    if (content.length) block.content = content
    return { block, list, indent: Number(attr(child(pPr, 'ind'), 'left') ?? attr(child(pPr, 'ind'), 'start') ?? 0) }
  }
}

function alignOf(jc: string | null): string | null {
  switch (jc) {
    case 'center':
      return 'center'
    case 'right':
    case 'end':
      return 'right'
    case 'both':
    case 'distribute':
      return 'justify'
    default:
      return null
  }
}

/** Reads a .docx file's bytes. Throws when the bytes are not a Word document. */
export function readDocx(bytes: Uint8Array, palette: DocxPalette): SheetsFromWord {
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(bytes, { filter: (file) => /\.(xml|rels)$/i.test(file.name) })
  } catch {
    throw new Error(NOT_WORD)
  }
  const reader = new Reader(files, palette)
  const mainPath = reader.mainPath()
  const main = files[mainPath] ? parseXml(strFromU8(files[mainPath])) : null
  if (!main || !child(main.documentElement, 'body')) throw new Error(NOT_WORD)
  reader.load(mainPath)
  return reader.read(main)
}
