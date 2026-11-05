import { describe, expect, test } from 'vitest'
import { dropTarget, gapAt, moveId } from './tabOrder'

describe('tab order helpers', () => {
  test('moveId moves an item and clamps the target', () => {
    expect(moveId(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a'])
    expect(moveId(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b'])
    expect(moveId(['a', 'b', 'c'], 1, 9)).toEqual(['a', 'c', 'b'])
    expect(moveId(['a', 'b'], 5, 0)).toEqual(['a', 'b'])
  })

  test('dropTarget accounts for the dragged tab leaving its slot', () => {
    expect(dropTarget(1, 0)).toBe(0)
    expect(dropTarget(1, 1)).toBeNull()
    expect(dropTarget(1, 2)).toBeNull()
    expect(dropTarget(1, 3)).toBe(2)
    expect(dropTarget(0, 3)).toBe(2)
  })

  test('gapAt picks the gap by the rows midpoints', () => {
    const rects = [
      { top: 0, bottom: 30 },
      { top: 31, bottom: 61 },
    ]
    expect(gapAt(rects, 5)).toBe(0)
    expect(gapAt(rects, 20)).toBe(1)
    expect(gapAt(rects, 50)).toBe(2)
    expect(gapAt([], 5)).toBe(0)
  })
})
