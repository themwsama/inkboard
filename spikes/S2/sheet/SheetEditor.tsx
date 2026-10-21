import { EditorContent, useEditor as useTipTap } from '@tiptap/react'
import { useLayoutEffect, useRef } from 'react'
import { useEditor, useValue, type VecLike } from 'tldraw'
import { inkboardExtensions } from '../richtext/extensions'
import { reflow } from './overflow'
import { handoff, pendingCaret, sheetEditors } from './registry'
import type { SheetShape } from './types'

let reflowing = false

function runReflow(editor: ReturnType<typeof useEditor>, id: SheetShape['id']) {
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
  const caretPoint = useRef<VecLike | null>(null)
  const lastDoc = useRef(JSON.stringify(shape.props.doc))

  const tt = useTipTap({
    extensions: inkboardExtensions,
    content: shape.props.doc,
    editable: false,
    immediatelyRender: true,
    shouldRerenderOnTransaction: false,
    enableCoreExtensions: { textDirection: false },
    editorProps: {
      handleKeyDown: (_view, event) => {
        if (handoff.from !== shape.id) return false
        if (event.metaKey || event.ctrlKey || event.isComposing) return true
        if (event.key.length === 1) handoff.buffer.push(event.key)
        else if (event.key === 'Enter') handoff.buffer.push('\n')
        return true
      },
    },
    onUpdate: ({ editor: t }) => {
      const doc = t.getJSON()
      lastDoc.current = JSON.stringify(doc)
      editor.updateShape({ id: shape.id, type: 'sheet', props: { doc } })
      runReflow(editor, shape.id)
    },
  })

  useLayoutEffect(() => {
    sheetEditors.set(shape.id, tt)
    const onCaret = (e: { shapeId: string; point: VecLike }) => {
      if (e.shapeId === shape.id) caretPoint.current = e.point
    }
    editor.on('place-caret', onCaret)
    runReflow(editor, shape.id) // a sheet created by overflow may itself overflow
    return () => {
      editor.off('place-caret', onCaret)
      if (sheetEditors.get(shape.id) === tt) sheetEditors.delete(shape.id)
    }
  }, [editor, tt, shape.id])

  // Doc changed from outside (re-flow from a neighbour, undo, MCP): load it, then re-flow.
  useLayoutEffect(() => {
    const json = JSON.stringify(shape.props.doc)
    lastDoc.current = json
    if (json === JSON.stringify(tt.getJSON())) return
    tt.commands.setContent(shape.props.doc, { emitUpdate: false })
    applyPendingCaret()
    runReflow(editor, shape.id)
  }, [shape.props.doc])

  function applyPendingCaret() {
    const pos = pendingCaret.get(shape.id)
    if (pos === undefined || !isEditing) return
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
      const { from, to } = view.state.selection
      const insert = () => view.state.tr.insertText(k, from, to)
      if (!view.someProp('handleTextInput', (f) => f(view, from, to, k, insert))) view.dispatch(insert())
    }
    if (from && editor.getEditingShapeId() !== from) sheetEditors.get(from)?.setEditable(false, false)
  }

  // The pointerdown's default mousedown action can focus the tldraw container after we
  // focused ProseMirror; while this sheet is editing, hand focus straight back.
  useLayoutEffect(() => {
    if (!isEditing) return
    const container = editor.getContainer()
    const onFocusIn = (e: FocusEvent) => {
      if (e.target === container && editor.getEditingShapeId() === shape.id) tt.view.focus()
    }
    container.addEventListener('focusin', onFocusIn)
    return () => container.removeEventListener('focusin', onFocusIn)
  }, [isEditing])

  useLayoutEffect(() => {
    if (!(handoff.from === shape.id && !isEditing)) tt.setEditable(isEditing, false)
    if (!isEditing) {
      if (editor.getRichTextEditor() === tt) editor.setRichTextEditor(null)
      return
    }
    editor.setRichTextEditor(tt)
    const pt = caretPoint.current
    caretPoint.current = null
    if (pendingCaret.has(shape.id)) return applyPendingCaret()
    if (tt.isFocused) return // the select tool already placed the caret on pointer down
    const pos = pt ? tt.view.posAtCoords({ left: pt.x, top: pt.y })?.pos : undefined
    tt.commands.setTextSelection(pos ?? tt.state.doc.content.size)
    tt.view.focus()
  }, [isEditing])

  return (
    <div
      className="sheet-writing"
      data-testid="sheet-writing"
      onPointerDownCapture={isEditing ? (e) => e.stopPropagation() : undefined}
    >
      <EditorContent editor={tt} />
    </div>
  )
}
