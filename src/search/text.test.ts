import { expect, test } from 'vitest'
import { MARK_END, MARK_START } from '../ipc/types'
import { matches, richTextPlain, shapeText, snippet, snippetParts, words } from './text'

const doc = {
  type: 'doc',
  content: [
    { type: 'heading', content: [{ type: 'text', text: 'Héat' }] },
    {
      type: 'bulletList',
      content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'flows' }] }] }],
    },
  ],
}

test('rich text, shapes and files read as plain text', () => {
  expect(richTextPlain(doc)).toBe('Héat flows')
  expect(richTextPlain(null)).toBe('')
  expect(shapeText({ type: 'sheet', props: { doc } })).toBe('Héat flows')
  expect(shapeText({ type: 'geo', props: { richText: doc } })).toBe('Héat flows')
  expect(shapeText({ type: 'filecard', props: { name: 'slides.pdf' } })).toBe('slides.pdf')
  expect(shapeText({ type: 'document', props: {} })).toBe('')
})

test('every word must match, ignoring case and accents', () => {
  expect(words('  HEAT, flows! ')).toEqual(['heat', 'flows'])
  expect(matches('Héat flows', 'heat FLOW')).toBe(true)
  expect(matches('Héat flows', 'heat cold')).toBe(false)
  expect(matches('anything', '  ')).toBe(false)
})

test('snippets mark the matches and split back into parts', () => {
  const s = snippet('The second law says heat flows from hot to cold', 'heat cold', 10)
  expect(s.startsWith('…')).toBe(true)
  expect(s).toContain(`${MARK_START}heat${MARK_END}`)
  expect(snippetParts(`a ${MARK_START}b${MARK_END} c`)).toEqual([
    { text: 'a ', mark: false },
    { text: 'b', mark: true },
    { text: ' c', mark: false },
  ])
  expect(snippet('abc', 'zzz')).toBe('abc')
})
