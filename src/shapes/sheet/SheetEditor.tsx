// The TipTap editor inside a sheet: read-only until the sheet is the editing shape (04 §3.2).
import { EditorContent, useEditor as useTipTap } from '@tiptap/react'
import { useLayoutEffect, useRef } from 'react'
import { useEditor, useValue, type Editor } from 'tldraw'
import { TYPING_IDLE_MS } from '../../app/constants'
import { inkboardExtensions } from '../../richtext/extensions'
import { ENABLED_INPUT_RULES } from '../../richtext/docsInputRules'
import { openLinkAt } from '../../richtext/links'
import { reflow } from './overflow'
import { caretPoints, handoff, pendingCaret, sheetEditors } from './registry'
import type { SheetShape } from './types'

let reflowing = false

function runReflow(editor: Editor, id: SheetShape['id']) {
  if (reflowing) return
  reflowing = true
  try {
    reflow(editor, id)
  } finally {
    reflowing = false
  }
}

export function SheetEditor({ shape }: { shape: SheetShape }) {
  const editor = useEditor()
  const isEditing = useValue('sheet editing', () => editor.getEditingShapeId() === shape.id, [editor, shape.id])
  const lastTypedAt = useRef(0)

  const tt = useTipTap({
    extensions: inkboardExtensions,
    content: shape.props.doc,
    editable: false,
    immediatelyRender: true,
    shouldRerenderOnTransaction: false,
    enableInputRules: ENABLED_INPUT_RULES,
    enableCoreExtensions: { textDirection: false },
    editorProps: {
      handleKeyDown: (_view, event) => {
        if (handoff.from !== shape.id) return false
        if (event.metaKey || event.ctrlKey || event.isComposing) return true
        if (event.key.length === 1) handoff.buffer.push(event.key)
        else if (event.key === 'Enter') handoff.buffer.push('\n')
        return true
      },
      handleClick: (view, pos, event) => openLinkAt(view, pos, event),
    },
    onUpdate: ({ editor: t }) => {
      // One undo step per typing burst: a new burst starts after 1 s idle (04 §3.2 step 5).
      const now = performance.now()
      if (now - lastTypedAt.current > TYPING_IDLE_MS) editor.markHistoryStoppingPoint('typing')
      lastTypedAt.current = now
      editor.updateShape({ id: shape.id, type: 'sheet', props: { doc: t.getJSON() } })
      runReflow(editor, shape.id)
    },
    onBlur: () => {
      lastTypedAt.current = 0
    },
  })

  useLayoutEffect(() => {
    sheetEditors.set(shape.id, tt)
    runReflow(editor, shape.id) // a sheet created by overflow may itself overflow
    return () => {
      if (sheetEditors.get(shape.id) === tt) sheetEditors.delete(shape.id)
    }
  }, [editor, tt, shape.id])

  // Doc changed from outside (re-flow from a neighbour, undo, a file change): load it, then re-flow.
  useLayoutEffect(() => {
    if (JSON.stringify(shape.props.doc) === JSON.stringify(tt.getJSON())) return
    tt.commands.setContent(shape.props.doc, { emitUpdate: false })
    applyPendingCaret()
    runReflow(editor, shape.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shape.props.doc])

  function applyPendingCaret() {
    const pos = pendingCaret.get(shape.id)
    if (pos === undefined || editor.getEditingShapeId() !== shape.id) return
    pendingCaret.delete(shape.id)
    tt.setEditable(true, false)
    // TipTap's focus() command defers view.focus() to the next frame; focus now so no key lands on <body>.
    tt.commands.setTextSelection(Math.min(pos, tt.state.doc.content.size))
    tt.view.focus()
    if (handoff.to === shape.id) replayHandoff()
  }

  function replayHandoff() {
    const from = handoff.from
    const keys = handoff.buffer
    handoff.from = handoff.to = null
    handoff.buffer = []
    // Replay through handleTextInput so input rules ("# ", "- ", "[] ") still fire.
    const { view } = tt
    for (const k of keys) {
      if (k === '\n') {
        tt.commands.enter()
        continue
      }
      const { from: a, to: b } = view.state.selection
      const insert = () => view.state.tr.insertText(k, a, b)
      if (!view.someProp('handleTextInput', (f) => f(view, a, b, k, insert))) view.dispatch(insert())
    }
    if (from && editor.getEditingShapeId() !== from) sheetEditors.get(from)?.setEditable(false, false)
  }

  // The pointerdown's default mousedown action can focus the tldraw container after ProseMirror got
  // focus; while this sheet is editing, hand focus straight back (S1).
  useLayoutEffect(() => {
    if (!isEditing) return
    const container = editor.getContainer()
    const onFocusIn = (e: FocusEvent) => {
      if (e.target === container && editor.getEditingShapeId() === shape.id) tt.view.focus()
    }
    container.addEventListener('focusin', onFocusIn)
    return () => container.removeEventListener('focusin', onFocusIn)
  }, [editor, isEditing, shape.id, tt])

  useLayoutEffect(() => {
    if (!(handoff.from === shape.id && !isEditing)) tt.setEditable(isEditing, false)
    if (!isEditing) {
      if (editor.getRichTextEditor() === tt) editor.setRichTextEditor(null)
      tt.commands.setTextSelection(0)
      return
    }
    editor.setRichTextEditor(tt)
    const pt = caretPoints.get(shape.id)
    caretPoints.delete(shape.id)
    if (pendingCaret.has(shape.id)) return applyPendingCaret()
    if (tt.isFocused) return // the select tool already placed the caret on pointer down
    const pos = pt ? tt.view.posAtCoords({ left: pt.x, top: pt.y })?.pos : undefined
    tt.commands.setTextSelection(pos ?? tt.state.doc.content.size)
    tt.view.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEditing])

  return (
    <div
      className="ib-sheet-body"
      data-testid="sheet-writing"
      onPointerDownCapture={isEditing ? (e) => e.stopPropagation() : undefined}
    >
      <EditorContent editor={tt} />
    </div>
  )
}
