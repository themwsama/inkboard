// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'
import type { SearchHit } from '../ipc/types'
import { useWorkspace } from '../state/workspaceStore'
import { useSearch } from './searchStore'
import { SearchPanel } from './SearchPanel'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | undefined
afterEach(() => {
  act(() => root?.unmount())
  vi.restoreAllMocks()
})

const video = (snippet: string): SearchHit => ({
  kind: 'video',
  path: '.inkboard/videos/v1/transcript.md',
  tabId: 't_a',
  shapeId: null,
  title: 'A talk',
  snippet,
})

test('two video hits on one tab render without duplicate-key warnings', () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  useSearch.setState({
    panelOpen: true,
    forWorkspace: 'w',
    panelQuery: 'talk',
    hitsFor: 'talk',
    hits: [video('one talk'), video('two talk')],
  })
  useWorkspace.setState({ manifest: { id: 'w', tabs: [{ id: 't_a', title: 'Notes' }] } as never })
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root?.render(<SearchPanel />))
  expect(document.querySelectorAll('.ib-result')).toHaveLength(2)
  expect(errors.mock.calls.flat().join(' ')).not.toMatch(/same key/)
})
