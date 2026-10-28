// Markdown to sheets, including overflow chains.
import type { JSONContent } from '@tiptap/core'
import { createShapeId, type Editor, type TLShapeId } from 'tldraw'
import { LINE_PITCH, PAGE_W, WRITING_H } from '../app/constants'
import { chainGap, chainOf, sheetHeight } from '../shapes/sheet/geometry'
import type { SheetShape } from '../shapes/sheet/types'
import { freePoint, string } from './draw'

const FONTS = new Set(['sans', 'serif', 'hand'])

/** A Markdown subset matching sheet input rules, with real TipTap marks and list nodes. */
function inline(source: string): JSONContent[] {
  const parts: JSONContent[] = []
  const pattern = /(\*\*([^*]+)\*\*|\*([^*]+)\*|==([^=]+)==|\[([^\]]+)\]\((https?:\/\/[^)]+)\))/g
  let at = 0
  for (const match of source.matchAll(pattern)) {
    if (match.index > at) parts.push({ type: 'text', text: source.slice(at, match.index) })
    const text = match[2] ?? match[3] ?? match[4] ?? match[5]
    const mark = match[2]
      ? { type: 'bold' }
      : match[3]
        ? { type: 'italic' }
        : match[4]
          ? { type: 'highlight', attrs: { color: 'var(--hl-yellow)' } }
          : { type: 'link', attrs: { href: match[6] } }
    parts.push({ type: 'text', text, marks: [mark] })
    at = match.index + match[0].length
  }
  if (at < source.length) parts.push({ type: 'text', text: source.slice(at) })
  return parts.length ? parts : [{ type: 'text', text: '' }]
}

export function markdownDoc(markdown: string): JSONContent {
  const blocks: JSONContent[] = []
  const listItem = (type: 'taskList' | 'bulletList' | 'orderedList', item: JSONContent, start?: number) => {
    const previous = blocks.at(-1)
    if (previous?.type === type) previous.content!.push(item)
    else blocks.push({ type, ...(start === undefined ? {} : { attrs: { start } }), content: [item] })
  }
  for (const line of markdown.replace(/\r\n/g, '\n').split('\n')) {
    if (/^# /.test(line)) blocks.push({ type: 'heading', attrs: { level: 1 }, content: inline(line.slice(2)) })
    else if (/^## /.test(line)) blocks.push({ type: 'heading', attrs: { level: 2 }, content: inline(line.slice(3)) })
    else if (/^- \[[ xX]\] /.test(line))
      listItem('taskList', {
        type: 'taskItem',
        attrs: { checked: /^- \[[xX]\]/.test(line) },
        content: [{ type: 'paragraph', content: inline(line.slice(6)) }],
      })
    else if (/^- /.test(line))
      listItem('bulletList', {
        type: 'listItem',
        content: [{ type: 'paragraph', content: inline(line.slice(2)) }],
      })
    else if (/^\d+\. /.test(line)) {
      const number = Number(line.match(/^(\d+)\./)?.[1] ?? 1)
      listItem(
        'orderedList',
        { type: 'listItem', content: [{ type: 'paragraph', content: inline(line.replace(/^\d+\. /, '')) }] },
        number,
      )
    } else blocks.push({ type: 'paragraph', content: line ? inline(line) : undefined })
  }
  return { type: 'doc', content: blocks }
}

function splitBlocks(doc: JSONContent): JSONContent[][] {
  const pages: JSONContent[][] = [[]]
  let lines = 0
  const maxLines = Math.floor(WRITING_H / LINE_PITCH) - 3
  const textLength = (node: JSONContent): number =>
    (node.text?.length ?? 0) + (node.content ?? []).reduce((sum, child) => sum + textLength(child), 0)
  const units = (doc.content ?? []).flatMap((block) => {
    if (!['bulletList', 'orderedList', 'taskList'].includes(block.type ?? '') || !block.content) return [block]
    return block.content.map((item, index) => ({
      ...block,
      attrs: block.type === 'orderedList' ? { start: Number(block.attrs?.start ?? 1) + index } : block.attrs,
      content: [item],
    }))
  })
  for (const block of units) {
    const count = Math.max(1, Math.ceil(textLength(block) / 75)) + (block.type === 'heading' ? 1 : 0)
    if (lines + count > maxLines && pages.at(-1)!.length) {
      pages.push([])
      lines = 0
    }
    const page = pages.at(-1)!
    const previous = page.at(-1)
    if (
      previous &&
      previous.type === block.type &&
      ['bulletList', 'orderedList', 'taskList'].includes(block.type ?? '')
    )
      previous.content!.push(...(block.content ?? []))
    else page.push(block)
    lines += count
  }
  return pages
}

export function addSheets(editor: Editor, markdown: string, near?: string, font = 'sans'): TLShapeId[] {
  if (!FONTS.has(font)) throw new Error('Unknown sheet font')
  const docs = splitBlocks(markdownDoc(markdown))
  const at = freePoint(editor, near, PAGE_W, sheetHeight(PAGE_W))
  const chain = `c_${crypto.randomUUID().slice(0, 8)}`
  return docs.map((blocks, index) => {
    const id = createShapeId()
    editor.createShape({
      id,
      type: 'sheet',
      x: at.x,
      y: at.y + index * (sheetHeight(PAGE_W) + chainGap(PAGE_W)),
      props: { w: PAGE_W, doc: { type: 'doc', content: blocks }, chainId: chain, index, font: font as 'sans' },
    })
    return id
  })
}

export function appendSheet(editor: Editor, args: Record<string, unknown>): Record<string, unknown> {
  const id = string(args, 'sheet') as TLShapeId
  const sheet = editor.getShape(id)
  if (!sheet || sheet.type !== 'sheet') throw new Error('Sheet was not found')
  const current = sheet as SheetShape
  const chain = chainOf(editor, current.props.chainId)
  const first = chain[0]
  const content = [
    ...chain.flatMap((part) => part.props.doc.content ?? []),
    ...(markdownDoc(string(args, 'markdown')).content ?? []),
  ]
  const pages = splitBlocks({ type: 'doc', content })
  const ids: TLShapeId[] = []
  for (let index = 0; index < pages.length; index++) {
    const existing = chain[index]
    const next = existing?.id ?? createShapeId()
    const doc = { type: 'doc', content: pages[index] }
    if (existing) editor.updateShape({ id: next, type: 'sheet', props: { doc } })
    else
      editor.createShape({
        id: next,
        type: 'sheet',
        x: first.x,
        y: first.y + index * (sheetHeight(first.props.w) + chainGap(first.props.w)),
        props: { ...first.props, doc, index },
      })
    ids.push(next)
  }
  if (chain.length > pages.length) editor.deleteShapes(chain.slice(pages.length).map((part) => part.id))
  return { ids }
}
