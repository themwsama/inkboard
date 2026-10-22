// Click-to-type on sheets (04 §3.2, S1): a SelectTool whose idle and editing states check sheets first.
import { SelectTool, type StateNode, type TLPointerEventInfo, type TLStateNodeConstructor } from 'tldraw'
import { getSheetAt, isInWritingRect } from './geometry'
import { caretPoints } from './registry'
import type { SheetShape } from './types'

const children = SelectTool.children()
const BaseIdle = children.find((c) => c.id === 'idle')!
const BaseEditing = children.find((c) => c.id === 'editing_shape')!

/** Starts editing a sheet; its SheetEditor puts the caret at the screen point. */
function enterSheetEditing(state: StateNode, sheet: SheetShape, info: TLPointerEventInfo) {
  const editor = state.editor
  editor.markHistoryStoppingPoint('edit sheet')
  caretPoints.set(sheet.id, { x: info.point.x, y: info.point.y })
  editor.select(sheet.id)
  editor.setEditingShape(sheet.id)
  state.parent.transition('editing_shape', info)
}

function hitsOverlay(state: StateNode): boolean {
  const editor = state.editor
  return !!editor.overlays.getOverlayAtPoint(editor.inputs.getCurrentPagePoint(), editor.getHitTestMargin())
}

function isPlainPress(state: StateNode, info: TLPointerEventInfo): boolean {
  return (info.target === 'canvas' || info.target === 'shape') && info.button === 0 && !hitsOverlay(state)
}

type PointerHandler = (info: TLPointerEventInfo) => void

class SheetAwareIdle extends (BaseIdle as unknown as typeof StateNode) {
  override onPointerDown(info: TLPointerEventInfo) {
    if (isPlainPress(this, info) && !info.shiftKey) {
      const p = this.editor.inputs.getCurrentPagePoint()
      const sheet = getSheetAt(this.editor, p)
      if (sheet && isInWritingRect(this.editor, sheet, p)) return enterSheetEditing(this, sheet, info)
    }
    ;(BaseIdle.prototype as unknown as { onPointerDown: PointerHandler }).onPointerDown.call(this, info)
  }
}

class SheetAwareEditingShape extends (BaseEditing as unknown as typeof StateNode) {
  override onPointerDown(info: TLPointerEventInfo) {
    if (isPlainPress(this, info)) {
      const p = this.editor.inputs.getCurrentPagePoint()
      const sheet = getSheetAt(this.editor, p)
      if (sheet) {
        if (isInWritingRect(this.editor, sheet, p)) {
          if (sheet.id !== this.editor.getEditingShapeId()) enterSheetEditing(this, sheet, info)
          return
        }
        // Margin press: stop editing and follow the normal select-and-drag path.
        this.editor.setEditingShape(null)
        this.parent.transition('pointing_shape', { ...info, target: 'shape', shape: sheet })
        return
      }
    }
    ;(BaseEditing.prototype as unknown as { onPointerDown: PointerHandler }).onPointerDown.call(this, info)
  }
}

export class InkSelectTool extends SelectTool {
  // SelectTool starts a reactor on enter and stops it only on exit, but Editor.dispose never exits the
  // tool. A cached tab store outlives its editor, so the reactor would keep every unmounted editor and
  // its DOM alive (09 §5.1 long editing session).
  override onEnter() {
    super.onEnter()
    const stop = this.reactor
    this.editor.disposables.add(() => stop?.())
  }

  static override children(): TLStateNodeConstructor[] {
    return children.map((c) =>
      c.id === 'idle'
        ? (SheetAwareIdle as unknown as TLStateNodeConstructor)
        : c.id === 'editing_shape'
          ? (SheetAwareEditingShape as unknown as TLStateNodeConstructor)
          : c,
    )
  }
}
