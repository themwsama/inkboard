import type { TLShape } from 'tldraw'
import type { JSONContent } from '@tiptap/core'

declare module 'tldraw' {
  export interface TLGlobalShapePropsMap {
    sheet: { w: number; doc: JSONContent; chainId: string; index: number }
  }
}

export type SheetShape = TLShape<'sheet'>

export const EMPTY_DOC: JSONContent = { type: 'doc', content: [{ type: 'paragraph' }] }
