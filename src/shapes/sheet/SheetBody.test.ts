import { expect, test } from 'vitest'
import { staticHtml } from './SheetBody'

test('static sheet HTML matches the doc, is cached per doc, and drops unsafe links', () => {
  const doc = {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Notes <b>' }] },
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'safe', marks: [{ type: 'link', attrs: { href: 'https://example.com' } }] },
          { type: 'text', text: 'evil', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] },
        ],
      },
    ],
  }
  const html = staticHtml(doc)
  expect(html).toMatch(/<h1[^>]*>Notes &lt;b&gt;<\/h1>/)
  expect(html).toContain('href="https://example.com"')
  expect(html).not.toContain('javascript:')
  expect(staticHtml(doc)).toBe(html)
  expect(staticHtml({ type: 'nonsense' })).toBe('')
})
