import { StateNode } from 'tldraw'
import { createSheetAt } from './chain'

/** L, then click: places a lined sheet at the pointer and returns to Select (04 §2). */
export class SheetTool extends StateNode {
  static override id = 'sheet'

  override onEnter() {
    this.editor.setCursor({ type: 'cross', rotation: 0 })
  }

  override onPointerDown() {
    createSheetAt(this.editor, this.editor.inputs.getCurrentPagePoint())
    this.editor.setCurrentTool('select')
  }

  override onCancel() {
    this.editor.setCurrentTool('select')
  }
}
