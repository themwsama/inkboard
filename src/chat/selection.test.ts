import { expect, test } from 'vitest'
import { docText } from './selection'

test('docText joins paragraphs by line and inline text without gaps', () => {
  const doc = {
    type: 'doc',
    content: [
      { type: 'heading', content: [{ type: 'text', text: 'Ohm' }] },
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'V = ' },
          { type: 'text', text: 'IR', marks: [{ type: 'bold' }] },
        ],
      },
      { type: 'paragraph' },
    ],
  }
  expect(docText(doc)).toBe('Ohm\nV = IR')
})

test('docText ignores anything that is not a document', () => {
  expect(docText(null)).toBe('')
  expect(docText('text')).toBe('')
  expect(docText({ content: 'nope' })).toBe('')
})
