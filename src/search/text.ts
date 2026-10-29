// Text of canvas items for search, folded so "Héat" finds "heat" (as the index's unicode61 tokenizer).
import { MARK_END, MARK_START } from '../ipc/types'

interface Node {
  text?: string
  content?: Node[]
  type?: string
}

const BLOCKS = new Set(['paragraph', 'heading', 'listItem', 'taskItem', 'blockquote', 'codeBlock'])

/** Plain text of TipTap JSON, blocks separated by a space. */
export function richTextPlain(doc: unknown): string {
  const parts: string[] = []
  const walk = (node: Node | undefined) => {
    if (!node || typeof node !== 'object') return
    if (typeof node.text === 'string') parts.push(node.text)
    node.content?.forEach(walk)
    if (node.type && BLOCKS.has(node.type)) parts.push(' ')
  }
  walk(doc as Node)
  return parts.join('').replace(/\s+/g, ' ').trim()
}

/** The searchable text of a shape record: a sheet's document, a label, or a file's name. */
export function shapeText(shape: { type: string; props: Record<string, unknown> }): string {
  if (shape.type === 'sheet') return richTextPlain(shape.props.doc)
  if (shape.type === 'filecard' || shape.type === 'document')
    return typeof shape.props.name === 'string' ? shape.props.name : ''
  return richTextPlain(shape.props.richText)
}

/** Lower case without accents. Keeps the length of plain Latin text, so offsets line up. */
export const fold = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

export const words = (query: string) =>
  fold(query)
    .split(/[^\p{L}\p{N}'-]+/u)
    .filter(Boolean)

/** True when every word of the query occurs in the text. */
export function matches(text: string, query: string): boolean {
  const terms = words(query)
  const folded = fold(text)
  return terms.length > 0 && terms.every((w) => folded.includes(w))
}

/** Up to `radius` characters each side of the first match, matched words between the marks. */
export function snippet(text: string, query: string, radius = 50): string {
  const folded = fold(text)
  const terms = words(query)
  const first = Math.min(...terms.map((w) => folded.indexOf(w)).filter((i) => i >= 0))
  if (!Number.isFinite(first)) return text.slice(0, radius * 2)
  const start = Math.max(0, first - radius)
  const end = Math.min(text.length, first + radius)
  let out = ''
  for (let i = start; i < end;) {
    const term = terms.find((w) => folded.startsWith(w, i))
    if (term) {
      out += MARK_START + text.slice(i, i + term.length) + MARK_END
      i += term.length
    } else out += text[i++]
  }
  return (start > 0 ? '…' : '') + out + (end < text.length ? '…' : '')
}

/** A snippet as parts: plain text and marked matches. */
export function snippetParts(snippet: string): { text: string; mark: boolean }[] {
  const parts: { text: string; mark: boolean }[] = []
  for (const piece of snippet.split(MARK_START)) {
    const [marked, rest] = piece.includes(MARK_END) ? piece.split(MARK_END, 2) : [null, piece]
    if (marked) parts.push({ text: marked, mark: true })
    if (rest) parts.push({ text: rest, mark: false })
  }
  return parts
}
