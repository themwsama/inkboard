// A linked PDF or Word document shown as its pages (04 §4, 07 §6). Double-click opens it in its
// macOS app; a missing file shows the placeholder (04 §11). The file is only ever read.
import { HTMLContainer, Rectangle2d, resizeBox, ShapeUtil, T, type TLResizeInfo } from 'tldraw'
import { DOCUMENT_H, DOCUMENT_W, MAX_LINKED_BYTES } from '../../app/constants'
import { clampResizeInfo, RESIZE_POLICIES } from '../../canvas/resizePolicy'
import { openFile } from '../../files/fileActions'
import { isGone, useFileEntry } from '../../files/linkStatusStore'
import { parseRef } from '../../files/refs'
import { Icon } from '../../ui/Icon'
import { MissingFilePlaceholder } from '../missing/MissingFilePlaceholder'
import { DocumentView } from './DocumentView'
import { DOCUMENT_KINDS, DOCUMENT_MODES, type DocumentShape } from './types'
import './document.css'

const refValidator = T.object({
  type: T.literalEnum('link', 'asset'),
  linkId: T.optional(T.string),
  path: T.optional(T.string),
})

export class DocumentShapeUtil extends ShapeUtil<DocumentShape> {
  static override type = 'document' as const
  static override props = {
    w: T.nonZeroNumber,
    h: T.nonZeroNumber,
    kind: T.literalEnum(...DOCUMENT_KINDS),
    name: T.string,
    ref: refValidator as unknown as T.Validator<DocumentShape['props']['ref']>,
    size: T.number,
    textPath: T.optional(T.string),
    mode: T.literalEnum(...DOCUMENT_MODES),
    page: T.positiveInteger,
  }

  getDefaultProps(): DocumentShape['props'] {
    return {
      w: DOCUMENT_W,
      h: DOCUMENT_H,
      kind: 'pdf',
      name: 'Document',
      ref: { type: 'asset', path: 'assets/' },
      size: 0,
      mode: 'paged',
      page: 1,
    }
  }

  override canResize() {
    return true
  }

  // Pages stay drawn off screen, so scrolling the board back to an item never shows it blank.
  override canCull() {
    return false
  }

  getGeometry(shape: DocumentShape) {
    return new Rectangle2d({ width: shape.props.w, height: shape.props.h, isFilled: true })
  }

  override onResize(shape: DocumentShape, info: TLResizeInfo<DocumentShape>) {
    return resizeBox(shape, clampResizeInfo(info, RESIZE_POLICIES.document))
  }

  override onDoubleClick(shape: DocumentShape) {
    const ref = parseRef(shape.props.ref)
    if (ref) void openFile(ref)
  }

  override getText(shape: DocumentShape) {
    return shape.props.name
  }

  component(shape: DocumentShape) {
    return <DocumentItem shape={shape} />
  }

  getIndicatorPath(shape: DocumentShape) {
    const path = new Path2D()
    path.rect(0, 0, shape.props.w, shape.props.h)
    return path
  }
}

function DocumentItem({ shape }: { shape: DocumentShape }) {
  const { w, h, name, size } = shape.props
  const ref = parseRef(shape.props.ref)
  const entry = useFileEntry(ref)
  if (entry && isGone(entry)) {
    return <MissingFilePlaceholder shapeId={shape.id} name={name} entry={entry} w={w} h={h} />
  }
  // Over 200 MB the core does not read the file (07 §1); a document is always linked, never copied.
  const tooLarge = (entry?.size ?? size) > MAX_LINKED_BYTES
  if (ref?.type !== 'link' || tooLarge) {
    return (
      <HTMLContainer>
        <div className="ib-image-toolarge" style={{ width: w, height: h }} data-testid="document-too-large">
          <Icon name="file" size={20} />
          <span>{tooLarge ? 'Too large to display' : "Can't show the pages"}</span>
        </div>
      </HTMLContainer>
    )
  }
  return (
    <HTMLContainer>
      <DocumentView shape={shape} linkId={ref.linkId} version={entry?.version ?? 0} />
    </HTMLContainer>
  )
}
