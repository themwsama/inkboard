// What a Word document maps to on lined sheets (07 §7): the shared vocabulary of the reader and writer.
import type { JSONContent } from '@tiptap/core'
import { BODY_FONT_PX, DOCX_BODY_HALF_POINTS } from '../../app/constants'
import type { SheetFont } from '../../shapes/sheet/types'

/** Parts of a Word file sheets cannot show. Each is named once in the notice after "Edit as sheets". */
export const LEFT_OUT = {
  tables: 'tables became paragraphs',
  pictures: 'pictures left out',
  notes: 'footnotes left out',
  comments: 'comments left out',
  headers: 'headers and footers left out',
  equations: 'equations left out',
  headings: 'smaller headings became Heading 2',
} as const
export type LeftOut = keyof typeof LEFT_OUT

export interface SheetsFromWord {
  doc: JSONContent
  font: SheetFont
  leftOut: LeftOut[]
}

/** The notice for what was left out, or null when everything mapped. */
export function leftOutNotice(leftOut: readonly LeftOut[]): string | null {
  return leftOut.length > 0 ? leftOut.map((k) => LEFT_OUT[k]).join(' · ') : null
}

/**
 * Font sizes are relative: the document's body size is sheet body text (no mark), and other sizes
 * scale with it. One half-point is under a pixel, so sheets → Word → sheets keeps every size.
 */
export const pxOfHalfPoints = (halfPoints: number, bodyHalfPoints: number) =>
  Math.round((BODY_FONT_PX * halfPoints) / bodyHalfPoints)

export const halfPointsOfPx = (px: number) => Math.round((DOCX_BODY_HALF_POINTS * px) / BODY_FONT_PX)

/** The Word font a sheet font is written as, chosen to exist in both Word and Google Docs. */
export const WORD_FONTS: Record<SheetFont, string> = { sans: 'Arial', serif: 'Georgia', hand: 'Caveat' }

const HAND = /caveat|marker|comic|hand|script|chalk|kalam|indie/i
const SERIF =
  /serif|times|georgia|garamond|cambria|palatino|baskerville|book|new york|merriweather|lora|minion|charter/i

/** The sheet font for a document's body font. */
export function sheetFontOf(name: string | null | undefined): SheetFont {
  if (!name) return 'sans'
  if (HAND.test(name)) return 'hand'
  return SERIF.test(name) && !/sans/i.test(name) ? 'serif' : 'sans'
}
