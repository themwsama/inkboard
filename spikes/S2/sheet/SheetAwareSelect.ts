import { SelectTool, type TLPointerEventInfo } from 'tldraw'
import { getSheetAt, isInWritingRect } from './geometry'
import type { SheetShape } from './types'

type Constructor<T> = abstract new (...args: any[]) => T
const children = SelectTool.children()
const BaseIdle = children.find((c) => c.id === 'idle')!
const BaseEditing = children.find((c) => c.id === 'editing_shape')!

/** Starts editing a sheet and asks its SheetEditor to put the caret at the screen point. */
function enterSheetEditing(tool: InstanceType<Constructor<any>>, sheet: SheetShape, info: TLPointerEventInfo) {
  const editor = tool.editor
  editor.markHistoryStoppingPoint('edit sheet')
  editor.select(sheet.id)
  editor.setEditingShape(sheet.id)
  editor.emit('place-caret', { shapeId: sheet.id, point: { x: info.point.x, y: info.point.y } })
  tool.parent.transition('editing_shape', info)
}

function hitOverlay(tool: any) {
  const p = tool.editor.inputs.getCurrentPagePoint()
  return tool.editor.overlays.getOverlayAtPoint(p, tool.editor.getHitTestMargin())
}

class SheetAwareIdle extends (BaseIdle as any) {
  onPointerDown(info: TLPointerEventInfo) {
    if ((info.target === 'canvas' || info.target === 'shape') && info.button === 0 && !hitOverlay(this)) {
      const p = this.editor.inputs.getCurrentPagePoint()
      const sheet = getSheetAt(this.editor, p)
      if (sheet && isInWritingRect(this.editor, sheet, p) && !info.shiftKey) {
        enterSheetEditing(this, sheet, info)
        return
      }
    }
    super.onPointerDown(info)
  }
}

class SheetAwareEditingShape extends (BaseEditing as any) {
  onPointerDown(info: TLPointerEventInfo) {
    if ((info.target === 'canvas' || info.target === 'shape') && info.button === 0 && !hitOverlay(this)) {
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
    super.onPointerDown(info)
  }
}

export class InkSelectTool extends SelectTool {
  static override children() {
    return children.map((c) =>
      c.id === 'idle' ? (SheetAwareIdle as any) : c.id === 'editing_shape' ? (SheetAwareEditingShape as any) : c,
    )
  }
}
