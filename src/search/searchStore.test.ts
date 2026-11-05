import { beforeEach, expect, test, vi } from 'vitest'
import { core } from '../ipc/commands'
import { useSearch } from './searchStore'

beforeEach(() =>
  useSearch.setState({
    findOpen: false,
    panelOpen: false,
    panelQuery: '',
    hits: [],
    hitsFor: '',
    forWorkspace: null,
    error: null,
  }),
)

test('find and the panel exclude each other, and stepping wraps around', () => {
  useSearch.getState().openFind()
  useSearch.getState().openPanel()
  expect(useSearch.getState()).toMatchObject({ findOpen: false, panelOpen: true })
  useSearch.getState().openFind()
  expect(useSearch.getState()).toMatchObject({ findOpen: true, panelOpen: false })
  useSearch.getState().setFindQuery('x')
  useSearch.getState().step(-1, 3)
  expect(useSearch.getState().findIndex).toBe(2)
  useSearch.getState().step(1, 3)
  expect(useSearch.getState().findIndex).toBe(0)
  useSearch.getState().step(1, 0)
  expect(useSearch.getState().findIndex).toBe(0)
  useSearch.getState().closeFind()
  useSearch.getState().closePanel()
  expect(useSearch.getState()).toMatchObject({ findOpen: false, panelOpen: false })
})

test('a late answer to an older query is dropped, and errors show', async () => {
  const hit = { kind: 'tab' as const, path: 'tabs/a.board.json', tabId: 't', shapeId: null, title: 'A', snippet: 'A' }
  let first!: (v: (typeof hit)[]) => void
  const spy = vi.spyOn(core, 'search')
  spy.mockReturnValueOnce(new Promise((r) => (first = r)))
  spy.mockResolvedValueOnce([hit])
  const slow = useSearch.getState().setPanelQuery('w', 'old')
  await useSearch.getState().setPanelQuery('w', 'new')
  first([])
  await slow
  expect(useSearch.getState()).toMatchObject({ hits: [hit], hitsFor: 'new' })
  spy.mockRejectedValueOnce({ code: 'search', message: 'The search index failed' })
  await useSearch.getState().setPanelQuery('w', 'broken')
  expect(useSearch.getState()).toMatchObject({ hits: [], error: 'The search index failed' })
  await useSearch.getState().setPanelQuery('w', '  ')
  expect(useSearch.getState()).toMatchObject({ hits: [], error: null })
})

test('the query and hits are cleared when another inkboard opens, and a late answer from the old one is dropped', async () => {
  const hit = { kind: 'tab' as const, path: 'tabs/a.board.json', tabId: 't', shapeId: null, title: 'A', snippet: 'A' }
  const spy = vi.spyOn(core, 'search')
  spy.mockResolvedValueOnce([hit])
  await useSearch.getState().setPanelQuery('w1', 'entropy')
  useSearch.getState().syncWorkspace('w1')
  expect(useSearch.getState()).toMatchObject({ panelQuery: 'entropy', hits: [hit] })
  useSearch.getState().syncWorkspace('w2')
  expect(useSearch.getState()).toMatchObject({ panelQuery: '', hits: [], hitsFor: '', forWorkspace: 'w2' })

  let late!: (v: (typeof hit)[]) => void
  spy.mockReturnValueOnce(new Promise((r) => (late = r)))
  const pending = useSearch.getState().setPanelQuery('w2', 'entropy')
  useSearch.getState().syncWorkspace('w3')
  late([hit])
  await pending
  expect(useSearch.getState().hits).toEqual([])
})
