// Canvas tool handlers that only need an editor (05 §5.1). `mutate.ts` finds the tab's live editor,
// runs one handler inside `oneStep`, then saves; tests run them against a headless editor.
import { createShapeId, toRichText, type Editor, type TLShapeId, type TLShapePartial } from 'tldraw'
import { DEFAULT_GEO_H, DEFAULT_GEO_W } from '../app/constants'
import { policyFor } from '../canvas/resizePolicy'
import { addGeo, arrow, fill, freePoint, ink, optional, positive, string } from './draw'
import { addDrawing } from './pen'
import { addSheets, appendSheet } from './sheets'

/** Runs `apply` as one history step: one ⌘Z reverts it, and a throw leaves the canvas untouched. */
export function oneStep<T>(editor: Editor, tool: string, apply: () => T): T {
  const mark = editor.markHistoryStoppingPoint(`mcp ${tool}`)
  let result!: T
  try {
    editor.run(() => {
      result = apply()
    })
  } catch (error) {
    editor.bailToMark(mark)
    throw error
  }
  editor.markHistoryStoppingPoint(`mcp ${tool} end`)
  return result
}

export function updateShape(editor: Editor, args: Record<string, unknown>): Record<string, unknown> {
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
  const policy = policyFor(shape.type)
  if ((desiredW || desiredH) && !policy) throw new Error('This shape cannot be resized')
  const x = typeof args.x === 'number' && Number.isFinite(args.x) ? args.x : shape.x
  const y = typeof args.y === 'number' && Number.isFinite(args.y) ? args.y : shape.y
  editor.updateShape({ id, type: shape.type, x, y, props } as TLShapePartial)
  const bounds = editor.getShapePageBounds(id)
  if ((desiredW || desiredH) && bounds) {
    let scale = { x: desiredW ? desiredW / bounds.w : 1, y: desiredH ? desiredH / bounds.h : 1 }
    // A locked item (a sheet keeps Letter ratio) takes one factor: from w when given, else from h.
    if (policy?.aspect === 'locked') {
      const k = desiredW ? scale.x : scale.y
      scale = { x: k, y: k }
    }
    editor.resizeShape(id, scale)
  }
  const actual = editor.getShapePageBounds(id)
  return { id, w: actual?.w ?? 0, h: actual?.h ?? 0 }
}

export function execute(editor: Editor, tool: string, args: Record<string, unknown>): Record<string, unknown> {
  const near = optional(args, 'near')
  switch (tool) {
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
    case 'add_drawing':
      return { ids: addDrawing(editor, args) }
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
