// Resampling agent pen strokes (05 §5.1): dense enough for tldraw's smoothing, through every given point.
import { describe, expect, test } from 'vitest'
import { PEN_MAX_POINTS, PEN_POINT_SPACING } from '../app/constants'
import { resample } from './pen'

const gaps = (points: [number, number][]) =>
  points.slice(1).map((p, i) => Math.hypot(p[0] - points[i][0], p[1] - points[i][1]))

describe('resample', () => {
  test('a straight path keeps its corners and gets a point every few units', () => {
    const out = resample(
      [
        [0, 0],
        [30, 0],
        [30, 30],
      ],
      false,
      false,
    )
    expect(out).toContainEqual([30, 0])
    expect(out.at(-1)).toEqual([30, 30])
    expect(Math.max(...gaps(out))).toBeLessThanOrEqual(PEN_POINT_SPACING)
  })

  test('a smooth path passes through every point it was given', () => {
    const given: [number, number][] = [
      [0, 0],
      [20, 30],
      [50, 10],
      [80, 40],
    ]
    const out = resample(given, true, false)
    for (const [x, y] of given) {
      expect(out.some(([a, b]) => Math.abs(a - x) < 1e-9 && Math.abs(b - y) < 1e-9)).toBe(true)
    }
    expect(Math.max(...gaps(out))).toBeLessThanOrEqual(PEN_POINT_SPACING + 1)
  })

  test('a closed path returns to its start, and a very long one stays under the point cap', () => {
    const square: [number, number][] = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ]
    expect(resample(square, true, true).at(-1)).toEqual([0, 0])
    const long = resample(
      [
        [0, 0],
        [4000, 0],
        [4000, 4000],
        [-4000, 4000],
      ],
      false,
      false,
    )
    expect(long.length).toBeLessThanOrEqual(PEN_MAX_POINTS + 4)
    expect(resample([[5, 5]], true, false)).toEqual([[5, 5]])
  })
})
