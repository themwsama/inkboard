// Opens a tab and selects one of its items: the one path for a ⌘⇧F hit and a chat citation.
import type { TLShapeId } from 'tldraw'
import { errorMessage, logError } from '../ipc/errors'
import { tabEditor } from '../mcp/mutate'
import { useUi } from '../state/uiStore'
import { revealShape } from './canvasSearch'

/** Switches to the tab and, when the item exists there, selects it and brings it into view. */
export async function openTarget(tabId: string, shapeId?: string | null): Promise<void> {
  try {
    const editor = await tabEditor(tabId)
    if (shapeId && editor.getShape(shapeId as TLShapeId)) revealShape(editor, shapeId as TLShapeId)
  } catch (e) {
    logError('open a search hit or citation', e)
    useUi.getState().toast(errorMessage(e), 'close')
  }
}
