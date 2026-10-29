// The UI side of MCP canvas tools. One call runs in one tldraw history batch and flushes its tab.
import { type Editor, type TLShapeId } from 'tldraw'
import { MCP_COMMIT_MARGIN_MS, MCP_EDITOR_READY_MS, MCP_PREVIEW_MARGIN_MS } from '../app/constants'
import { activeEditor, subscribeActiveEditor } from '../canvas/activeEditor'
import { tokenMs } from '../canvas/palette'
import { openBoard } from '../canvas/storeCache'
import type { CoreEvents } from '../ipc/types'
import { useWorkspace } from '../state/workspaceStore'
import { drawDiagram, placeImage, prepareDiagram, prepareImage, renderDiagramPreview } from './draw'
import { execute, oneStep } from './handlers'

export type CanvasCall = CoreEvents['mcp-call']

/** Move to the target tab so its live editor owns the history step after the call. */
export async function tabEditor(tabId: string): Promise<Editor> {
  if (!useWorkspace.getState().manifest?.tabs.some((tab) => tab.id === tabId)) {
    await useWorkspace.getState().reloadManifest()
  }
  if (!useWorkspace.getState().manifest?.tabs.some((tab) => tab.id === tabId)) {
    throw new Error('That tab is not in the current inkboard')
  }
  useWorkspace.getState().switchTab(tabId)
  const current = () =>
    useWorkspace.getState().activeTabId === tabId &&
    document.querySelector('.ib-canvas[data-tab-id]')?.getAttribute('data-tab-id') === tabId
      ? activeEditor()
      : null
  const ready = current()
  if (ready) return Promise.resolve(ready)
  return new Promise((resolve, reject) => {
    let offEditor = () => {}
    let offWorkspace = () => {}
    let settled = false
    const finish = (editor?: Editor, error?: Error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      offEditor()
      offWorkspace()
      if (editor) resolve(editor)
      else reject(error ?? new Error('The target tab is not available'))
    }
    const check = () => {
      if (useWorkspace.getState().activeTabId !== tabId) finish(undefined, new Error('The target tab changed'))
      else {
        const mounted = current()
        if (mounted) finish(mounted)
      }
    }
    const timer = setTimeout(() => finish(), MCP_EDITOR_READY_MS)
    offEditor = subscribeActiveEditor(check)
    offWorkspace = useWorkspace.subscribe(check)
    check()
  })
}

async function applyOne(call: CanvasCall): Promise<Record<string, unknown>> {
  if (useWorkspace.getState().manifest?.id !== call.workspaceId) throw new Error('The open inkboard changed')
  if (Date.now() + MCP_COMMIT_MARGIN_MS >= call.expiresAt) throw new Error('The canvas call timed out before editing')
  const diagram = call.tool === 'add_diagram' ? await prepareDiagram(call.args) : null
  const image = call.tool === 'place_image' ? await prepareImage(call.workspaceId, call.args) : null
  if (Date.now() + MCP_COMMIT_MARGIN_MS >= call.expiresAt) throw new Error('The canvas call timed out before editing')
  const editor = await tabEditor(call.tabId)
  if (
    useWorkspace.getState().manifest?.id !== call.workspaceId ||
    useWorkspace.getState().activeTabId !== call.tabId ||
    activeEditor() !== editor
  )
    throw new Error('The target inkboard or tab changed')
  const board = await openBoard(call.workspaceId, call.tabId)
  if (useWorkspace.getState().activeTabId !== call.tabId || activeEditor() !== editor)
    throw new Error('The target tab changed')
  if (Date.now() + MCP_COMMIT_MARGIN_MS >= call.expiresAt) throw new Error('The canvas call timed out before editing')
  let previewIds: TLShapeId[] | undefined
  const result = oneStep(editor, call.tool, () => {
    if (diagram) {
      const drawn = drawDiagram(editor, call.args, diagram)
      previewIds = drawn.previewIds
      return drawn.result
    }
    if (image) return placeImage(editor, call.args, image)
    const done = execute(editor, call.tool, call.args)
    // A pen drawing gets a preview too, so the agent can see it and fix it.
    if (call.tool === 'add_drawing') previewIds = done.ids as TLShapeId[]
    return done
  })
  board.persister.save()
  await board.persister.flush()
  if (board.persister.isDirty) throw new Error('Could not save the canvas change')
  if (previewIds) {
    try {
      if (activeEditor() !== editor) throw new Error('The canvas tab changed')
      const remaining = call.expiresAt - Date.now() - MCP_PREVIEW_MARGIN_MS
      if (remaining <= 0) throw new Error('Preview deadline passed')
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        result.previewData = await Promise.race([
          renderDiagramPreview(editor, previewIds),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('Preview deadline passed')), remaining)
          }),
        ])
      } finally {
        clearTimeout(timer)
      }
    } catch {
      const item = call.tool === 'add_drawing' ? 'drawing' : 'diagram'
      result.previewError = `The ${item} was saved, but its PNG preview could not be made`
    }
  }
  const created = Object.values(result.ids ?? {})
    .concat(result.id ?? [])
    .filter((id): id is TLShapeId => typeof id === 'string' && id.startsWith('shape:'))
  if (created.length) {
    editor.setHintingShapes(created)
    setTimeout(
      () => {
        if (activeEditor() === editor) editor.setHintingShapes([])
      },
      tokenMs('hold-mcp-highlight', 'hold'),
    )
  }
  return result
}

let previous: Promise<unknown> = Promise.resolve()
/** Serial calls keep their history marks and saves separate even when agents overlap. */
export function applyCanvasCall(call: CanvasCall): Promise<Record<string, unknown>> {
  const next = previous.then(() => applyOne(call))
  previous = next.catch(() => {})
  return next
}
