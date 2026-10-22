// A linked PDF, Word or other file on the board (04 §4): the design system's FileCard. Double-click
// opens it in its macOS app; a missing file shows the placeholder (04 §11).
import { HTMLContainer, Rectangle2d, resizeBox, ShapeUtil, T, type TLResizeInfo } from 'tldraw'
import { FILECARD_COMPACT_H, FILECARD_COMPACT_W, FILECARD_H, FILECARD_W, MAX_LINKED_BYTES } from '../../app/constants'
import { clampResizeInfo, RESIZE_POLICIES } from '../../canvas/resizePolicy'
import { openFile } from '../../files/fileActions'
import { isGone, useFileEntry } from '../../files/linkStatusStore'
import { parseRef } from '../../files/refs'
import { cx } from '../../ui/cx'
import { MissingFilePlaceholder } from '../missing/MissingFilePlaceholder'
import { FILECARD_KINDS, type FileCardShape } from './types'

const BADGES = { pdf: 'PDF', docx: 'DOCX', other: 'FILE' } as const

export function formatSize(bytes: number): string {
  return bytes > 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.round(bytes / 1e3)} KB`
}

const refValidator = T.object({
  type: T.literalEnum('link', 'asset'),
  linkId: T.optional(T.string),
  path: T.optional(T.string),
})

export class FileCardShapeUtil extends ShapeUtil<FileCardShape> {
  static override type = 'filecard' as const
  static override props = {
    w: T.nonZeroNumber,
    h: T.nonZeroNumber,
    kind: T.literalEnum(...FILECARD_KINDS),
    name: T.string,
    ref: refValidator as unknown as T.Validator<FileCardShape['props']['ref']>,
    size: T.number,
    textPath: T.optional(T.string),
  }

  getDefaultProps(): FileCardShape['props'] {
    return {
      w: FILECARD_W,
      h: FILECARD_H,
      kind: 'other',
      name: 'File',
      ref: { type: 'asset', path: 'assets/' },
      size: 0,
    }
  }

  override canResize() {
    return true
  }

  getGeometry(shape: FileCardShape) {
    return new Rectangle2d({ width: shape.props.w, height: shape.props.h, isFilled: true })
  }

  override onResize(shape: FileCardShape, info: TLResizeInfo<FileCardShape>) {
    return resizeBox(shape, clampResizeInfo(info, RESIZE_POLICIES.filecard))
  }

  override onDoubleClick(shape: FileCardShape) {
    const ref = parseRef(shape.props.ref)
    if (ref) void openFile(ref)
  }

  override getText(shape: FileCardShape) {
    return shape.props.name
  }

  component(shape: FileCardShape) {
    return <FileCard shape={shape} />
  }

  getIndicatorPath(shape: FileCardShape) {
    const path = new Path2D()
    path.rect(0, 0, shape.props.w, shape.props.h)
    return path
  }
}

function FileCard({ shape }: { shape: FileCardShape }) {
  const { w, h, kind, name, size } = shape.props
  const ref = parseRef(shape.props.ref)
  const entry = useFileEntry(ref)
  if (entry && isGone(entry)) {
    return <MissingFilePlaceholder shapeId={shape.id} name={name} entry={entry} w={w} h={h} />
  }
  const bytes = entry?.size ?? size
  const small = w < FILECARD_COMPACT_W || h < FILECARD_COMPACT_H
  const badge = BADGES[kind]
  const readable = bytes > MAX_LINKED_BYTES ? 'too large to read' : 'text readable by chat'
  return (
    <HTMLContainer>
      <div
        className={cx('ib-filecard', small && 'is-small')}
        style={{ width: w, height: h }}
        title="Double-click to open"
        data-testid="filecard"
      >
        <span className={cx('ib-badge', `ib-badge-${badge.toLowerCase()}`)}>{badge}</span>
        <span className="ib-filecard-text">
          <span className="ib-filecard-name">{name}</span>
          {!small && (
            <span className="ib-filecard-meta">
              {formatSize(bytes)} · {readable}
            </span>
          )}
        </span>
      </div>
    </HTMLContainer>
  )
}
