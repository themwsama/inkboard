import type { JSONContent } from '@tiptap/core'
import { describe, expect, test } from 'vitest'
import { PAGE_H, PAGE_W } from '../../app/constants'
import { chainGap, sheetHeight } from './geometry'
import { canRejoin, continuedDepth, withContinued } from './overflow'
import { EMPTY_DOC, isEmptyDoc } from './types'

const p = (t: string, continued?: boolean): JSONContent => ({
  type: 'paragraph',
  attrs: continued === undefined ? undefined : { continued },
  content: [{ type: 'text', text: t }],
})
const li = (...content: JSONContent[]): JSONContent => ({ type: 'listItem', content })
const ul = (...content: JSONContent[]): JSONContent => ({ type: 'bulletList', content })

describe('continuation marks', () => {
  test('withContinued marks the first textblock, however deep', () => {
    const block = withContinued(ul(li(p('a')), li(p('b'))), true)
    expect(block.content![0].content![0].attrs!.continued).toBe(true)
    expect(block.content![1].content![0].attrs).toBeUndefined()
  })

  test('withContinued does not change its input', () => {
    const block = p('a')
    withContinued(block, true)
    expect(block.attrs).toBeUndefined()
  })

  test('continuedDepth is the depth of a continued first textblock, else 0', () => {
    expect(continuedDepth(p('a', true))).toBe(1)
    expect(continuedDepth(ul(li(p('a', true))))).toBe(3)
    expect(continuedDepth(p('a', false))).toBe(0)
    expect(continuedDepth(ul(li(p('a'))))).toBe(0)
  })

  test('canRejoin needs the same node types along the join edge', () => {
    const tail = ul(li(p('x')), li(p('end of page')))
    expect(canRejoin(tail, ul(li(p('rest', true))), 3)).toBe(true)
    expect(canRejoin(p('x'), ul(li(p('rest', true))), 3)).toBe(false)
    expect(canRejoin(undefined, p('rest', true), 1)).toBe(false)
  })
})

describe('sheet geometry', () => {
  test('a sheet keeps the Letter ratio at any width', () => {
    expect(sheetHeight(PAGE_W)).toBe(PAGE_H)
    expect(sheetHeight(PAGE_W / 2)).toBe(PAGE_H / 2)
  })

  test('the chain gap scales with the sheet', () => {
    expect(chainGap(PAGE_W)).toBe(40)
    expect(chainGap(PAGE_W / 2)).toBe(20)
  })

  test('an empty doc is one empty paragraph', () => {
    expect(isEmptyDoc(EMPTY_DOC)).toBe(true)
    expect(isEmptyDoc({ type: 'doc', content: [p('x')] })).toBe(false)
  })
})
