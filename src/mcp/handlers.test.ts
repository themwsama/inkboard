// Every canvas tool against a headless editor (09 §1 `mcpBridge/handlers`): shapes, bindings, and one
// history mark per call. update_shape sizes follow each item type's resize policy.
import { b64Vecs, createShapeId, type Editor, type TLShapeId } from 'tldraw'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { DEFAULT_GEO_H, DEFAULT_GEO_W, MIN_GEO, MIN_SHEET_W, PAGE_W } from '../app/constants'
import { registerChainSideEffects } from '../shapes/sheet/chain'
import { sheetHeight } from '../shapes/sheet/geometry'
import { headlessEditor } from '../test/headlessEditor'
import { drawDiagram, placeImage, prepareDiagram } from './draw'
import { execute, oneStep } from './handlers'

let editor: Editor
let offChain: () => void
beforeEach(() => {
  editor = headlessEditor()
  offChain = registerChainSideEffects(editor)
})
afterEach(() => {
  offChain()
  editor.dispose()
})

/** Runs one tool the way `mutate.ts` does: one step, then checks that one undo removes it all. */
function call(tool: string, args: Record<string, unknown>) {
  return oneStep(editor, tool, () => execute(editor, tool, args))
}
const shapes = (type?: string) => editor.getCurrentPageShapes().filter((s) => !type || s.type === type)

