// Word paragraphs → sheet blocks: lists nested by level, typed bullets and checkboxes, font sizes
// relative to the body text, and big bold lines as headings (07 §7).
import type { JSONContent } from '@tiptap/core'
import { pxOfHalfPoints } from './model'
import { mergeText, type Mark } from './runs'

export type ListKind = 'bulletList' | 'orderedList' | 'taskList'

export interface ListInfo {
  kind: ListKind
  level: number
  numId: string
  start: number
  checked: boolean
}

/** A paragraph read from the body, with the list it belongs to, if any. */
export interface ReadParagraph {
  block: JSONContent
  list: ListInfo | null
  /** Left indent in twips, for lists typed with tabs. */
  indent: number
}

export const CHECKED = /^[☑☒✓✔]/
export const UNCHECKED = /^[☐□]/
const TYPED_MARKER = /^\t*(?:([•◦▪‣·∙○●■–*-])|\(?(\d{1,3})[.)]?|([a-z])[.)])\t+/
const TWIPS_PER_LEVEL = 720
/** A line this much bigger than body text, and all bold, reads as a heading. */
const H1_RATIO = 1.6
const H2_RATIO = 1.25
const MAX_HEADING_CHARS = 200

function withFirstText(content: JSONContent[], text: string): JSONContent[] {
  const [first, ...rest] = content
  return text ? [{ ...first, text }, ...rest] : rest
}

/** Content without the spaces that followed a checkbox. */
export function trimStart(content: JSONContent[]): JSONContent[] {
  const first = content[0]
  if (first?.type !== 'text' || !first.text) return content
  return withFirstText(content, first.text.replace(/^[\s\u00a0]+/, ''))
}

/** A paragraph typed as "☐ Buy milk" is a checklist item. */
export function leadingCheckbox(content: JSONContent[]): { checked: boolean; content: JSONContent[] } | null {
  const first = content[0]
  if (first?.type !== 'text' || !first.text) return null
  const checked = CHECKED.test(first.text)
  if (!checked && !UNCHECKED.test(first.text)) return null
  return { checked, content: trimStart(withFirstText(content, first.text.slice(1))) }
}

/** A list typed with a tab, a bullet or number and a tab, as TextEdit and Pages write them. */
export function typedList(p: ReadParagraph): ReadParagraph {
  const content = p.block.content ?? []
  const first = content[0]
  if (p.list || p.block.type !== 'paragraph' || first?.type !== 'text' || !first.text) return p
  const m = TYPED_MARKER.exec(first.text)
  if (!m) return p
  const level = Math.max(0, Math.round(p.indent / TWIPS_PER_LEVEL) - 1)
  const ordered = m[1] === undefined
  const start = m[2] ? Number(m[2]) : 1
  const list: ListInfo = {
    kind: ordered ? 'orderedList' : 'bulletList',
    level,
    numId: 'typed',
    start,
    checked: false,
  }
  const rest = withFirstText(content, first.text.slice(m[0].length))
  const { content: _old, ...block } = p.block
  return { ...p, block: rest.length ? { ...block, content: rest } : block, list }
}

const halfPointsOf = (node: JSONContent): number | undefined =>
  node.marks?.find((m) => m.type === 'textStyle')?.attrs?.halfPoints as number | undefined

function mapMarks(node: JSONContent, fn: (marks: Mark[]) => Mark[]): JSONContent {
  if (!node.marks) return node
  const marks = fn(node.marks)
  const { marks: _old, ...rest } = node
  return marks.length ? { ...rest, marks } : rest
}

/** Turns the half-point sizes into pixel sizes; body-size text gets none, heading text keeps none. */
function settleSizes(node: JSONContent, bodyHalfPoints: number, inHeading: boolean): JSONContent {
  return mapMarks(node, (marks) =>
    marks.flatMap((m) => {
      if (m.type !== 'textStyle') return [m]
      const { halfPoints, ...attrs } = (m.attrs ?? {}) as Record<string, unknown>
      const hp = Number(halfPoints)
      if (!inHeading && hp > 0 && hp !== bodyHalfPoints) attrs.fontSize = `${pxOfHalfPoints(hp, bodyHalfPoints)}px`
      return Object.keys(attrs).length ? [{ ...m, attrs }] : []
    }),
  )
}

