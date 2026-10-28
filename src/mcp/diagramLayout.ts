// Functional geometry for add_diagram (05 §6). ELK handles flows and trees.
import type ELK from 'elkjs/lib/elk.bundled.js'
import {
  BODY_FONT_PX,
  DIAGRAM_GRID_COLS,
  DIAGRAM_LAYER_GAP,
  DIAGRAM_NODE_GAP,
  DIAGRAM_NODE_MIN_H,
  DIAGRAM_NODE_MIN_W,
  DIAGRAM_NODE_PAD,
  DIAGRAM_WRAP_CHARS,
} from '../app/constants'

export interface DiagramNode {
  id: string
  label: string
  shape?: string
  color?: string
  fill?: string
}
export interface DiagramEdge {
  from: string
  to: string
  label?: string
}
export interface DiagramInput {
  layout: 'mindmap' | 'flow' | 'tree' | 'timeline' | 'cycle' | 'grid'
  direction?: 'right' | 'down'
  nodes: DiagramNode[]
  edges: DiagramEdge[]
  title?: string
}
export interface PlacedNode extends DiagramNode {
  x: number
  y: number
  w: number
  h: number
}

type ElkInstance = InstanceType<typeof ELK>
let elk: ElkInstance | null = null
async function engine(): Promise<ElkInstance> {
  if (elk) return elk
  const { default: Constructor } = await import('elkjs/lib/elk.bundled.js')
  elk = new Constructor()
  return elk
}

export function sizeOf(label: string): { w: number; h: number } {
  const lines = label.match(new RegExp(`.{1,${DIAGRAM_WRAP_CHARS}}(?:\\s|$)|\\S+`, 'g')) ?? [label]
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (ctx) {
    const family = getComputedStyle(document.documentElement).getPropertyValue('--font-ui').trim() || 'sans-serif'
    ctx.font = `${BODY_FONT_PX}px ${family}`
  }
  const measured = Math.max(...lines.map((line) => ctx?.measureText(line.trim()).width ?? line.length * 8))
  return {
    w: Math.max(DIAGRAM_NODE_MIN_W, Math.ceil(measured + DIAGRAM_NODE_PAD)),
    h: Math.max(DIAGRAM_NODE_MIN_H, lines.length * 18 + DIAGRAM_NODE_PAD),
  }
}

function manual(input: DiagramInput): PlacedNode[] {
  const sized = input.nodes.map((node) => ({ ...node, ...sizeOf(node.label) }))
  if (input.layout === 'cycle') {
    const radius = Math.max(DIAGRAM_NODE_MIN_W * 1.5, sized.length * DIAGRAM_NODE_GAP)
    return sized.map((node, index) => {
      const angle = (2 * Math.PI * index) / sized.length - Math.PI / 2
      return { ...node, x: radius + radius * Math.cos(angle), y: radius + radius * Math.sin(angle) }
    })
  }
  if (input.layout === 'timeline') {
    let x = 0
    return sized.map((node, index) => {
      const placed = { ...node, x, y: index % 2 === 0 ? 0 : node.h + DIAGRAM_NODE_GAP }
      x += node.w + DIAGRAM_LAYER_GAP
      return placed
    })
  }
  const columns = Math.min(DIAGRAM_GRID_COLS, sized.length)
  const widths = Array.from({ length: columns }, (_, col) =>
    Math.max(...sized.filter((_, index) => index % columns === col).map((node) => node.w)),
  )
  const rows = Math.ceil(sized.length / columns)
  const heights = Array.from({ length: rows }, (_, row) =>
    Math.max(...sized.slice(row * columns, (row + 1) * columns).map((node) => node.h)),
  )
  return sized.map((node, index) => ({
    ...node,
    x: widths.slice(0, index % columns).reduce((sum, width) => sum + width + DIAGRAM_NODE_GAP, 0),
    y: heights.slice(0, Math.floor(index / columns)).reduce((sum, height) => sum + height + DIAGRAM_NODE_GAP, 0),
  }))
}

