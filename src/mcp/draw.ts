// Shapes, arrows, images and ELK diagrams created by MCP calls.
import {
  AssetRecordType,
  b64Vecs,
  createBindingId,
  createShapeId,
  toRichText,
  type Editor,
  type TLShapeId,
  type VecLike,
} from 'tldraw'
import {
  DEFAULT_GEO_H,
  DEFAULT_GEO_W,
  DIAGRAM_LAYER_GAP,
  DIAGRAM_NODE_GAP,
  DROPPED_IMAGE_W,
  MIN_TEXT_W,
} from '../app/constants'
import { core } from '../ipc/commands'
import { layoutDiagram, type DiagramEdge, type DiagramInput, type DiagramNode } from './diagramLayout'

const INKS = new Set(['black', 'red', 'blue', 'green', 'orange'])
const FILLS = new Set(['none', 'semi', 'solid'])
const PEN_SIZES = new Set(['s', 'm', 'l', 'xl'])

export function string(args: Record<string, unknown>, key: string): string {
  const value = args[key]
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${key} is required`)
  return value
}
export const optional = (args: Record<string, unknown>, key: string) =>
  typeof args[key] === 'string' ? (args[key] as string) : undefined
export function positive(args: Record<string, unknown>, key: string): number | undefined {
  const value = args[key]
  if (value === undefined) return undefined
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw new Error(`${key} must be positive`)
  return value
}
export function ink(args: Record<string, unknown>): string {
  const value = optional(args, 'color') ?? 'black'
  if (!INKS.has(value)) throw new Error('Unknown ink color')
  return value
}
export function fill(args: Record<string, unknown>): string {
  const value = optional(args, 'fill') ?? 'none'
  if (!FILLS.has(value)) throw new Error('Unknown fill')
  return value
}

export function freePoint(editor: Editor, near?: string, width = DEFAULT_GEO_W, height = DEFAULT_GEO_H): VecLike {
  const selected = editor.getSelectedShapeIds()[0]
  const target =
    near === 'selection' || !near ? selected : near === 'viewport' || near === 'empty' ? undefined : (near as TLShapeId)
  const bounds = target ? editor.getShapePageBounds(target) : undefined
  if (target && !bounds) throw new Error('near shape was not found')
  const viewport = editor.getViewportPageBounds()
  let x = bounds ? bounds.maxX + DIAGRAM_LAYER_GAP : near === 'viewport' ? viewport.center.x : viewport.x
  const y = bounds ? bounds.y : near === 'viewport' ? viewport.center.y : viewport.y
  if (near === 'empty') {
    const last = editor
      .getCurrentPageShapesSorted()
      .map((s) => editor.getShapePageBounds(s.id))
      .filter(Boolean)
      .reduce((max, b) => Math.max(max, b!.maxX), x)
    x = last + DIAGRAM_LAYER_GAP
  }
  const occupied = editor
    .getCurrentPageShapesSorted()
    .map((s) => editor.getShapePageBounds(s.id))
    .filter(Boolean)
  while (occupied.some((b) => x < b!.maxX && x + width > b!.x && y < b!.maxY && y + height > b!.y))
    x += DIAGRAM_NODE_GAP
  return { x, y }
}

export function addGeo(
  editor: Editor,
  node: DiagramNode,
  at: VecLike,
  w = DEFAULT_GEO_W,
  h = DEFAULT_GEO_H,
): TLShapeId {
  const shape = node.shape ?? 'rectangle'
  if (!['ellipse', 'rectangle', 'diamond', 'triangle'].includes(shape)) throw new Error('Unknown shape kind')
  const id = createShapeId()
  editor.createShape({
    id,
    type: 'geo',
    x: at.x,
    y: at.y,
    props: {
      geo: shape as 'rectangle',
      w,
      h,
      size: 's',
      font: 'sans',
      color: (node.color ?? 'black') as 'black',
      fill: (node.fill ?? 'none') as 'none',
      richText: toRichText(node.label),
    },
  })
  return id
}

export function arrow(editor: Editor, from: TLShapeId, to: TLShapeId, label?: string, color = 'black'): TLShapeId {
  const a = editor.getShapePageBounds(from)
  const b = editor.getShapePageBounds(to)
  if (!a || !b) throw new Error('Arrow endpoint shape was not found')
  const id = createShapeId()
  editor.createShape({
    id,
    type: 'arrow',
    x: a.center.x,
    y: a.center.y,
    props: {
      start: { x: 0, y: 0 },
      end: { x: b.center.x - a.center.x, y: b.center.y - a.center.y },
      color: color as 'black',
      richText: toRichText(label ?? ''),
    },
  })
  editor.createBindings(
    ['start', 'end'].map((terminal, index) => ({
      id: createBindingId(),
      type: 'arrow' as const,
      fromId: id,
      toId: index === 0 ? from : to,
      props: {
        terminal: terminal as 'start' | 'end',
        snap: 'none' as const,
        normalizedAnchor: { x: 0.5, y: 0.5 },
        isPrecise: false,
        isExact: false,
      },
    })),
  )
  return id
}

export interface PreparedImage {
  path: string
  naturalW: number
  naturalH: number
  fileSize: number
  w: number
  h: number
}

export async function prepareImage(workspaceId: string, args: Record<string, unknown>): Promise<PreparedImage> {
  const path = string(args, 'path')
  const src = await core.assetUrl(workspaceId, path)
  const status = (await core.linkResolve(workspaceId, [], [path]))[0]
  if (status?.status !== 'ok' || !status.size) throw new Error('File not found (deleted or moved)')
  const fileSize = status.size
  const size = await new Promise<{ w: number; h: number }>((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve({ w: image.naturalWidth, h: image.naturalHeight })
    image.onerror = () => reject(new Error('File not found (deleted or moved)'))
    image.src = src
  })
  const w = positive(args, 'w') ?? DROPPED_IMAGE_W
  const h = (w * size.h) / size.w
  return { path, naturalW: size.w, naturalH: size.h, fileSize, w, h }
}

export function placeImage(
  editor: Editor,
  args: Record<string, unknown>,
  prepared: PreparedImage,
): Record<string, unknown> {
  const { path, naturalW, naturalH, fileSize, w, h } = prepared
  const at = freePoint(editor, optional(args, 'near'), w, h)
  const assetId = AssetRecordType.createId()
  const id = createShapeId()
  editor.createAssets([
    {
      id: assetId,
      typeName: 'asset',
      type: 'image',
      props: {
        name: path.split('/').at(-1) ?? 'image',
        src: `asset://${path}`,
        w: naturalW,
        h: naturalH,
        mimeType: path.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg',
        isAnimated: false,
        fileSize,
      },
      meta: {},
    },
  ])
  editor.createShape({ id, type: 'image', x: at.x, y: at.y, props: { assetId, w, h } })
  return { id }
}

