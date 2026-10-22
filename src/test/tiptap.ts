// A sheet's TipTap editor in jsdom, with helpers that type and press keys the way a user does.
import { Editor, type JSONContent } from '@tiptap/core'
import { ENABLED_INPUT_RULES } from '../richtext/docsInputRules'
import { inkboardExtensions } from '../richtext/extensions'

export function sheetEditor(content: JSONContent | string = ''): Editor {
  return new Editor({
    extensions: inkboardExtensions,
    content,
    enableInputRules: ENABLED_INPUT_RULES,
    enableCoreExtensions: { textDirection: false },
  })
}

/** Types through handleTextInput, so input rules fire as they do for real keys. */
export function type(editor: Editor, text: string) {
  const { view } = editor
  for (const ch of text) {
    const { from, to } = view.state.selection
    const insert = () => view.state.tr.insertText(ch, from, to)
    if (!view.someProp('handleTextInput', (f) => f(view, from, to, ch, insert))) view.dispatch(insert())
  }
}

export function press(editor: Editor, key: string, mods: KeyboardEventInit = {}) {
  const { view } = editor
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...mods })
  if (!view.someProp('handleKeyDown', (f) => f(view, event))) view.dom.dispatchEvent(event)
}

/** ProseMirror's Mod: Cmd on macOS, Ctrl elsewhere (jsdom does not report a Mac). */
export const MOD: KeyboardEventInit = /Mac/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true }

/** HTML without the dir attributes TipTap adds, for readable assertions. */
export const html = (editor: Editor) => editor.getHTML().replace(/ dir="auto"/g, '')