describe('tools', () => {
  test('add_shape makes labeled geometry with the requested ink and fill, and one undo removes it', () => {
    const { id } = call('add_shape', { tab: 't', kind: 'diamond', label: 'Idea', color: 'red', fill: 'semi' })
    const shape = editor.getShape(id as TLShapeId) as { props: Record<string, unknown> } | undefined
    expect(shape?.props).toMatchObject({ geo: 'diamond', color: 'red', fill: 'semi', w: DEFAULT_GEO_W })
    editor.undo()
    expect(shapes()).toHaveLength(0)
  })

  test('add_drawing makes one pen stroke per line, keeps their layout, and one undo removes them', () => {
    const square: [number, number][] = [
      [10, 10],
      [110, 10],
      [110, 110],
      [10, 110],
    ]
    const { ids } = call('add_drawing', {
      tab: 't',
      color: 'blue',
      size: 'l',
      strokes: [
        { points: square, closed: true },
        {
          points: [
            [60, 130],
            [60, 200],
          ],
        },
      ],
    }) as { ids: TLShapeId[] }
    expect(shapes('draw')).toHaveLength(2)
    const [box, tail] = ids.map((id) => editor.getShape(id)!) as unknown as {
      x: number
      y: number
      props: { color: string; size: string; isClosed: boolean; isPen: boolean; segments: { path: string }[] }
    }[]
    expect(box.props).toMatchObject({ color: 'blue', size: 'l', isClosed: true, isPen: false })
    expect(tail.props.isClosed).toBe(false)
    // The square starts 50 left of and 120 above the tail's first point, wherever the drawing lands.
    expect([tail.x - box.x, tail.y - box.y]).toEqual([50, 120])
    // Resampled densely, so tldraw's smoothing keeps the size instead of pulling the corners in.
    const stored = b64Vecs.decodePoints(box.props.segments[0].path, 2)
    expect(stored.length).toBeGreaterThan(100)
    const bounds = editor.getShapePageBounds(ids[0])!
    expect(bounds.w).toBeGreaterThan(95)
    expect(bounds.h).toBeGreaterThan(95)
    editor.undo()
    expect(shapes('draw')).toHaveLength(0)
  })

  test('add_drawing rejects missing points, a bad point, size or ink, leaving nothing behind', () => {
    expect(() => call('add_drawing', { strokes: [] })).toThrow('strokes are required')
    expect(() => call('add_drawing', { strokes: [{ points: [[0, 'a']] }] })).toThrow('[x, y] points')
    expect(() => call('add_drawing', { strokes: [{ points: [[0, 0]] }], size: 'huge' })).toThrow('Unknown pen size')
    expect(() => call('add_drawing', { strokes: [{ points: [[0, 0]] }], color: 'pink' })).toThrow('Unknown ink color')
    expect(() => call('add_drawing', { strokes: [{ points: [[0, 0]], fill: 'solid' }] })).toThrow('closed stroke')
    expect(() => call('add_drawing', { strokes: [{ points: [[0, 0]], size: 'huge' }] })).toThrow('Unknown pen size')
    expect(shapes()).toHaveLength(0)
  })

  test('add_drawing fills a closed stroke and lets each stroke pick its own ink and width', () => {
    const { ids } = call('add_drawing', {
      color: 'red',
      strokes: [
        {
          points: [
            [0, 0],
            [80, 0],
            [80, 30],
            [0, 30],
          ],
          closed: true,
          fill: 'solid',
          color: 'black',
          size: 'xl',
        },
        {
          points: [
            [0, 50],
            [80, 50],
          ],
        },
      ],
    }) as { ids: TLShapeId[] }
    const [band, line] = ids.map((id) => (editor.getShape(id) as unknown as { props: Record<string, unknown> }).props)
    expect(band).toMatchObject({ fill: 'solid', color: 'black', size: 'xl', isClosed: true })
    expect(line).toMatchObject({ fill: 'none', color: 'red', size: 'm' })
  })

  test('add_drawing continues at a returned x, y however the view moved since', () => {
    const first = call('add_drawing', {
      strokes: [
        {
          points: [
            [10, 20],
            [50, 20],
          ],
        },
      ],
    }) as {
      ids: TLShapeId[]
      x: number
      y: number
    }
    const start = editor.getShapePageBounds(first.ids[0])!
    expect(start.x).toBeCloseTo(first.x + 10, 0)
    editor.setCamera({ x: -5000, y: -3000, z: 1 })
    const second = call('add_drawing', {
      x: first.x,
      y: first.y,
      strokes: [
        {
          points: [
            [10, 60],
            [50, 60],
          ],
        },
      ],
    }) as {
      ids: TLShapeId[]
      x: number
      y: number
    }
    expect(second).toMatchObject({ x: first.x, y: first.y })
    const next = editor.getShapePageBounds(second.ids[0])!
    expect(next.x).toBeCloseTo(start.x, 0)
    expect(next.y - start.y).toBeCloseTo(40, 0)
    expect(() => call('add_drawing', { x: 5, strokes: [{ points: [[0, 0]] }] })).toThrow('both x and y')
  })

  test('add_shape rejects an unknown kind, ink or fill without leaving anything behind', () => {
    expect(() => call('add_shape', { kind: 'star' })).toThrow('Unknown shape kind')
    expect(() => call('add_shape', { kind: 'ellipse', color: 'pink' })).toThrow('Unknown ink color')
    expect(() => call('add_shape', { kind: 'ellipse', fill: 'dots' })).toThrow('Unknown fill')
    expect(() => call('add_shape', { kind: 'ellipse', w: -4 })).toThrow('w must be positive')
    expect(shapes()).toHaveLength(0)
  })

  test('add_text places a text box; add_arrow binds both ends', () => {
    const a = call('add_shape', { kind: 'ellipse', label: 'A' }).id as TLShapeId
    const b = call('add_shape', { kind: 'ellipse', label: 'B', near: a }).id as TLShapeId
    expect(editor.getShapePageBounds(b)!.x).toBeGreaterThan(editor.getShapePageBounds(a)!.maxX)
    const text = call('add_text', { text: 'Note', near: 'viewport' }).id as TLShapeId
    expect(editor.getShape(text)?.type).toBe('text')
    const arrow = call('add_arrow', { from: a, to: b, label: 'leads to' }).id as TLShapeId
    const bindings = editor.getBindingsFromShape(arrow, 'arrow')
    expect(bindings.map((x) => x.toId).sort()).toEqual([a, b].sort())
    editor.undo()
    expect(editor.getShape(arrow)).toBeUndefined()
    expect(() => call('add_arrow', { from: a, to: 'shape:nope' })).toThrow('endpoint')
  })

  test('near an unknown shape is an error; empty lands right of everything', () => {
    expect(() => call('add_shape', { kind: 'rectangle', near: 'shape:ghost' })).toThrow('near shape was not found')
    const first = call('add_shape', { kind: 'rectangle' }).id as TLShapeId
    const second = call('add_shape', { kind: 'rectangle', near: 'empty' }).id as TLShapeId
    expect(editor.getShapePageBounds(second)!.x).toBeGreaterThanOrEqual(editor.getShapePageBounds(first)!.maxX)
  })

  test('add_sheet writes Markdown and overflows into a chain; append_to_sheet extends it', () => {
    const { ids } = call('add_sheet', { markdown: '# Notes\n- one\n- two' }) as { ids: TLShapeId[] }
    expect(ids).toHaveLength(1)
    const long = Array.from({ length: 80 }, (_, i) => `Paragraph ${i} about entropy and heat.`).join('\n')
    const appended = call('append_to_sheet', { sheet: ids[0], markdown: long }) as { ids: TLShapeId[] }
    expect(appended.ids.length).toBeGreaterThan(1)
    expect(shapes('sheet')).toHaveLength(appended.ids.length)
    editor.undo()
    expect(shapes('sheet')).toHaveLength(1)
    expect(() => call('add_sheet', { markdown: 'x', font: 'comic' })).toThrow('Unknown sheet font')
    expect(() => call('append_to_sheet', { sheet: 'shape:nope', markdown: 'x' })).toThrow('Sheet was not found')
  })

  test('delete_shape removes the found ids as one step and counts them', () => {
    const a = call('add_shape', { kind: 'rectangle' }).id
    const b = call('add_shape', { kind: 'rectangle' }).id
    expect(call('delete_shape', { ids: [a, b, 'shape:gone'] })).toEqual({ deleted: 2 })
    editor.undo()
    expect(shapes()).toHaveLength(2)
    expect(() => call('delete_shape', { ids: 'all' })).toThrow('ids must be shape ids')
  })

  test('an unknown tool throws', () => {
    expect(() => call('erase_everything', {})).toThrow('Unknown canvas tool')
  })
})

