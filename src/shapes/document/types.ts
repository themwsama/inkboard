import type { TLShape } from 'tldraw'
import type { FileRef } from '../../files/refs'

export const DOCUMENT_KINDS = ['pdf', 'docx'] as const
export type DocumentKind = (typeof DOCUMENT_KINDS)[number]

/** Paged shows one page with arrows; scroll stacks the pages in the item (07 §6). */
export const DOCUMENT_MODES = ['paged', 'scroll'] as const
export type DocumentMode = (typeof DOCUMENT_MODES)[number]

export interface DocumentProps {
  w: number
  h: number
  kind: DocumentKind
  /** Display name at the time it was added. */
  name: string
  ref: FileRef
  /** Bytes, last known. */
  size: number
  textPath?: string
  mode: DocumentMode
  /** The page shown, from 1. */
  page: number
}

declare module 'tldraw' {
  export interface TLGlobalShapePropsMap {
    document: DocumentProps
  }
}

export type DocumentShape = TLShape<'document'>
