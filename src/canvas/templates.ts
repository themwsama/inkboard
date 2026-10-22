// Content for a tab whose file the core created empty (`tldraw: null` plus a template, 03 §4).
import type { JSONContent } from '@tiptap/core'
import { createShapeId, type Editor, type TLShapeId } from 'tldraw'
import { PAGE_W } from '../app/constants'
import type { BoardTemplate, Keymap, ToolKey } from '../ipc/types'
import { EMPTY_DOC } from '../shapes/sheet/types'
import { TOOL_LABELS } from './keymap'
import { INK_LABELS, INKS } from './palette'

const TOOL_ORDER: ToolKey[] = ['select', 'pen', 'eraser', 'text', 'shape', 'arrow', 'sheet']

const text = (t: string): JSONContent => ({ type: 'text', text: t })
const bold = (t: string): JSONContent => ({ type: 'text', text: t, marks: [{ type: 'bold' }] })
const para = (...content: JSONContent[]): JSONContent => ({ type: 'paragraph', content })
const blank = (): JSONContent => ({ type: 'paragraph' })
const heading = (level: 1 | 2, t: string): JSONContent => ({ type: 'heading', attrs: { level }, content: [text(t)] })
const bullets = (items: JSONContent[][]): JSONContent => ({
  type: 'bulletList',
  content: items.map((c) => ({ type: 'listItem', content: [para(...c)] })),
})
const tasks = (items: string[]): JSONContent => ({
  type: 'taskList',
  content: items.map((t) => ({ type: 'taskItem', attrs: { checked: false }, content: [para(text(t))] })),
})

/** The "Getting started" sheet: the keys and a few shortcuts to try (01 §15). */
export function welcomeDoc(keymap: Keymap): JSONContent {
  const toolKeys = TOOL_ORDER.map((tool) => [bold(keymap[tool].toUpperCase()), text(`  ${TOOL_LABELS[tool]}`)])
  const inks = INKS.map((ink, i) => `${i + 1} ${INK_LABELS[ink]}`).join(' · ')
  return {
    type: 'doc',
    content: [
      heading(1, 'Welcome to Inkboard'),
      para(text('Click anywhere on these lines and start typing. Text flows onto a new sheet when this one is full.')),
      blank(),
      heading(2, 'Tools'),
      bullets(toolKeys),
      para(bold('1–5'), text(`  Ink colors: ${inks}`)),
      blank(),
      heading(2, 'Typing on a sheet'),
      bullets([
        [bold('# '), text('a heading, '), bold('## '), text('a smaller one')],
        [bold('- '), text('a bullet list, '), bold('1. '), text('a numbered list, '), bold('[] '), text('a checklist')],
        [bold('⌘B  ⌘I  ⌘U'), text('  bold, italic, underline')],
        [bold('⌘⇧H'), text('  highlight, '), bold('⌘K'), text('  add a link')],
      ]),
      blank(),
      heading(2, 'Moving around'),
      bullets([
        [text('Two-finger scroll pans, pinch zooms. Hold '), bold('Space'), text(' and drag to pan.')],
        [bold('⌘=  ⌘-  ⌘0'), text('  zoom in, zoom out, back to 100%')],
        [bold('⌘T'), text('  new tab, '), bold('⌘1–9'), text('  jump to a tab, '), bold('⌃Tab'), text('  next tab')],
        [bold('⌘⇧N'), text('  new inkboard, '), bold('⌘,'), text('  settings')],
      ]),
      blank(),
      heading(2, 'Try it'),
      tasks(['Tick this box', 'Press L, then click the board to add another sheet', 'Draw a circle with P']),
    ],
  }
}

/** Fills a new tab and returns the first sheet. The fill is not an undo step. */
export function fillTemplate(editor: Editor, template: BoardTemplate | undefined, keymap: Keymap): TLShapeId {
  const id = createShapeId()
  const doc = template === 'welcome' ? welcomeDoc(keymap) : EMPTY_DOC
  editor.run(
    () => {
      editor.createShape({
        id,
        type: 'sheet',
        x: 0,
        y: 0,
        props: { w: PAGE_W, doc, chainId: `c_${id.slice(6, 14)}`, index: 0, font: 'sans' },
      })
    },
    { history: 'ignore' },
  )
  return id
}
