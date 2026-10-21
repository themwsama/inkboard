import { Extension, type Extensions } from '@tiptap/core'
import { Highlight } from '@tiptap/extension-highlight'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { TextAlign } from '@tiptap/extension-text-align'
import { Color, FontSize, TextStyle } from '@tiptap/extension-text-style'
import { StarterKit } from '@tiptap/starter-kit'
import { tipTapDefaultExtensions } from 'tldraw'

export const INK_COLORS = ['black', 'red', 'blue', 'green', 'orange'] as const
export const HIGHLIGHTS = ['yellow', 'green', 'blue', 'pink'] as const
const MIN_PX = 6
const MAX_PX = 96
const DEFAULT_PX = 13

function currentPx(editor: any) {
  const v = editor.getAttributes('textStyle').fontSize as string | undefined
  return v ? parseInt(v, 10) : DEFAULT_PX
}

function stepFontSize(editor: any, delta: number) {
  const next = Math.min(MAX_PX, Math.max(MIN_PX, currentPx(editor) + delta))
  return editor.chain().focus().setFontSize(`${next}px`).run()
}

/** Docs keys that TipTap does not bind by default (04 §3.4). */
export const DocsKeymap = Extension.create({
  name: 'docsKeymap',
  addKeyboardShortcuts() {
    return {
      'Mod-Shift-x': () => this.editor.commands.toggleStrike(),
      'Mod-Shift-.': () => stepFontSize(this.editor, 1),
      'Mod-Shift-,': () => stepFontSize(this.editor, -1),
      'Mod-\\': () => this.editor.chain().focus().unsetAllMarks().clearNodes().run(),
      Tab: () => {
        if (this.editor.isActive('listItem')) return this.editor.commands.sinkListItem('listItem')
        if (this.editor.isActive('taskItem')) return this.editor.commands.sinkListItem('taskItem')
        return this.editor.commands.insertContent('    ')
      },
      'Shift-Tab': () =>
        this.editor.commands.liftListItem(this.editor.isActive('taskItem') ? 'taskItem' : 'listItem'),
    }
  },
})

// tldraw's defaults minus the pieces Inkboard reconfigures (StarterKit, Highlight).
const tldrawKeep = tipTapDefaultExtensions.filter((e) => e.name !== 'starterKit' && e.name !== 'highlight')

export const inkboardExtensions: Extensions = [
  StarterKit.configure({
    blockquote: false,
    codeBlock: false,
    code: false,
    horizontalRule: false,
    undoRedo: false, // tldraw owns undo
    heading: { levels: [1, 2] },
    link: { openOnClick: false, autolink: true },
    trailingNode: { notAfter: ['paragraph', 'bulletList', 'orderedList', 'listItem', 'taskList'] },
  }),
  ...tldrawKeep,
  TextStyle,
  FontSize,
  Color,
  Highlight.configure({ multicolor: true }),
  TaskList,
  TaskItem.configure({ nested: true }),
  TextAlign.configure({ types: ['heading', 'paragraph'] }),
  DocsKeymap,
]