function diagramNodes(input: DiagramInput): void {
  if (input.nodes.length < 1 || input.nodes.length > 60 || input.edges.length > 120)
    throw new Error('Diagram is too large')
  const ids = new Set(input.nodes.map((n) => n.id))
  if (ids.size !== input.nodes.length || input.edges.some((e) => !ids.has(e.from) || !ids.has(e.to)))
    throw new Error('Diagram has unknown endpoints')
  for (const node of input.nodes) {
    if (
      !node.label ||
      node.label.length > 60 ||
      (node.shape && !['ellipse', 'rectangle', 'diamond', 'triangle'].includes(node.shape))
    )
      throw new Error('Invalid diagram node')
    if (node.color && !INKS.has(node.color)) throw new Error('Unknown ink color')
    if (node.fill && !FILLS.has(node.fill)) throw new Error('Unknown fill')
  }
}

export interface PreparedDiagram {
  input: DiagramInput
  edges: DiagramEdge[]
  placed: Awaited<ReturnType<typeof layoutDiagram>>
}

export async function prepareDiagram(args: Record<string, unknown>): Promise<PreparedDiagram> {
  const input = args as unknown as DiagramInput
  diagramNodes(input)
  if (input.layout === 'grid' && input.edges.length) throw new Error('Grid cards do not have edges')
  const edges: DiagramEdge[] =
    input.layout === 'cycle' && input.edges.length === 0 && input.nodes.length > 1
      ? input.nodes.map((node, index) => ({ from: node.id, to: input.nodes[(index + 1) % input.nodes.length].id }))
      : input.edges
  const placed = await layoutDiagram(input)
  return { input, edges, placed }
}

