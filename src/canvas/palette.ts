// tldraw needs literal color values for canvas and SVG output. They are read from the design tokens at
// startup, so documents keep only color names and a palette change never touches stored data (04 §1).
import { reducedMotion } from '../app/motion'
import { DEFAULT_THEME, type TLDefaultColor, type TLTheme, type TLThemeColors, type TLThemes } from 'tldraw'

export const INKS = ['black', 'red', 'blue', 'green', 'orange'] as const
export type Ink = (typeof INKS)[number]
export const INK_LABELS: Record<Ink, string> = {
  black: 'Black',
  red: 'Red',
  blue: 'Blue',
  green: 'Green',
  orange: 'Orange',
}

export function token(name: string, root: Element = document.documentElement): string {
  return getComputedStyle(root).getPropertyValue(`--${name}`).trim()
}

function inkColor(base: TLDefaultColor, value: string): TLDefaultColor {
  if (!value) return base
  return {
    ...base,
    solid: value,
    fill: value,
    pattern: value,
    linedFill: value,
    frameStroke: value,
    frameText: value,
    noteText: value,
  }
}

function themeColors(base: TLThemeColors): TLThemeColors {
  const inks = Object.fromEntries(
    INKS.map((ink) => [ink, inkColor(base[ink] as TLDefaultColor, token(`ink-${ink}`))]),
  ) as Pick<TLThemeColors, Ink>
  const selection = token('selection')
  const selectionFill = token('selection-fill')
  return {
    ...base,
    ...inks,
    ...(selection ? { selectionStroke: selection, brushStroke: selection, snap: selection } : {}),
    ...(selectionFill ? { selectionFill, brushFill: selectionFill } : {}),
  }
}

/** Ink and selection colors from tokens. Paper is the same in both themes, so the inks are too. */
export function buildThemes(): Partial<TLThemes> {
  const theme: TLTheme = {
    ...DEFAULT_THEME,
    colors: { light: themeColors(DEFAULT_THEME.colors.light), dark: themeColors(DEFAULT_THEME.colors.light) },
  }
  return { default: theme }
}

/**
 * A duration token in ms. A motion duration is 0 when the user asks for reduced motion; a hold
 * (how long something stays, like the MCP highlight) is not motion and keeps its length.
 */
export function tokenMs(name: string, kind: 'motion' | 'hold' = 'motion'): number {
  if (kind === 'motion' && reducedMotion()) return 0
  const value = token(name)
  const n = parseFloat(value)
  if (Number.isNaN(n)) return 0
  return value.endsWith('ms') ? n : n * 1000
}
