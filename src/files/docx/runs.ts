// The inline content of one Word paragraph: runs, links (by relationship or field), breaks and a
// leading checkbox content control.
import type { JSONContent } from '@tiptap/core'
import type { HighlightName } from '../../richtext/extensions'
import type { LeftOut } from './model'
import { attr, child, descendants, elements, toggle } from './xml'

export type Mark = NonNullable<JSONContent['marks']>[number]

/** Run formatting, before it becomes marks. Undefined means "not set at this level". */
export interface RunProps {
  bold?: boolean
  italic?: boolean
  underline?: boolean
  strike?: boolean
  hidden?: boolean
  halfPoints?: number
  font?: string | null
  color?: string | null
  highlight?: HighlightName | null
}

/** What a run needs from the document: its styles, relationships and palette. */
export interface RunContext {
  readonly leftOut: Set<LeftOut>
  runPropsOf(rPr: Element | null): RunProps
  linkOf(el: Element): string | null
  /** Marks for a run; the size stays in half-points (`textStyle.halfPoints`) until the body size is known. */
  marksOf(props: RunProps, inLink: boolean): Mark[]
  /** Counts text per size and font, to find the body text's. */
  tally(props: RunProps, chars: number): void
}

interface Field {
  instr: string
  href: string | null
  inResult: boolean
}

/** The URL of a `HYPERLINK "…"` field; internal anchors (`\l`) are not links. */
export function hrefOfField(instr: string | null): string | null {
  const m = /^\s*HYPERLINK\s+(?!\\l)"([^"]+)"/i.exec(instr ?? '')
  return m ? m[1] : null
}

const sameMarks = (a: JSONContent, b: JSONContent) => JSON.stringify(a.marks ?? []) === JSON.stringify(b.marks ?? [])

/** Joins neighboring text with the same marks, as the editor stores it. */
export function mergeText(nodes: JSONContent[]): JSONContent[] {
  return nodes.reduce<JSONContent[]>((out, node) => {
    const last = out[out.length - 1]
    if (last?.type === 'text' && node.type === 'text' && sameMarks(last, node)) {
      return [...out.slice(0, -1), { ...last, text: `${last.text}${node.text}` }]
    }
    return [...out, node]
  }, [])
}

export class RunReader {
  private nodes: JSONContent[] = []
  private fields: Field[] = []
  /** A Word checkbox content control at the start of the paragraph. */
  checkbox: { checked: boolean } | null = null

  constructor(
    private readonly doc: RunContext,
    private readonly paragraphRun: RunProps,
    /** Heading text is not counted when finding the body text's size. */
    private readonly isBodyText = true,
  ) {}

  content(): JSONContent[] {
    return mergeText(this.nodes)
  }

  read(parent: Element | null, href: string | null = null) {
    for (const el of elements(parent)) this.node(el, href)
  }

  private fieldHref(): string | null {
    for (let i = this.fields.length - 1; i >= 0; i--) if (this.fields[i].inResult) return this.fields[i].href
    return null
  }

  private node(el: Element, href: string | null) {
    switch (el.localName) {
      case 'r':
        return this.run(el, href ?? this.fieldHref())
      case 'hyperlink':
        return this.read(el, this.doc.linkOf(el) ?? href)
      case 'fldSimple':
        return this.read(el, hrefOfField(attr(el, 'instr')) ?? href)
      case 'sdt':
        return this.contentControl(el, href)
      case 'ins':
      case 'smartTag':
      case 'customXml':
      case 'dir':
      case 'bdo':
        return this.read(el, href)
      case 'oMath':
      case 'oMathPara':
        return void this.doc.leftOut.add('equations')
      case 'commentRangeStart':
        return void this.doc.leftOut.add('comments')
      default:
        return undefined
    }
  }

  private contentControl(sdt: Element, href: string | null) {
    const box = descendants(child(sdt, 'sdtPr'), 'checkbox')[0]
    if (box && !this.checkbox && this.nodes.length === 0) {
      // The control's own glyph (☐ or ☒) is not text.
      this.checkbox = { checked: toggle(box, 'checked') ?? false }
      return
    }
    this.read(child(sdt, 'sdtContent'), href)
  }

  private run(r: Element, href: string | null) {
    const props = { ...this.paragraphRun, ...this.doc.runPropsOf(child(r, 'rPr')) }
    if (props.hidden) return
    const marks = this.doc.marksOf(props, href !== null)
    const all = href ? [...marks, { type: 'link', attrs: { href } }] : marks
    const text = (value: string) => {
      if (!value) return
      if (this.isBodyText) this.doc.tally(props, value.length)
      this.nodes.push(all.length ? { type: 'text', text: value, marks: all } : { type: 'text', text: value })
    }
    const inInstruction = () => this.fields.some((f) => !f.inResult)
    for (const el of elements(r)) {
      switch (el.localName) {
        case 't':
          if (!inInstruction()) text(el.textContent ?? '')
          break
        case 'tab':
          text('\t')
          break
        case 'noBreakHyphen':
          text('-')
          break
        case 'br':
        case 'cr':
          // Page and column breaks are where Word's pages end; sheets break pages on their own.
          if (attr(el, 'type') !== 'page' && attr(el, 'type') !== 'column') this.nodes.push({ type: 'hardBreak' })
          break
        case 'instrText': {
          const f = this.fields[this.fields.length - 1]
          if (f && !f.inResult) f.instr += el.textContent ?? ''
          break
        }
        case 'fldChar':
          this.fieldChar(attr(el, 'fldCharType'))
          break
        case 'drawing':
        case 'pict':
        case 'object':
        case 'AlternateContent':
          this.doc.leftOut.add('pictures')
          break
        case 'footnoteReference':
        case 'endnoteReference':
          this.doc.leftOut.add('notes')
          break
        case 'commentReference':
          this.doc.leftOut.add('comments')
          break
      }
    }
  }

  private fieldChar(type: string | null) {
    if (type === 'begin') this.fields.push({ instr: '', href: null, inResult: false })
    const f = this.fields[this.fields.length - 1]
    if (!f) return
    if (type === 'separate') {
      f.inResult = true
      f.href = hrefOfField(f.instr)
    }
    if (type === 'end') this.fields.pop()
  }
}