export function drawDiagram(
  editor: Editor,
  args: Record<string, unknown>,
  prepared: PreparedDiagram,
): { result: Record<string, unknown>; previewIds: TLShapeId[] } {
  const { input, edges, placed } = prepared
  const minX = Math.min(...placed.map((n) => n.x))
  const minY = Math.min(...placed.map((n) => n.y))
  const width = Math.max(...placed.map((n) => n.x + n.w)) - minX
  const height = Math.max(...placed.map((n) => n.y + n.h)) - minY
  const at = freePoint(editor, optional(args, 'near'), width, height)
  const ids: Record<string, TLShapeId> = {}
  const all: TLShapeId[] = []
  for (const node of placed) {
    ids[node.id] = addGeo(editor, node, { x: at.x + node.x - minX, y: at.y + node.y - minY }, node.w, node.h)
    all.push(ids[node.id])
  }
  for (const edge of edges) all.push(arrow(editor, ids[edge.from], ids[edge.to], edge.label))
  if (input.title) {
    const id = createShapeId()
    editor.createShape({
      id,
      type: 'text',
      x: at.x,
      y: at.y - DIAGRAM_LAYER_GAP,
      props: { w: Math.max(MIN_TEXT_W, width), richText: toRichText(input.title) },
    })
    all.push(id)
  }
  return { result: { ids, edges: all.slice(placed.length, placed.length + edges.length) }, previewIds: all }
}

export async function renderDiagramPreview(editor: Editor, all: TLShapeId[]): Promise<string> {
  const { blob } = await editor.toImage(all, { format: 'png', scale: 1, background: false })
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

interface Stroke {
  points: [number, number][]
  closed: boolean
}

function strokes(args: Record<string, unknown>): Stroke[] {
  const list = args.strokes
  if (!Array.isArray(list) || list.length === 0) throw new Error('strokes are required')
  return list.map((stroke) => {
    const points = (stroke as { points?: unknown })?.points
    const valid =
      Array.isArray(points) &&
      points.length > 0 &&
      points.every((p) => Array.isArray(p) && p.length === 2 && p.every((v) => typeof v === 'number' && isFinite(v)))
    if (!valid) throw new Error('Each stroke needs [x, y] points')
    return { points: points as [number, number][], closed: (stroke as { closed?: unknown }).closed === true }
  })
}

/**
 * `add_drawing`: one pen (`draw`) shape per stroke, as the pen tool makes. The strokes keep their
 * positions relative to each other; their shared top left lands where `near` places the drawing.
 */
export function addDrawing(editor: Editor, args: Record<string, unknown>): TLShapeId[] {
  const lines = strokes(args)
  const size = optional(args, 'size') ?? 'm'
  if (!PEN_SIZES.has(size)) throw new Error('Unknown pen size')
  const color = ink(args)
  const all = lines.flatMap((s) => s.points)
  const minX = Math.min(...all.map(([x]) => x))
  const minY = Math.min(...all.map(([, y]) => y))
  const w = Math.max(...all.map(([x]) => x)) - minX
  const h = Math.max(...all.map(([, y]) => y)) - minY
  const at = freePoint(editor, optional(args, 'near'), Math.max(w, 1), Math.max(h, 1))
  return lines.map((stroke) => {
    const id = createShapeId()
    const start = stroke.points[0]
    const local = stroke.points.map(([x, y]) => ({ x: x - start[0], y: y - start[1] }))
    editor.createShape({
      id,
      type: 'draw',
      x: at.x + start[0] - minX,
      y: at.y + start[1] - minY,
      props: {
        color: color as 'black',
        size: size as 'm',
        segments: [{ type: 'free', path: b64Vecs.encodePoints(local, 2), dim: 2 }],
        isComplete: true,
        isClosed: stroke.closed,
        isPen: false,
      },
    })
    return id
  })
}
