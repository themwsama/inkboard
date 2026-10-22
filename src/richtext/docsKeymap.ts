// Docs keys TipTap does not bind the way the spec wants (01 §9, 04 §3.4).
import { Extension, type Editor } from '@tiptap/core'
import { stepFontPx } from './fontSize'

export const LINK_REQUEST_EVENT = 'inkboard:link-request'

function listItemType(editor: Editor): 'taskItem' | 'listItem' | null {
  if (editor.isActive('taskItem')) return 'taskItem'
  if (editor.isActive('listItem')) return 'listItem'
  return null
}

function atListItemStart(editor: Editor): boolean {
  const { $from, empty } = editor.state.selection
  if (!empty || $from.parentOffset !== 0) return false
  const item = $from.node($from.depth - 1)
  return (
    !!item && (item.type.name === 'listItem' || item.type.name === 'taskItem') && $from.index($from.depth - 1) === 0
  )
}

export const DocsKeymap = Extension.create({
  name: 'docsKeymap',
  priority: 1000,
  addKeyboardShortcuts() {
    const editor = this.editor
    return {
      Tab: () => {
        const type = listItemType(editor)
        if (type) return editor.commands.sinkListItem(type) || true
        return editor.commands.insertContent('    ')
      },
      'Shift-Tab': () => {
        const type = listItemType(editor)
        return type ? editor.commands.liftListItem(type) || true : true
      },
      Backspace: () => {
        const type = listItemType(editor)
        return type && atListItemStart(editor) ? editor.commands.liftListItem(type) : false
      },
      Enter: () => {
        const type = listItemType(editor)
        const { $from, empty } = editor.state.selection
        if (!type || !empty || $from.parent.content.size > 0) return false
        return editor.commands.liftListItem(type)
      },
      'Mod-Shift-h': () => editor.chain().focus().toggleHighlight({ color: 'var(--hl-yellow)' }).run(),
      'Mod-Shift-x': () => editor.chain().focus().toggleStrike().run(),
      'Mod-Shift-.': () => stepFontPx(editor, 1),
      'Mod-Shift-,': () => stepFontPx(editor, -1),
      'Mod-Shift->': () => stepFontPx(editor, 1),
      'Mod-Shift-<': () => stepFontPx(editor, -1),
      'Mod-\\': () => editor.chain().focus().unsetAllMarks().clearNodes().run(),
      'Mod-k': () => {
        editor.view.dom.dispatchEvent(new CustomEvent(LINK_REQUEST_EVENT, { bubbles: true }))
        return true
      },
      'Mod-Shift-l': () => editor.chain().focus().setTextAlign('left').run(),
      'Mod-Shift-e': () => editor.chain().focus().setTextAlign('center').run(),
      'Mod-Shift-r': () => editor.chain().focus().setTextAlign('right').run(),
    }
  },
})
