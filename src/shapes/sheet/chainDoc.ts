// A chain's text as one document (07 §7, Export as Word): sheets in order, with blocks that overflow
// split across two sheets joined back into one.
import type { JSONContent } from '@tiptap/core'
import { canRejoin, continuedDepth, withContinued } from './overflow'
import { isEmptyDoc } from './types'

/** Joins `b` onto the end of `a` at `depth`: at depth 1 the two textblocks become one. */
function joinAt(a: JSONContent, b: JSONContent, depth: number): JSONContent {
  if (depth <= 1) return { ...a, content: [...(a.content ?? []), ...(b.content ?? [])] }
  const aKids = a.content ?? []
  const [bFirst, ...bRest] = b.content ?? []
  const last = aKids[aKids.length - 1]
  return { ...a, content: [...aKids.slice(0, -1), joinAt(last, bFirst, depth - 1), ...bRest] }
}

export function chainDoc(docs: JSONContent[]): JSONContent {
  const content = docs.reduce<JSONContent[]>((out, doc) => {
    if (isEmptyDoc(doc)) return out
    const [first, ...rest] = doc.content ?? []
    const depth = first ? continuedDepth(first) : 0
    const last = out[out.length - 1]
    if (first && depth > 0 && canRejoin(last, first, depth)) {
      return [...out.slice(0, -1), joinAt(last, withContinued(first, false), depth), ...rest]
    }
    return [...out, ...(first ? [withContinued(first, false)] : []), ...rest]
  }, [])
  return { type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] }
}
