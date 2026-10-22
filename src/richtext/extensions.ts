// Rich text shared by sheets and tldraw text shapes (04 §3.3).
import type { Extensions } from '@tiptap/core'
import { Highlight } from '@tiptap/extension-highlight'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { TextAlign } from '@tiptap/extension-text-align'
import { Color, FontSize, TextStyle } from '@tiptap/extension-text-style'
import { StarterKit } from '@tiptap/starter-kit'
import { tipTapDefaultExtensions } from 'tldraw'
import { Continuation } from './continuation'
import { DocsInputRules } from './docsInputRules'
import { DocsKeymap } from './docsKeymap'

export const HIGHLIGHTS = ['yellow', 'green', 'blue', 'pink'] as const
export type HighlightName = (typeof HIGHLIGHTS)[number]

/** Stored marks name a design token, never a color value (design-system/IMPLEMENTATION.md §1). */
export const inkVar = (ink: string) => `var(--ink-${ink})`
export const highlightVar = (hl: string) => `var(--hl-${hl})`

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
  FontSize,
  Color,
  Highlight.configure({ multicolor: true }),
  TaskList,
  TaskItem.configure({ nested: true }),
  TextAlign.configure({ types: ['heading', 'paragraph'] }),
  Continuation,
  DocsInputRules,
  DocsKeymap,
]
