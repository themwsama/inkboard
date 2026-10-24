import { describe, expect, test } from 'vitest'
import { parseInline, parseMarkdown } from './markdown'

describe('parseInline', () => {
  test('bold, italic, code and links', () => {
    expect(parseInline('a **b** *c* _d_ `e` [f](https://x.dev)')).toEqual([
      { type: 'text', text: 'a ' },
      { type: 'strong', text: 'b' },
      { type: 'text', text: ' ' },
      { type: 'em', text: 'c' },
      { type: 'text', text: ' ' },
      { type: 'em', text: 'd' },
      { type: 'text', text: ' ' },
      { type: 'code', text: 'e' },
      { type: 'text', text: ' ' },
      { type: 'link', text: 'f', href: 'https://x.dev' },
    ])
  })

  test('underscores and stars inside words stay text', () => {
    expect(parseInline('snake_case_name and 2*3*4')).toEqual([{ type: 'text', text: 'snake_case_name and 2*3*4' }])
  })

  test('markup inside code is literal', () => {
    expect(parseInline('`**x**`')).toEqual([{ type: 'code', text: '**x**' }])
  })
})

describe('parseMarkdown', () => {
  test('paragraphs, lists and code blocks', () => {
    const blocks = parseMarkdown('Hi\nthere\n\n- one\n- **two**\n1. first\n\n```\nlet a = 1\n```\nend')
    expect(blocks.map((b) => b.type)).toEqual(['p', 'ul', 'ol', 'code', 'p'])
    expect(blocks[0]).toEqual({ type: 'p', inlines: [{ type: 'text', text: 'Hi\nthere' }] })
    expect(blocks[1]).toEqual({
      type: 'ul',
      items: [[{ type: 'text', text: 'one' }], [{ type: 'strong', text: 'two' }]],
    })
    expect(blocks[3]).toEqual({ type: 'code', text: 'let a = 1' })
  })

  test('an unclosed fence while streaming holds the rest', () => {
    expect(parseMarkdown('Look:\n```\nline 1\nline 2')).toEqual([
      { type: 'p', inlines: [{ type: 'text', text: 'Look:' }] },
      { type: 'code', text: 'line 1\nline 2' },
    ])
  })

  test('empty text has no blocks', () => {
    expect(parseMarkdown('')).toEqual([])
    expect(parseMarkdown('\r\n\r\n')).toEqual([])
  })
})
