// A sheet's text: static HTML until the sheet comes near the view, then the live TipTap editor
// (Phase 6 perf pass). Mounting a TipTap editor for every sheet made a 2 MB tab take seconds to open;
// a sheet out of view needs no editor, because its stored doc is already flowed (04 §3.5).
import { getHTMLFromFragment, getSchema, type JSONContent } from '@tiptap/core'
import { Node as ProseMirrorNode, type Schema } from '@tiptap/pm/model'
import { useState } from 'react'
import { useEditor, useValue } from 'tldraw'
import { inkboardExtensions } from '../../richtext/extensions'
import { handoff, pendingCaret } from './registry'
import { SheetEditor } from './SheetEditor'
import type { SheetShape } from './types'

const htmlOf = new WeakMap<JSONContent, string>()
/** Built once: TipTap's generateHTML resolves every extension again on each call. */
let schema: Schema | null = null

/** The doc as TipTap would render it, cached per doc object (docs are immutable records). */
export function staticHtml(doc: JSONContent): string {
  let html = htmlOf.get(doc)
  if (html === undefined) {
    try {
      schema ??= getSchema(inkboardExtensions)
      html = getHTMLFromFragment(ProseMirrorNode.fromJSON(schema, doc).content, schema)
    } catch {
      html = ''
    }
    htmlOf.set(doc, html)
  }
  return html
}

export function SheetBody({ shape, live: startLive }: { shape: SheetShape; live: boolean }) {
  const editor = useEditor()
  const [live, setLive] = useState(startLive)
  const needed = useValue(
    'sheet near view',
    () => {
      if (live) return true
      if (editor.getEditingShapeId() === shape.id || pendingCaret.has(shape.id) || handoff.to === shape.id) return true
      const view = editor.getViewportPageBounds()
      const bounds = editor.getShapePageBounds(shape.id)
      // One view's size of margin each way, so a sheet is live before it scrolls in.
      return !!bounds && view.clone().expandBy(Math.max(view.w, view.h)).collides(bounds)
    },
    [editor, shape.id, live],
  )
  // Once live, a sheet stays live: unmounting would drop its editor state mid-session.
  if (needed && !live) setLive(true)
  if (live || needed) return <SheetEditor shape={shape} />
  return (
    <div className="ib-sheet-body" data-testid="sheet-writing" data-static="">
      <div className="tiptap ProseMirror" dangerouslySetInnerHTML={{ __html: staticHtml(shape.props.doc) }} />
    </div>
  )
}
