// 09 §1 `layout/diagramLayout`: every layout returns boxes that do not overlap.
import { describe, expect, test } from 'vitest'
import { DIAGRAM_NODE_MIN_H, DIAGRAM_NODE_MIN_W } from '../app/constants'
import { layoutDiagram, sizeOf, type DiagramInput, type PlacedNode } from './diagramLayout'

const nodes = Array.from({ length: 9 }, (_, i) => ({ id: `n${i}`, label: `Idea number ${i}` }))
const tree = nodes.slice(1).map((node, i) => ({ from: i < 2 ? 'n0' : `n${(i % 2) + 1}`, to: node.id }))

function overlaps(a: PlacedNode, b: PlacedNode): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}

describe.each<DiagramInput['layout']>(['mindmap', 'flow', 'tree', 'timeline', 'cycle', 'grid'])('%s', (layout) => {
  test('places every node once, at least the minimum size, with no two boxes overlapping', async () => {
    const placed = await layoutDiagram({ layout, nodes, edges: layout === 'grid' ? [] : tree })
    expect(placed.map((n) => n.id).sort()).toEqual(nodes.map((n) => n.id).sort())
    for (const node of placed) {
      expect(node.w).toBeGreaterThanOrEqual(DIAGRAM_NODE_MIN_W)
      expect(node.h).toBeGreaterThanOrEqual(DIAGRAM_NODE_MIN_H)
      expect(Number.isFinite(node.x) && Number.isFinite(node.y)).toBe(true)
    }
    for (let i = 0; i < placed.length; i++)
      for (let j = i + 1; j < placed.length; j++)
        expect(overlaps(placed[i], placed[j]), `${placed[i].id} / ${placed[j].id}`).toBe(false)
  })
})

test('flow follows its direction', async () => {
  const edges = [
    { from: 'a', to: 'b' },
    { from: 'b', to: 'c' },
  ]
  const three = ['a', 'b', 'c'].map((id) => ({ id, label: id.toUpperCase() }))
  const right = await layoutDiagram({ layout: 'flow', direction: 'right', nodes: three, edges })
  expect(right[2].x).toBeGreaterThan(right[0].x)
  const down = await layoutDiagram({ layout: 'flow', direction: 'down', nodes: three, edges })
  expect(down[2].y).toBeGreaterThan(down[0].y)
})

test('a mind map keeps its root at the origin with children on both sides, including unlinked nodes', async () => {
  const placed = await layoutDiagram({
    layout: 'mindmap',
    nodes: nodes.slice(0, 5),
    edges: [
      { from: 'n0', to: 'n1' },
      { from: 'n2', to: 'n0' },
    ],
  })
  expect(placed[0]).toMatchObject({ id: 'n0', x: 0, y: 0 })
  expect(placed.some((n) => n.x < 0)).toBe(true)
  expect(placed.some((n) => n.x > placed[0].w)).toBe(true)
})

test('long labels wrap into taller nodes', () => {
  const short = sizeOf('Heat')
  const long = sizeOf('A much longer label that wraps over several lines')
  expect(long.h).toBeGreaterThan(short.h)
})
