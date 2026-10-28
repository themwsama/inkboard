// The UI side of MCP canvas tools. One call runs in one tldraw history batch and flushes its tab.
import { createShapeId, toRichText, type Editor, type TLShapeId, type TLShapePartial } from 'tldraw'
import {
  DEFAULT_GEO_H,
  DEFAULT_GEO_W,
  MCP_COMMIT_MARGIN_MS,
  MCP_EDITOR_READY_MS,
  MCP_PREVIEW_MARGIN_MS,
} from '../app/constants'
import { activeEditor, subscribeActiveEditor } from '../canvas/activeEditor'
import { tokenMs } from '../canvas/palette'
import { policyFor } from '../canvas/resizePolicy'
import { openBoard } from '../canvas/storeCache'
import type { CoreEvents } from '../ipc/types'
import { useWorkspace } from '../state/workspaceStore'
import {
  addGeo,
  arrow,
  drawDiagram,
  fill,
  freePoint,
  ink,
  optional,
  placeImage,
  positive,
  prepareDiagram,
  prepareImage,
  renderDiagramPreview,
  string,
} from './draw'
import { addSheets, appendSheet } from './sheets'

export type CanvasCall = CoreEvents['mcp-call']

/** Move to the target tab so its live editor owns the history step after the call. */
async function tabEditor(tabId: string): Promise<Editor> {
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

function updateShape(editor: Editor, args: Record<string, unknown>): Record<string, unknown> {
  const id = string(args, 'id') as TLShapeId
  const shape = editor.getShape(id)
  if (!shape) throw new Error('Shape was not found')
  const props: Record<string, unknown> = {}
  if ('label' in args) {
    if (typeof args.label !== 'string') throw new Error('label must be text')
    const label = args.label
    if (shape.type === 'sheet') props.caption = label
    else if (shape.type === 'filecard' || shape.type === 'document') props.name = label
    else props.richText = toRichText(label)
  }
  if ('color' in args) {
    if (!['geo', 'text', 'arrow', 'draw'].includes(shape.type)) throw new Error('This item has no ink color')
    props.color = ink(args)
  }
  if ('fill' in args) {
    if (shape.type !== 'geo') throw new Error('Only geometry has a fill')
    props.fill = fill(args)
  }
  const desiredW = positive(args, 'w')
  const desiredH = positive(args, 'h')
  if ((desiredW || desiredH) && !policyFor(shape.type)) throw new Error('This shape cannot be resized')
  const x = typeof args.x === 'number' && Number.isFinite(args.x) ? args.x : shape.x
  const y = typeof args.y === 'number' && Number.isFinite(args.y) ? args.y : shape.y
  editor.updateShape({ id, type: shape.type, x, y, props } as TLShapePartial)
  const bounds = editor.getShapePageBounds(id)
  if ((desiredW || desiredH) && bounds) {
    editor.resizeShape(id, { x: desiredW ? desiredW / bounds.w : 1, y: desiredH ? desiredH / bounds.h : 1 })
  }
  const actual = editor.getShapePageBounds(id)
  return { id, w: actual?.w ?? 0, h: actual?.h ?? 0 }
}

function execute(editor: Editor, call: CanvasCall): Record<string, unknown> {
  const args = call.args
  const near = optional(args, 'near')
  switch (call.tool) {
    case 'add_sheet':
      return { ids: addSheets(editor, string(args, 'markdown'), near, optional(args, 'font')) }
    case 'append_to_sheet':
      return appendSheet(editor, args)
    case 'add_text': {
      const id = createShapeId()
      const at = freePoint(editor, near)
      editor.createShape({
        id,
        type: 'text',
        x: at.x,
        y: at.y,
        props: { w: DEFAULT_GEO_W, richText: toRichText(string(args, 'text')), color: ink(args) as 'black' },
      })
      return { id }
    }
    case 'add_shape': {
      const at = freePoint(editor, near)
      return {
        id: addGeo(
          editor,
          {
            id: '',
            label: optional(args, 'label') ?? '',
            shape: string(args, 'kind'),
            color: ink(args),
            fill: fill(args),
          },
          at,
          positive(args, 'w') ?? DEFAULT_GEO_W,
          positive(args, 'h') ?? DEFAULT_GEO_H,
        ),
      }
    }
    case 'add_arrow':
      return {
        id: arrow(
          editor,
          string(args, 'from') as TLShapeId,
          string(args, 'to') as TLShapeId,
          optional(args, 'label'),
          ink(args),
        ),
      }
    case 'update_shape':
      return updateShape(editor, args)
    case 'delete_shape': {
      const ids = args.ids
      if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) throw new Error('ids must be shape ids')
      const found = ids.filter((id): id is TLShapeId => editor.getShape(id as TLShapeId) !== undefined)
      editor.deleteShapes(found)
      return { deleted: found.length }
    }
    default:
      throw new Error('Unknown canvas tool')
  }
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
  const mark = editor.markHistoryStoppingPoint(`mcp ${call.tool}`)
  let result!: Record<string, unknown>
  let previewIds: TLShapeId[] | undefined
  try {
    editor.run(() => {
      if (diagram) {
        const drawn = drawDiagram(editor, call.args, diagram)
        result = drawn.result
        previewIds = drawn.previewIds
      } else if (image) result = placeImage(editor, call.args, image)
      else result = execute(editor, call)
    })
  } catch (error) {
    editor.bailToMark(mark)
    throw error
  }
  editor.markHistoryStoppingPoint(`mcp ${call.tool} end`)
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
      result.previewError = 'The diagram was saved, but its PNG preview could not be made'
    }
  }
  const created = Object.values(result.ids ?? {})
    .concat(result.id ?? [])
    .filter((id): id is TLShapeId => typeof id === 'string' && id.startsWith('shape:'))
  if (created.length) {
    editor.setHintingShapes(created)
    setTimeout(() => {
      if (activeEditor() === editor) editor.setHintingShapes([])
    }, tokenMs('hold-mcp-highlight'))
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
