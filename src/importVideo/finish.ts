// The end of an import (06 §3.3–3.4): the toast, and with notes, their tab opens and its first sheet
// gets the caption.
import { tabEditor } from '../mcp/mutate'
import type { VideoProgressEvent } from '../ipc/types'
import { logError } from '../ipc/errors'
import { sheetsInOrder } from '../shapes/sheet/geometry'
import { useUi } from '../state/uiStore'
import { useWorkspace } from '../state/workspaceStore'

export const NOTES_CAPTION = 'Imported from YouTube · context saved for chat'

export async function finishImport(event: VideoProgressEvent): Promise<void> {
  useUi.getState().toast(event.detail)
  const tabId = event.notesTabId
  if (!tabId || useWorkspace.getState().manifest?.id !== event.workspaceId) return
  try {
    const editor = await tabEditor(tabId)
    const first = sheetsInOrder(editor).find((sheet) => sheet.props.index === 0)
    if (first && first.props.caption !== NOTES_CAPTION) {
      // Not an undo step: ⌘Z on the new tab undoes the agent's notes, not this label.
      editor.run(() => editor.updateShape({ id: first.id, type: 'sheet', props: { caption: NOTES_CAPTION } }), {
        history: 'ignore',
      })
    }
  } catch (e) {
    logError('open the video notes', e)
  }
}
