import type { TLUiActionsContextType, TLUiToolsContextType } from 'tldraw'
import { describe, expect, test, vi } from 'vitest'
import type { Keymap } from '../ipc/types'
import { assignKey, buildOverrides, DEFAULT_KEYMAP, TOOL_IDS, toolKeyFor } from './keymap'

describe('assignKey', () => {
  test('sets a free letter', () => {
    expect(assignKey(DEFAULT_KEYMAP, 'pen', 'q').pen).toBe('q')
  })

  test('swaps keys on a clash so every tool keeps a unique letter', () => {
    const next = assignKey(DEFAULT_KEYMAP, 'pen', 'T')
    expect(next.pen).toBe('t')
    expect(next.text).toBe('p')
    expect(new Set(Object.values(next)).size).toBe(Object.keys(next).length)
  })

  test('ignores keys that are not a single letter', () => {
    for (const key of ['1', 'Enter', ' ', 'é']) expect(assignKey(DEFAULT_KEYMAP, 'pen', key)).toBe(DEFAULT_KEYMAP)
  })

  test('does not change the keymap it was given', () => {
    const before = { ...DEFAULT_KEYMAP }
    assignKey(DEFAULT_KEYMAP, 'pen', 'q')
    expect(DEFAULT_KEYMAP).toEqual(before)
  })
})

test('toolKeyFor maps tldraw tool ids back to Inkboard tools', () => {
  expect(toolKeyFor('draw')).toBe('pen')
  expect(toolKeyFor('geo')).toBe('shape')
  expect(toolKeyFor('laser')).toBeNull()
})

describe('buildOverrides', () => {
  const keymap: Keymap = { ...DEFAULT_KEYMAP, pen: 'q', shape: 'r' }
  const editor = { setCurrentTool: vi.fn(), getCurrentToolId: () => 'select', setStyleForNextShapes: vi.fn() }
  const tool = (id: string) => ({ id, label: id, icon: id, kbd: 'x', onSelect: vi.fn() })
  const tldrawTools = Object.fromEntries(
    ['select', 'draw', 'eraser', 'text', 'arrow', 'laser', 'rectangle', 'note'].map((id) => [id, tool(id)]),
  ) as unknown as TLUiToolsContextType

  test('keeps only Inkboard tools, with the keymap letters, plus geo and sheet', () => {
    const tools = buildOverrides(keymap).tools!(editor as never, tldrawTools, undefined as never)
    expect(Object.keys(tools).sort()).toEqual(Object.values(TOOL_IDS).sort())
    expect(tools.draw.kbd).toBe('q')
    expect(tools.geo.kbd).toBe('r')
    expect(tools.sheet.kbd).toBe('l')
  })

  test('the geo tool selects the shape tool, and the sheet tool selects sheet', () => {
    const tools = buildOverrides(keymap).tools!(editor as never, tldrawTools, undefined as never)
    tools.geo.onSelect('toolbar')
    expect(editor.setCurrentTool).toHaveBeenCalledWith('geo')
    tools.sheet.onSelect('toolbar')
    expect(editor.setCurrentTool).toHaveBeenCalledWith('sheet')
  })

  test('strips every action shortcut except undo, redo, duplicate, select-all and delete', () => {
    const ids = ['undo', 'redo', 'duplicate', 'select-all', 'delete', 'zoom-in', 'toggle-grid', 'group']
    const actions = Object.fromEntries(
      ids.map((id) => [id, { id, label: id, kbd: '$k', onSelect: vi.fn() }]),
    ) as unknown as TLUiActionsContextType
    const out = buildOverrides(keymap).actions!(editor as never, actions, undefined as never)
    expect(ids.filter((id) => out[id].kbd)).toEqual(['undo', 'redo', 'duplicate', 'select-all', 'delete'])
    expect(out.duplicate.onSelect).not.toBe(actions.duplicate.onSelect)
  })
})
