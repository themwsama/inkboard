import type { JSONContent } from '@tiptap/core'
import type { TLShape } from 'tldraw'

export const SHEET_FONTS = ['sans', 'serif', 'hand'] as const
export type SheetFont = (typeof SHEET_FONTS)[number]

export interface SheetProps {
  w: number
  doc: JSONContent
  chainId: string
  index: number
  font: SheetFont
  caption?: string
}

declare module 'tldraw' {
  export interface TLGlobalShapePropsMap {
    sheet: SheetProps
  }
}

export type SheetShape = TLShape<'sheet'>

export const EMPTY_DOC: JSONContent = { type: 'doc', content: [{ type: 'paragraph' }] }

export function isEmptyDoc(doc: JSONContent): boolean {
  const c = doc.content ?? []
  return c.length === 0 || (c.length === 1 && c[0].type === 'paragraph' && !c[0].content?.length)
}
