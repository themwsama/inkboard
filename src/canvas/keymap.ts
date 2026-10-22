// Tool and action shortcuts for tldraw (04 §2). Inkboard keeps only the tools it shows; every other
// tldraw shortcut is stripped so stray keys do nothing.
import { GeoShapeGeoStyle, type Editor, type TLUiOverrides } from 'tldraw'
import type { Keymap, ToolKey } from '../ipc/types'
import { duplicateSelection } from './actions'

export const DEFAULT_KEYMAP: Keymap = {
  select: 'v',
  pen: 'p',
  eraser: 'e',
  text: 't',
  shape: 's',
  arrow: 'a',
  sheet: 'l',
}

export const TOOL_IDS: Record<ToolKey, string> = {
  select: 'select',
  pen: 'draw',
  eraser: 'eraser',
  text: 'text',
  shape: 'geo',
  arrow: 'arrow',
  sheet: 'sheet',
}

export const TOOL_LABELS: Record<ToolKey, string> = {
  select: 'Select',
  pen: 'Pen',
  eraser: 'Eraser',
  text: 'Text',
  shape: 'Shape',
  arrow: 'Arrow',
  sheet: 'Lined sheet',
}

export const GEO_KINDS = ['ellipse', 'rectangle', 'diamond', 'triangle'] as const
export type GeoKind = (typeof GEO_KINDS)[number]

/** Actions whose tldraw shortcut stays. Zoom keys are handled by the app (shortcuts.ts). */
const KEPT_ACTION_KBDS = new Set(['undo', 'redo', 'duplicate', 'select-all', 'delete'])

export function currentGeo(editor: Editor): GeoKind {
  const geo = editor.getStyleForNextShape(GeoShapeGeoStyle)
  return (GEO_KINDS as readonly string[]).includes(geo) ? (geo as GeoKind) : 'rectangle'
}

/** Selects the shape tool; pressed again while active, it cycles ellipse → rectangle → diamond → triangle. */
export function selectShapeTool(editor: Editor, kind?: GeoKind) {
  const active = editor.getCurrentToolId() === 'geo'
  const next = kind ?? (active ? GEO_KINDS[(GEO_KINDS.indexOf(currentGeo(editor)) + 1) % GEO_KINDS.length] : null)
  if (next) editor.setStyleForNextShapes(GeoShapeGeoStyle, next)
  if (!active) editor.setCurrentTool('geo')
}

export function selectTool(editor: Editor, key: ToolKey) {
  if (key === 'shape') return selectShapeTool(editor)
  editor.setCurrentTool(TOOL_IDS[key])
}

export function toolKeyFor(toolId: string): ToolKey | null {
  const entry = Object.entries(TOOL_IDS).find(([, id]) => id === toolId)
  return entry ? (entry[0] as ToolKey) : null
}

/** Swaps keys on a clash, so every tool keeps a unique letter (01 §13). */
export function assignKey(keymap: Keymap, tool: ToolKey, key: string): Keymap {
  const letter = key.toLowerCase()
  if (!/^[a-z]$/.test(letter)) return keymap
  const clash = (Object.keys(keymap) as ToolKey[]).find((t) => t !== tool && keymap[t] === letter)
  return { ...keymap, [tool]: letter, ...(clash ? { [clash]: keymap[tool] } : {}) }
}

export function buildOverrides(keymap: Keymap): TLUiOverrides {
  return {
    tools(editor, tools) {
      const kept = Object.fromEntries(
        (Object.keys(TOOL_IDS) as ToolKey[])
          .filter((key) => key !== 'sheet' && key !== 'shape' && tools[TOOL_IDS[key]])
          .map((key) => [TOOL_IDS[key], { ...tools[TOOL_IDS[key]], kbd: keymap[key] }]),
      )
      return {
        ...kept,
        // tldraw has one tool per geo kind; Inkboard has one shape tool that cycles them.
        geo: {
          id: 'geo',
          label: 'Shape',
          icon: 'geo-rectangle',
          kbd: keymap.shape,
          onSelect: () => selectShapeTool(editor),
        },
        sheet: {
          id: 'sheet',
          label: 'Lined sheet',
          icon: 'tool-frame',
          kbd: keymap.sheet,
          onSelect: () => editor.setCurrentTool('sheet'),
        },
      }
    },
    actions(editor, actions) {
      const kept = Object.fromEntries(
        Object.entries(actions).map(([id, action]) => [
          id,
          KEPT_ACTION_KBDS.has(id) ? action : { ...action, kbd: undefined },
        ]),
      )
      // ⌘D offsets copies by 24px down and right instead of tldraw's place-beside (01 §7).
      return { ...kept, duplicate: { ...kept.duplicate, onSelect: () => duplicateSelection(editor) } }
    },
  }
}
