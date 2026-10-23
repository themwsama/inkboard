// The inks and highlights a Word file is mapped to and from (07 §7). Their values are read from the
// design tokens at run time, so a palette change never needs a code change here.
import { INKS, token, type Ink } from '../../canvas/palette'
import { HIGHLIGHTS, type HighlightName } from '../../richtext/extensions'

export interface DocxPalette {
  /** `RRGGBB` per ink. */
  inks: Record<Ink, string>
  highlights: Record<HighlightName, string>
}

/** `#rgb`, `#rrggbb` or `rrggbb` → `RRGGBB`; null for anything else (`auto`, names). */
export function hex6(value: string | null | undefined): string | null {
  const v = (value ?? '').trim().replace(/^#/, '')
  if (/^[0-9a-f]{6}$/i.test(v)) return v.toUpperCase()
  if (/^[0-9a-f]{3}$/i.test(v))
    return [...v]
      .map((c) => c + c)
      .join('')
      .toUpperCase()
  return null
}

export function paletteFromTokens(root?: Element): DocxPalette {
  const read = (name: string) => hex6(token(name, root)) ?? '000000'
  return {
    inks: Object.fromEntries(INKS.map((ink) => [ink, read(`ink-${ink}`)])) as Record<Ink, string>,
    highlights: Object.fromEntries(HIGHLIGHTS.map((hl) => [hl, read(`hl-${hl}`)])) as Record<HighlightName, string>,
  }
}

const rgb = (hex: string) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16))

function hueSat(hex: string): { hue: number; sat: number; light: number } {
  const [r, g, b] = rgb(hex).map((c) => c / 255)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const light = (max + min) / 2
  const d = max - min
  if (d === 0) return { hue: 0, sat: 0, light }
  const sat = d / (1 - Math.abs(2 * light - 1))
  const hue = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return { hue: hue * 60, sat, light }
}

const hueGap = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b))

/** Nearest of `options` by hue; colors with almost no hue (greys) match nothing. */
function nearestByHue<K extends string>(hex: string, options: Record<K, string>): K | null {
  const target = hueSat(hex)
  if (target.sat < 0.15) return null
  let best: K | null = null
  let bestGap = Infinity
  for (const [name, value] of Object.entries(options) as [K, string][]) {
    const option = hueSat(value)
    if (option.sat < 0.15) continue
    const gap = hueGap(target.hue, option.hue)
    if (gap < bestGap) [best, bestGap] = [name, gap]
  }
  return best
}

/** The ink for a Word text color: dark and grey text is plain ink (no mark), colors their nearest ink. */
export function inkOfColor(value: string | null, palette: DocxPalette): Ink | null {
  const hex = hex6(value)
  if (!hex) return null
  const exact = (Object.entries(palette.inks) as [Ink, string][]).find(([, v]) => v === hex)?.[0]
  if (exact) return exact === 'black' ? null : exact
  const { sat, light } = hueSat(hex)
  if (sat < 0.15 || light < 0.12) return null
  const { black: _black, ...colored } = palette.inks
  return nearestByHue(hex, colored)
}

/** Word's named highlight colors, as the nearest Inkboard highlight. */
const WORD_HIGHLIGHTS: Record<string, HighlightName> = {
  yellow: 'yellow',
  darkYellow: 'yellow',
  green: 'green',
  brightGreen: 'green',
  darkGreen: 'green',
  cyan: 'blue',
  turquoise: 'blue',
  blue: 'blue',
  darkBlue: 'blue',
  darkCyan: 'blue',
  magenta: 'pink',
  pink: 'pink',
  red: 'pink',
  darkMagenta: 'pink',
  darkRed: 'pink',
}

export function highlightOfName(name: string | null): HighlightName | null {
  return name ? (WORD_HIGHLIGHTS[name] ?? null) : null
}

/** A run's shading as a highlight: white, grey and automatic shading are not highlights. */
export function highlightOfFill(fill: string | null, palette: DocxPalette): HighlightName | null {
  const hex = hex6(fill)
  if (!hex || hex === 'FFFFFF') return null
  const exact = (Object.entries(palette.highlights) as [HighlightName, string][]).find(([, v]) => v === hex)?.[0]
  return exact ?? nearestByHue(hex, palette.highlights)
}
