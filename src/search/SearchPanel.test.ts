import { beforeEach, expect, test, vi } from 'vitest'
import { useUi } from '../state/uiStore'

const tabEditor = vi.fn()
vi.mock('../mcp/mutate', () => ({ tabEditor: (...a: unknown[]) => tabEditor(...a) }))

const { openHit } = await import('./SearchPanel')

beforeEach(() => useUi.setState({ toasts: [] }))

test('a hit whose tab cannot be opened shows the error instead of only logging it', async () => {
  tabEditor.mockRejectedValue({ code: 'not_found', message: 'That tab is not in the current inkboard' })
  await openHit({ kind: 'tab', path: 'tabs/a.board.json', tabId: 'gone', shapeId: null, title: 'A', snippet: 'A' })
  expect(useUi.getState().toasts.map((t) => t.text)).toEqual(['That tab is not in the current inkboard'])
})
