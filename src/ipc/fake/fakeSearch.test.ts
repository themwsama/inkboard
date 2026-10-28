import { expect, test } from 'vitest'
import type { BoardFile } from '../types'
import { searchBoards } from './fakeSearch'

const rich = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })

test('tab titles come first, then items in reading order', () => {
  const tabs = [{ id: 't1', title: 'Entropy notes', file: 'tabs/a.board.json' }]
  const board = {
    version: 1,
    tabId: 't1',
    rev: 1,
    savedAt: '',
    tldraw: {
      schema: {},
      store: {
        'shape:b': {
          typeName: 'shape',
          id: 'shape:b',
          type: 'geo',
          x: 0,
          y: 90,
          props: { richText: rich('entropy b') },
        },
        'shape:a': { typeName: 'shape', id: 'shape:a', type: 'sheet', x: 0, y: 10, props: { doc: rich('entropy a') } },
        'page:p': { typeName: 'page', id: 'page:p' },
      },
    },
  } as BoardFile
  const hits = searchBoards(tabs, new Map([['t1', board]]), 'entropy')
  expect(hits.map((h) => [h.kind, h.shapeId])).toEqual([
    ['tab', null],
    ['shape', 'shape:a'],
    ['shape', 'shape:b'],
  ])
  expect(searchBoards(tabs, new Map(), 'notes')).toHaveLength(1)
})
