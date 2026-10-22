// What a paste from outside Inkboard does (04 §7). Files and images need the fileImport feature,
// which arrives in Phase 3, so in Phase 1 they are ignored. A pasted URL becomes text: no link
// previews are fetched, so nothing leaves the Mac.
import type { Editor } from 'tldraw'

export function registerPasteHandlers(editor: Editor) {
  editor.registerExternalContentHandler('files', async () => {})
  editor.registerExternalContentHandler('file-replace', async () => undefined)
  editor.registerExternalContentHandler('url', async ({ url, point, sources }) => {
    await editor.putExternalContent({ type: 'text', text: url, point, sources })
  })
}