describe('update_shape follows the resize policy of every item type', () => {
  test('geometry resizes freely, clamps at its minimum, and relabels', () => {
    const id = call('add_shape', { kind: 'rectangle', label: 'Old' }).id as TLShapeId
    expect(call('update_shape', { id, w: 300, h: 90, label: 'New', color: 'blue', fill: 'solid' })).toMatchObject({
      w: 300,
      h: 90,
    })
    const tiny = call('update_shape', { id, w: 1, h: 1 })
    expect(tiny.w).toBeGreaterThanOrEqual(MIN_GEO)
    expect(tiny.h).toBeGreaterThanOrEqual(MIN_GEO)
    editor.undo()
    expect(editor.getShapePageBounds(id)!.w).toBe(300)
  })

  test('a sheet keeps Letter ratio from w or h alone, and its chain resizes with it', () => {
    const { ids } = call('add_sheet', {
      markdown: Array.from({ length: 80 }, (_, i) => `Paragraph ${i} about entropy and heat.`).join('\n'),
    }) as { ids: TLShapeId[] }
    expect(ids.length).toBeGreaterThan(1)
    const half = call('update_shape', { id: ids[0], w: PAGE_W / 2 })
    expect(half.w).toBeCloseTo(PAGE_W / 2)
    expect(half.h).toBeCloseTo(sheetHeight(PAGE_W / 2))
    expect(editor.getShapePageBounds(ids[1])!.w).toBeCloseTo(PAGE_W / 2)
    const byHeight = call('update_shape', { id: ids[0], h: sheetHeight(PAGE_W) })
    expect(byHeight.w).toBeCloseTo(PAGE_W)
    expect(call('update_shape', { id: ids[0], w: 10 }).w).toBeGreaterThanOrEqual(MIN_SHEET_W)
  })

  test('moves by x and y; ink and fill are refused where an item has none', () => {
    const { ids } = call('add_sheet', { markdown: 'Hi' }) as { ids: TLShapeId[] }
    call('update_shape', { id: ids[0], x: 500, y: 40 })
    expect(editor.getShape(ids[0])).toMatchObject({ x: 500, y: 40 })
    expect(() => call('update_shape', { id: ids[0], color: 'red' })).toThrow('no ink color')
    expect(() => call('update_shape', { id: ids[0], fill: 'semi' })).toThrow('Only geometry has a fill')
    expect(() => call('update_shape', { id: 'shape:none' })).toThrow('Shape was not found')
    expect(() => call('update_shape', { id: ids[0], label: 4 })).toThrow('label must be text')
  })

  test('a text box, an image and a file card resize within their minimums', () => {
    const text = call('add_text', { text: 'Some words here' }).id as TLShapeId
    expect(call('update_shape', { id: text, w: 400 }).w).toBeCloseTo(400)
    const image = oneStep(editor, 'place_image', () =>
      placeImage(
        editor,
        { path: 'assets/a.png' },
        { path: 'assets/a.png', naturalW: 100, naturalH: 50, fileSize: 9, w: 200, h: 100 },
      ),
    ).id as TLShapeId
    expect(call('update_shape', { id: image, w: 1, h: 1 }).w).toBeGreaterThan(1)
    const card = createShapeId()
    editor.createShape({ id: card, type: 'filecard', x: 0, y: 600 })
    expect(call('update_shape', { id: card, label: 'Renamed.pdf' })).toMatchObject({ id: card })
    expect(call('update_shape', { id: card, w: 1, h: 1 }).w).toBeGreaterThan(1)
  })
})

