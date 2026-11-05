import type { JSONContent } from '@tiptap/core'
import { afterEach, expect, test } from 'vitest'
import { sheetEditor } from '../test/tiptap'

let editor: ReturnType<typeof sheetEditor> | undefined
afterEach(() => editor?.destroy())

const doc = (marks: NonNullable<JSONContent['marks']>): JSONContent => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x', marks }] }],
})

test('a crafted color, highlight or size in a stored doc never reaches style', () => {
  editor = sheetEditor(
    doc([
      { type: 'textStyle', attrs: { color: 'red; background:url(x)', fontSize: '20px; background:url(y)' } },
      { type: 'highlight', attrs: { color: 'red; background:url(z)' } },
    ]),
  )
  const html = editor.getHTML()
  expect(html).not.toContain('url(')
  expect(html).not.toContain('red')
})

test('crafted values pasted as HTML are dropped too', () => {
  editor = sheetEditor('<p><span style="color: crimson">a</span><mark data-color="red; x:y">b</mark></p>')
  const html = editor.getHTML()
  expect(html).not.toContain('crimson')
  expect(html).not.toContain('red')
})

test('a stored value that is valid CSS but not a design token is dropped', () => {
  editor = sheetEditor(
    doc([
      { type: 'textStyle', attrs: { color: 'crimson', fontSize: '2em' } },
      { type: 'highlight', attrs: { color: 'crimson' } },
    ]),
  )
  const html = editor.getHTML()
  expect(html).not.toContain('crimson')
  expect(html).not.toContain('2em')
})

test('the values the app writes survive', () => {
  editor = sheetEditor(
    doc([
      { type: 'textStyle', attrs: { color: 'var(--ink-red)', fontSize: '20px' } },
      { type: 'highlight', attrs: { color: 'var(--hl-yellow)' } },
    ]),
  )
  const html = editor.getHTML()
  expect(html).toContain('color: var(--ink-red)')
  expect(html).toContain('font-size: 20px')
  expect(html).toContain('background-color: var(--hl-yellow)')
})
