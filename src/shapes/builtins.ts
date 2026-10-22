// tldraw's own shape utils with Inkboard's resize minimums (04 §10). Same types, so they replace the defaults.
import {
  ArrowShapeUtil,
  DrawShapeUtil,
  GeoShapeUtil,
  ImageShapeUtil,
  TextShapeUtil,
  type TLArrowShape,
  type TLDrawShape,
  type TLGeoShape,
  type TLImageShape,
  type TLResizeInfo,
  type TLTextShape,
} from 'tldraw'
import { clampResizeInfo, RESIZE_POLICIES } from '../canvas/resizePolicy'

export class InkTextShapeUtil extends TextShapeUtil {
  override onResize(shape: TLTextShape, info: TLResizeInfo<TLTextShape>) {
    return super.onResize(shape, clampResizeInfo(info, RESIZE_POLICIES.text))
  }
}

export class InkGeoShapeUtil extends GeoShapeUtil {
  override onResize(shape: TLGeoShape, info: TLResizeInfo<TLGeoShape>) {
    return super.onResize(shape, clampResizeInfo(info, RESIZE_POLICIES.geo))
  }
}

export class InkArrowShapeUtil extends ArrowShapeUtil {
  override onResize(shape: TLArrowShape, info: TLResizeInfo<TLArrowShape>) {
    return super.onResize(shape, clampResizeInfo(info, RESIZE_POLICIES.arrow))
  }
}

export class InkDrawShapeUtil extends DrawShapeUtil {
  override onResize(shape: TLDrawShape, info: TLResizeInfo<TLDrawShape>) {
    return super.onResize(shape, clampResizeInfo(info, RESIZE_POLICIES.draw))
  }
}

export class InkImageShapeUtil extends ImageShapeUtil {
  override onResize(shape: TLImageShape, info: TLResizeInfo<TLImageShape>) {
    return super.onResize(shape, clampResizeInfo(info, RESIZE_POLICIES.image))
  }
}
