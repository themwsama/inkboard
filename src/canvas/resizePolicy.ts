// Resize rules for every item type (01 §7.1, 04 §10). Shape utils read their minimums from here.
import { Vec, type TLResizeInfo, type TLShape } from 'tldraw'
import {
  MIN_ARROW_LEN,
  MIN_DOCUMENT_H,
  MIN_DOCUMENT_W,
  MIN_DRAW_SIDE,
  MIN_FILECARD_H,
  MIN_FILECARD_W,
  MIN_GEO,
  MIN_IMAGE,
  MIN_SHEET_W,
  MIN_TEXT_W,
} from '../app/constants'

export interface ResizeMin {
  w?: number
  h?: number
  /** Minimum of the longer side. */
  side?: number
}

export interface ResizePolicy {
  handles: 'corners' | 'corners-and-sides' | 'endpoints-and-box'
  aspect: 'locked' | 'free' | 'corners-locked'
  content: 'scale' | 'reflow' | 'layout'
  min: ResizeMin
}

export const RESIZE_POLICIES: Record<string, ResizePolicy> = {
  sheet: { handles: 'corners', aspect: 'locked', content: 'scale', min: { w: MIN_SHEET_W } },
  text: { handles: 'corners-and-sides', aspect: 'corners-locked', content: 'reflow', min: { w: MIN_TEXT_W } },
  geo: { handles: 'corners-and-sides', aspect: 'free', content: 'reflow', min: { w: MIN_GEO, h: MIN_GEO } },
  arrow: { handles: 'endpoints-and-box', aspect: 'free', content: 'scale', min: { side: MIN_ARROW_LEN } },
  draw: { handles: 'corners-and-sides', aspect: 'free', content: 'scale', min: { side: MIN_DRAW_SIDE } },
  image: { handles: 'corners-and-sides', aspect: 'free', content: 'scale', min: { w: MIN_IMAGE, h: MIN_IMAGE } },
  filecard: {
    handles: 'corners-and-sides',
    aspect: 'free',
    content: 'layout',
    min: { w: MIN_FILECARD_W, h: MIN_FILECARD_H },
  },
  document: {
    handles: 'corners-and-sides',
    aspect: 'free',
    content: 'layout',
    min: { w: MIN_DOCUMENT_W, h: MIN_DOCUMENT_H },
  },
  // Groups and multi-selections scale their children, which then apply their own rules.
  group: { handles: 'corners-and-sides', aspect: 'free', content: 'scale', min: {} },
}

/** Built-in tldraw shape types Inkboard creates. Each has a policy and a wrapped util. */
export const BUILTIN_TYPES_IN_USE = ['text', 'geo', 'arrow', 'draw', 'image', 'group'] as const

export function policyFor(type: string): ResizePolicy | undefined {
  return RESIZE_POLICIES[type]
}

function clampScale(scale: number, size: number, min: number | undefined): number {
  if (!min || size <= 0) return scale
  const least = Math.min(1, min / size) // a shape already under the minimum may not shrink further
  return Math.abs(scale) >= least ? scale : (Math.sign(scale) || 1) * least
}

/** Scales that keep the result at or above the minimum; locked ratios scale both axes by one factor. */
export function clampScales(
  scaleX: number,
  scaleY: number,
  width: number,
  height: number,
  min: ResizeMin,
  locked: boolean,
): { scaleX: number; scaleY: number } {
  let sx = clampScale(scaleX, width, min.w)
  let sy = clampScale(scaleY, height, min.h)
  if (min.side) {
    const longer = Math.max(Math.abs(width * sx), Math.abs(height * sy))
    const least = Math.min(min.side, Math.max(width, height))
    if (longer > 0 && longer < least) {
      sx *= least / longer
      sy *= least / longer
    }
  }
  if (locked) {
    const k = Math.max(Math.abs(sx / (scaleX || 1)), Math.abs(sy / (scaleY || 1)))
    return { scaleX: scaleX * k || sx, scaleY: scaleY * k || sy }
  }
  return { scaleX: sx, scaleY: sy }
}

/**
 * Returns `info` with its scales clamped to the policy minimum. The opposite edge stays put, so the
 * new top-left moves by the size difference when a left or top handle is dragged.
 */
export function clampResizeInfo<S extends TLShape>(info: TLResizeInfo<S>, policy: ResizePolicy): TLResizeInfo<S> {
  const { width, height } = info.initialBounds
  const locked = policy.aspect === 'locked' || Math.abs(info.scaleX) === Math.abs(info.scaleY)
  const { scaleX, scaleY } = clampScales(info.scaleX, info.scaleY, width, height, policy.min, locked)
  if (scaleX === info.scaleX && scaleY === info.scaleY) return info
  if (info.mode === 'scale_shape') return { ...info, scaleX, scaleY }
  const handle = String(info.handle)
  const dx = handle.includes('left') ? -width * (scaleX - info.scaleX) : 0
  const dy = handle.includes('top') ? -height * (scaleY - info.scaleY) : 0
  const rotation = info.initialShape.rotation
  const offset = Vec.FromAngle(rotation)
    .mul(dx)
    .add(Vec.FromAngle(rotation + Math.PI / 2).mul(dy))
  return { ...info, scaleX, scaleY, newPoint: Vec.Add(info.newPoint, offset) }
}