async function elkLayout(
  nodes: DiagramNode[],
  edges: DiagramEdge[],
  algorithm: string,
  direction: 'right' | 'down',
): Promise<PlacedNode[]> {
  const sizes = new Map(nodes.map((node) => [node.id, sizeOf(node.label)]))
  const graph = await (
    await engine()
  ).layout({
    id: 'diagram',
    layoutOptions: {
      'elk.algorithm': algorithm,
      'elk.direction': direction === 'down' ? 'DOWN' : 'RIGHT',
      'elk.spacing.nodeNode': String(DIAGRAM_NODE_GAP),
      'elk.layered.spacing.nodeNodeBetweenLayers': String(DIAGRAM_LAYER_GAP),
    },
    children: nodes.map((node) => ({ id: node.id, width: sizes.get(node.id)!.w, height: sizes.get(node.id)!.h })),
    edges: edges.map((edge, index) => ({ id: `e${index}`, sources: [edge.from], targets: [edge.to] })),
  })
  return nodes.map((node) => {
    const placed = graph.children?.find((child) => child.id === node.id)
    return { ...node, ...sizes.get(node.id)!, x: placed?.x ?? 0, y: placed?.y ?? 0 }
  })
}

async function mindmap(input: DiagramInput): Promise<PlacedNode[]> {
  const [root, ...rest] = input.nodes
  const neighbors = new Map(input.nodes.map((node) => [node.id, [] as string[]]))
  for (const edge of input.edges) {
    neighbors.get(edge.from)?.push(edge.to)
    neighbors.get(edge.to)?.push(edge.from)
  }
  const branch = new Map<string, boolean>()
  const treeEdges: DiagramEdge[] = []
  const seen = new Set([root.id])
  const queue = [root.id]
  let nextSide = 0
  const attach = (parent: string, child: string, left: boolean) => {
    seen.add(child)
    branch.set(child, left)
    treeEdges.push({ from: parent, to: child })
    queue.push(child)
  }
  const traverse = () => {
    while (queue.length) {
      const parent = queue.shift()!
      for (const child of neighbors.get(parent) ?? []) {
        if (seen.has(child)) continue
        attach(parent, child, parent === root.id ? nextSide++ % 2 === 1 : branch.get(parent)!)
      }
    }
  }
  traverse()
  for (const node of rest) {
    if (seen.has(node.id)) continue
    attach(root.id, node.id, nextSide++ % 2 === 1)
    traverse()
  }
  const left = rest.filter((node) => branch.get(node.id))
  const right = rest.filter((node) => !branch.get(node.id))
  const side = async (children: DiagramNode[], leftward: boolean): Promise<PlacedNode[]> => {
    if (!children.length) return []
    const keep = new Set([root.id, ...children.map((n) => n.id)])
    const edges = treeEdges.filter((e) => keep.has(e.from) && keep.has(e.to))
    const laid = await elkLayout([root, ...children], edges, 'mrtree', 'right')
    const pivot = laid[0]
    return laid.slice(1).map((node) => ({
      ...node,
      x: leftward ? -node.x - node.w + pivot.x + pivot.w : node.x - pivot.x,
      y: node.y - pivot.y,
    }))
  }
  const [onLeft, onRight] = await Promise.all([side(left, true), side(right, false)])
  return [{ ...root, ...sizeOf(root.label), x: 0, y: 0 }, ...onLeft, ...onRight]
}

export async function layoutDiagram(input: DiagramInput): Promise<PlacedNode[]> {
  if (input.layout === 'mindmap') return mindmap(input)
  if (input.layout === 'flow' || input.layout === 'tree') {
    return elkLayout(
      input.nodes,
      input.edges,
      input.layout === 'flow' ? 'layered' : 'mrtree',
      input.direction ?? 'right',
    )
  }
  return manual(input)
}