/** A short, all-bold line set well above body size becomes a heading. */
function promotedLevel(p: ReadParagraph, bodyHalfPoints: number): 1 | 2 | null {
  const texts = (p.block.content ?? []).filter((n) => n.type === 'text' && n.text?.trim())
  if (p.list || p.block.type !== 'paragraph' || texts.length === 0) return null
  if (texts.reduce((n, t) => n + (t.text?.length ?? 0), 0) > MAX_HEADING_CHARS) return null
  if (!texts.every((t) => t.marks?.some((m) => m.type === 'bold'))) return null
  const smallest = Math.min(...texts.map((t) => halfPointsOf(t) ?? bodyHalfPoints))
  if (smallest >= bodyHalfPoints * H1_RATIO) return 1
  return smallest >= bodyHalfPoints * H2_RATIO ? 2 : null
}

/** Sizes relative to the body, and promoted headings, once the body size is known. */
export function settle(p: ReadParagraph, bodyHalfPoints: number, promote: boolean): ReadParagraph {
  const level = promote ? promotedLevel(p, bodyHalfPoints) : null
  const inHeading = level !== null || p.block.type === 'heading'
  const content = (p.block.content ?? []).map((n) => {
    const settled = settleSizes(n, bodyHalfPoints, inHeading)
    return level ? mapMarks(settled, (marks) => marks.filter((m) => m.type !== 'bold')) : settled
  })
  const block: JSONContent = level
    ? { ...p.block, type: 'heading', attrs: { ...p.block.attrs, level } }
    : { ...p.block }
  if (content.length) block.content = mergeText(content)
  return { ...p, block }
}

interface OpenList {
  node: JSONContent
  kind: ListKind
  numId: string
}

function itemOf(block: JSONContent, list: ListInfo): JSONContent {
  // A list item starts with a plain paragraph.
  const { level: _level, textAlign: _align, ...attrs } = (block.attrs ?? {}) as Record<string, unknown>
  const { attrs: _attrs, ...rest } = block
  const paragraph: JSONContent = Object.keys(attrs).length
    ? { ...rest, type: 'paragraph', attrs }
    : { ...rest, type: 'paragraph' }
  return list.kind === 'taskList'
    ? { type: 'taskItem', attrs: { checked: list.checked }, content: [paragraph] }
    : { type: 'listItem', content: [paragraph] }
}

function newList(list: ListInfo): JSONContent {
  return list.kind === 'orderedList' && list.start !== 1
    ? { type: list.kind, attrs: { start: list.start }, content: [] }
    : { type: list.kind, content: [] }
}

/** Groups list paragraphs into nested lists by level; a change of kind starts a new list. */
export function buildLists(paragraphs: ReadParagraph[]): JSONContent[] {
  const out: JSONContent[] = []
  let stack: OpenList[] = []
  for (const { block, list } of paragraphs) {
    if (!list) {
      stack = []
      out.push(block)
      continue
    }
    const level = Math.min(list.level, stack.length)
    stack = stack.slice(0, level + 1)
    const top = stack[level]
    const restart = top && level === 0 && top.kind === 'orderedList' && top.numId !== list.numId
    if (top && (top.kind !== list.kind || restart)) stack = stack.slice(0, level)
    if (stack.length === level) {
      // The lists are built here and not shared yet, so they are filled in place.
      const node = newList(list)
      if (level === 0) out.push(node)
      else {
        const items = stack[level - 1].node.content!
        items[items.length - 1].content!.push(node)
      }
      stack.push({ node, kind: list.kind, numId: list.numId })
    }
    stack[level].node.content!.push(itemOf(block, list))
  }
  return out
}
