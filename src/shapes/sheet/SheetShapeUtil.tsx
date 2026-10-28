import { useState } from 'react'
import { HTMLContainer, Rectangle2d, ShapeUtil, T, Vec, type TLResizeInfo } from 'tldraw'
import { PAGE_W } from '../../app/constants'
import { clampResizeInfo, RESIZE_POLICIES } from '../../canvas/resizePolicy'
import { cx } from '../../ui/cx'
import { freshSheets } from './chain'
import { sheetHeight } from './geometry'
import { SheetBody } from './SheetBody'
import { sheetToSvg } from './sheetSvg'
import { EMPTY_DOC, SHEET_FONTS, type SheetShape } from './types'
import './sheet.css'

export class SheetShapeUtil extends ShapeUtil<SheetShape> {
  static override type = 'sheet' as const
  static override props = {
    w: T.number,
    doc: T.any,
    chainId: T.string,
    index: T.number,
    font: T.literalEnum(...SHEET_FONTS),
    caption: T.optional(T.string),
  }

  getDefaultProps(): SheetShape['props'] {
    return { w: PAGE_W, doc: EMPTY_DOC, chainId: 'c1', index: 0, font: 'sans' }
  }

  override canEdit() {
    return true
  }

  override canResize() {
    return true
  }

  // Overflow measures sheet DOM, which tldraw hides (display: none) for culled shapes (S2).
  override canCull() {
    return false
  }

  override isAspectRatioLocked() {
    return true
  }

  getGeometry(shape: SheetShape) {
    return new Rectangle2d({ width: shape.props.w, height: sheetHeight(shape.props.w), isFilled: true })
  }

  override onResize(_shape: SheetShape, info: TLResizeInfo<SheetShape>) {
    const { scaleX, scaleY, newPoint, initialShape } = clampResizeInfo(info, RESIZE_POLICIES.sheet)
    const w = initialShape.props.w * Math.abs(scaleX)
    // A drag past the opposite corner keeps the sheet upright: shift it instead of flipping.
    const dx = scaleX < 0 ? -w : 0
    const dy = scaleY < 0 ? -sheetHeight(w) : 0
    const offset = Vec.FromAngle(initialShape.rotation)
      .mul(dx)
      .add(Vec.FromAngle(initialShape.rotation + Math.PI / 2).mul(dy))
    return { x: newPoint.x + offset.x, y: newPoint.y + offset.y, props: { w } }
  }

  component(shape: SheetShape) {
    return <SheetFrame shape={shape} />
  }

  getIndicatorPath(shape: SheetShape) {
    const path = new Path2D()
    path.rect(0, 0, shape.props.w, sheetHeight(shape.props.w))
    return path
  }

  override toSvg(shape: SheetShape) {
    return sheetToSvg(shape)
  }
}

function SheetFrame({ shape }: { shape: SheetShape }) {
  // Only sheets the user just added drop in; loaded and re-mounted sheets appear in place.
  const [isNew] = useState(() => freshSheets.delete(shape.id))
  const scale = shape.props.w / PAGE_W
  return (
    <HTMLContainer className={cx('ib-sheet-frame', isNew && 'is-new')} style={{ pointerEvents: 'all' }}>
      {shape.props.caption && <div className="ib-sheet-caption">{shape.props.caption}</div>}
      <div
        className={cx('ib-sheet', `ib-sheet-${shape.props.font}`, 'has-margin')}
        data-testid="sheet"
        data-shape-id={shape.id}
        data-sheet-index={shape.props.index}
        style={{ transform: `scale(${scale})` }}
      >
        <SheetBody shape={shape} live={isNew} />
        <div className="ib-sheet-page">Letter · {shape.props.index + 1}</div>
      </div>
    </HTMLContainer>
  )
}