describe('add_diagram', () => {
  const nodes = [
    { id: 'root', label: 'Entropy', shape: 'ellipse' },
    { id: 'a', label: 'Second law' },
    { id: 'b', label: 'Heat flow' },
    { id: 'c', label: 'Disorder', color: 'red', fill: 'semi' },
  ]
  const edges = [
    { from: 'root', to: 'a' },
    { from: 'root', to: 'b' },
    { from: 'a', to: 'c', label: 'means' },
  ]

  test('draws bound geo shapes and a caption as one step, offset clear of existing items', async () => {
    const blocker = call('add_shape', { kind: 'rectangle', w: 900, h: 900 }).id as TLShapeId
    const args = { layout: 'mindmap', nodes, edges, title: 'Entropy map', near: blocker }
    const prepared = await prepareDiagram(args)
    const { result, previewIds } = oneStep(editor, 'add_diagram', () => drawDiagram(editor, args, prepared))
    const ids = result.ids as Record<string, TLShapeId>
    expect(Object.keys(ids).sort()).toEqual(['a', 'b', 'c', 'root'])
    expect(result.edges as TLShapeId[]).toHaveLength(3)
    expect(previewIds).toHaveLength(8)
    for (const id of Object.values(ids)) {
      expect(editor.getShapePageBounds(id)!.x).toBeGreaterThanOrEqual(editor.getShapePageBounds(blocker)!.maxX)
    }
    expect(editor.getBindingsToShape(ids.root, 'arrow')).toHaveLength(2)
    editor.undo()
    expect(shapes()).toHaveLength(1)
  })

  test('a cycle without edges is closed clockwise; bad input is refused before drawing', async () => {
    const cycle = await prepareDiagram({ layout: 'cycle', nodes: nodes.slice(0, 3), edges: [] })
    expect(cycle.edges).toEqual([
      { from: 'root', to: 'a' },
      { from: 'a', to: 'b' },
      { from: 'b', to: 'root' },
    ])
    await expect(prepareDiagram({ layout: 'grid', nodes, edges })).rejects.toThrow('Grid cards do not have edges')
    await expect(prepareDiagram({ layout: 'flow', nodes, edges: [{ from: 'x', to: 'a' }] })).rejects.toThrow(
      'unknown endpoints',
    )
    await expect(prepareDiagram({ layout: 'flow', nodes: [], edges: [] })).rejects.toThrow('too large')
    await expect(prepareDiagram({ layout: 'flow', nodes: [{ id: 'a', label: '' }], edges: [] })).rejects.toThrow(
      'Invalid diagram node',
    )
    await expect(
      prepareDiagram({ layout: 'flow', nodes: [{ id: 'a', label: 'A', color: 'teal' }], edges: [] }),
    ).rejects.toThrow('Unknown ink color')
  })
})

test('geometry defaults match the spec sizes', () => {
  const id = call('add_shape', { kind: 'ellipse' }).id as TLShapeId
  expect(editor.getShapePageBounds(id)).toMatchObject({ w: DEFAULT_GEO_W, h: DEFAULT_GEO_H })
})
