import { HTMLContainer, Rectangle2d, ShapeUtil, T, type TLResizeInfo, resizeBox } from 'tldraw'
import { MIN_SHEET_W, PAGE_W } from './constants'
import { sheetHeight } from './geometry'
import { SheetEditor } from './SheetEditor'
import { EMPTY_DOC, type SheetShape } from './types'
import './sheet.css'

export class SheetShapeUtil extends ShapeUtil<SheetShape> {
  static override type = 'sheet' as const
  static override props = { w: T.number, doc: T.any, chainId: T.string, index: T.number }

  getDefaultProps(): SheetShape['props'] {
    return { w: PAGE_W, doc: EMPTY_DOC, chainId: 'c1', index: 0 }
  }
  override canEdit() {
    return true
  }
  override canResize() {
    return true
  }
  // Overflow measures sheet DOM, which tldraw hides (display: none) for culled shapes.
  override canCull() {
    return false
  }
  override isAspectRatioLocked() {
    return true
  }
  getGeometry(shape: SheetShape) {
    return new Rectangle2d({ width: shape.props.w, height: sheetHeight(shape.props.w), isFilled: true })
  }
  override onResize(shape: SheetShape, info: TLResizeInfo<SheetShape>) {
    const r = resizeBox(shape as any, info as any) as any
    const w = Math.max(MIN_SHEET_W, r.props.w)
    return { ...r, props: { w } }
  }
  component(shape: SheetShape) {
    const scale = shape.props.w / PAGE_W
    return (
      <HTMLContainer style={{ pointerEvents: 'all' }}>
        <div className="paper" data-sheet-index={shape.props.index} style={{ transform: `scale(${scale})` }}>
          <SheetEditor shape={shape} />
          <div className="page-label">{shape.props.index + 1}</div>
        </div>
      </HTMLContainer>
    )
  }
  getIndicatorPath(shape: SheetShape) {
    const path = new Path2D()
    path.rect(0, 0, shape.props.w, sheetHeight(shape.props.w))
    return path
  }
}
