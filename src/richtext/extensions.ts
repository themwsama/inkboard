// Rich text shared by sheets and tldraw text shapes (04 §3.3).
import type { Extensions } from '@tiptap/core'
import { Highlight } from '@tiptap/extension-highlight'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { TextAlign } from '@tiptap/extension-text-align'
import { Color, FontSize, TextStyle } from '@tiptap/extension-text-style'
import { StarterKit } from '@tiptap/starter-kit'
import { tipTapDefaultExtensions } from 'tldraw'
import { INKS } from '../canvas/palette'
import { Continuation } from './continuation'
import { DocsInputRules } from './docsInputRules'
import { DocsKeymap } from './docsKeymap'

export const HIGHLIGHTS = ['yellow', 'green', 'blue', 'pink'] as const
export type HighlightName = (typeof HIGHLIGHTS)[number]

/** Stored marks name a design token, never a color value (design-system/IMPLEMENTATION.md §1). */
export const inkVar = (ink: string) => `var(--ink-${ink})`
export const highlightVar = (hl: string) => `var(--hl-${hl})`

/** What a stored mark may carry. A board file is untrusted input, and these values end up in `style`. */
const INK_VALUES: readonly string[] = INKS.map(inkVar)
const HIGHLIGHT_VALUES: readonly string[] = HIGHLIGHTS.map(highlightVar)
const FONT_SIZE = /^\d{1,3}(\.\d{1,2})?px$/

const safeInk = (v: unknown): string | null => (typeof v === 'string' && INK_VALUES.includes(v) ? v : null)
const safeHighlight = (v: unknown): string | null => (typeof v === 'string' && HIGHLIGHT_VALUES.includes(v) ? v : null)
const safeFontSize = (v: unknown): string | null => (typeof v === 'string' && FONT_SIZE.test(v) ? v : null)

type Attrs = Record<
  string,
  {
    default?: unknown
    parseHTML?: (el: HTMLElement) => unknown
    renderHTML?: (a: Record<string, unknown>) => Record<string, unknown> | null
  }
>

/** Keeps an attribute's own parse and render, but lets only `safe` values through either way. */
function constrain(attrs: Attrs, name: string, safe: (v: unknown) => string | null): Attrs {
  const attr = attrs[name]
  return {
    ...attrs,
    [name]: {
      ...attr,
      parseHTML: (el) => safe(attr.parseHTML?.(el)),
      renderHTML: (a) => (safe(a[name]) ? (attr.renderHTML?.(a) ?? {}) : {}),
    },
  }
}

const constrainGlobal = (parent: { attributes: unknown }[], name: string, safe: (v: unknown) => string | null) =>
  parent.map((g) => ({ ...g, attributes: constrain(g.attributes as Attrs, name, safe) }))

const SafeColor = Color.extend({
  addGlobalAttributes() {
    return constrainGlobal(this.parent?.() ?? [], 'color', safeInk) as never
  },
})

const SafeFontSize = FontSize.extend({
  addGlobalAttributes() {
    return constrainGlobal(this.parent?.() ?? [], 'fontSize', safeFontSize) as never
  },
})

const SafeHighlight = Highlight.extend({
  addAttributes() {
    return constrain((this.parent?.() ?? {}) as Attrs, 'color', safeHighlight)
  },
})

// tldraw's defaults minus the pieces Inkboard reconfigures (StarterKit, Highlight).
const tldrawKeep = tipTapDefaultExtensions.filter((e) => e.name !== 'starterKit' && e.name !== 'highlight')

export const inkboardExtensions: Extensions = [
  StarterKit.configure({
    blockquote: false,
    codeBlock: false,
    code: false,
    horizontalRule: false,
    undoRedo: false, // tldraw owns undo (04 §8)
    heading: { levels: [1, 2] },
    link: { openOnClick: false, autolink: true },
    // A trailing empty paragraph would leave a blank last line in text boxes and confuse overflow (S3).
    trailingNode: false,
  }),
  ...tldrawKeep,
  TextStyle,
  SafeFontSize,
  SafeColor,
  SafeHighlight.configure({ multicolor: true }),
  TaskList,
  TaskItem.configure({ nested: true }),
  TextAlign.configure({ types: ['heading', 'paragraph'] }),
  Continuation,
  DocsInputRules,
  DocsKeymap,
]
