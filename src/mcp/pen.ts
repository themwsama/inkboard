// `add_drawing` (05 §5.1): agent pen strokes, drawn as the pen tool's own `draw` shapes.
import { b64Vecs, createShapeId, type Editor, type TLShapeId } from 'tldraw'
import { PEN_MAX_POINTS, PEN_POINT_SPACING } from '../app/constants'
import { fill, freePoint, ink, optional } from './draw'

const PEN_SIZES = new Set(['s', 'm', 'l', 'xl'])

type Point = [number, number]

interface Stroke {
  points: Point[]
  closed: boolean
  smooth: boolean
  color: string
  size: string
  fill: string
}

function size(args: Record<string, unknown>, fallback: string): string {
  const value = optional(args, 'size') ?? fallback
  if (!PEN_SIZES.has(value)) throw new Error('Unknown pen size')
  return value
}

function strokes(args: Record<string, unknown>): Stroke[] {
  const list = args.strokes
  if (!Array.isArray(list) || list.length === 0) throw new Error('strokes are required')
  const color = ink(args)
  const width = size(args, 'm')
  return list.map((raw) => {
    const stroke = (raw ?? {}) as Record<string, unknown>
    const points = stroke.points
    const valid =
      Array.isArray(points) &&
      points.length > 0 &&
      points.every((p) => Array.isArray(p) && p.length === 2 && p.every((v) => typeof v === 'number' && isFinite(v)))
    if (!valid) throw new Error('Each stroke needs [x, y] points')
    const closed = stroke.closed === true
    const filled = fill(stroke)
    if (filled !== 'none' && !closed) throw new Error('Only a closed stroke has a fill')
    return {
      points: points as Point[],
      closed,
      smooth: stroke.smooth !== false,
      color: 'color' in stroke ? ink(stroke) : color,
      size: 'size' in stroke ? size(stroke, width) : width,
      fill: filled,
    }
  })
}

/** Catmull-Rom between `b` and `c` at `t`: a curve through every point the agent gave. */
function curve(a: Point, b: Point, c: Point, d: Point, t: number): Point {
  const at = (p0: number, p1: number, p2: number, p3: number) =>
    0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t * t * t)
  return [at(a[0], b[0], c[0], d[0]), at(a[1], b[1], c[1], d[1])]
}

/**
 * The points, resampled about `PEN_POINT_SPACING` apart: curved through them when `smooth`, else
 * straight with sharp corners. Sparse points would otherwise be rounded off and pulled inward.
 */
export function resample(points: Point[], smooth: boolean, closed: boolean): Point[] {
  const path = closed && points.length > 2 ? [...points, points[0]] : points
  if (path.length < 2) return path
  const length = path.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - path[i][0], p[1] - path[i][1]), 0)
  const spacing = Math.max(PEN_POINT_SPACING, length / PEN_MAX_POINTS)
  const near = (i: number): Point =>
    closed && points.length > 2
      ? path[(i + path.length - 1) % (path.length - 1)]
      : path[Math.min(Math.max(i, 0), path.length - 1)]
  const out: Point[] = [path[0]]
  for (let i = 0; i < path.length - 1; i++) {
    const [b, c] = [path[i], path[i + 1]]
    const steps = Math.max(1, Math.ceil(Math.hypot(c[0] - b[0], c[1] - b[1]) / spacing))
    for (let s = 1; s <= steps; s++) {
      const t = s / steps
      out.push(smooth ? curve(near(i - 1), b, c, near(i + 2), t) : [b[0] + (c[0] - b[0]) * t, b[1] + (c[1] - b[1]) * t])
    }
  }
  return out
}

/**
 * One pen (`draw`) shape per stroke, as the pen tool makes. The strokes keep their positions
 * relative to each other; their shared top left lands where `near` places the drawing.
 */
export function addDrawing(editor: Editor, args: Record<string, unknown>): TLShapeId[] {
  const lines = strokes(args)
  const all = lines.flatMap((s) => s.points)
  const minX = Math.min(...all.map(([x]) => x))
  const minY = Math.min(...all.map(([, y]) => y))
  const w = Math.max(...all.map(([x]) => x)) - minX
  const h = Math.max(...all.map(([, y]) => y)) - minY
  const at = freePoint(editor, optional(args, 'near'), Math.max(w, 1), Math.max(h, 1))
  return lines.map((stroke) => {
    const id = createShapeId()
    const start = stroke.points[0]
    const local = resample(stroke.points, stroke.smooth, stroke.closed).map(([x, y]) => ({
      x: x - start[0],
      y: y - start[1],
    }))
    editor.createShape({
      id,
      type: 'draw',
      x: at.x + start[0] - minX,
      y: at.y + start[1] - minY,
      props: {
        color: stroke.color as 'black',
        size: stroke.size as 'm',
        fill: stroke.fill as 'none',
        segments: [{ type: 'free', path: b64Vecs.encodePoints(local, 2), dim: 2 }],
        isComplete: true,
        isClosed: stroke.closed,
        isPen: false,
      },
    })
    return id
  })
}
