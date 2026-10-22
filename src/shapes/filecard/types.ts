import type { TLShape } from 'tldraw'
import type { FileRef } from '../../files/refs'

export const FILECARD_KINDS = ['pdf', 'docx', 'other'] as const
export type FileCardKind = (typeof FILECARD_KINDS)[number]

export interface FileCardProps {
  w: number
  h: number
  kind: FileCardKind
  /** Display name at the time it was added. */
  name: string
  ref: FileRef
  /** Bytes, last known. */
  size: number
  textPath?: string
}

declare module 'tldraw' {
  export interface TLGlobalShapePropsMap {
    filecard: FileCardProps
  }
}

export type FileCardShape = TLShape<'filecard'>
