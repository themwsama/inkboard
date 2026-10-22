// tldraw's image with Inkboard's resize minimum (04 §10), the missing-file placeholder (04 §11)
// and the "Too large to display" state for linked images over 200 MB (07 §1).
import { Fragment, type ReactNode } from 'react'
import { HTMLContainer, ImageShapeUtil, useEditor, useValue, type TLImageShape, type TLResizeInfo } from 'tldraw'
import { MAX_LINKED_BYTES } from '../../app/constants'
import { clampResizeInfo, RESIZE_POLICIES } from '../../canvas/resizePolicy'
import { isGone, useFileEntry } from '../../files/linkStatusStore'
import { refOfSrc } from '../../files/refs'
import { Icon } from '../../ui/Icon'
import { MissingFilePlaceholder } from '../missing/MissingFilePlaceholder'

export class InkImageShapeUtil extends ImageShapeUtil {
  override onResize(shape: TLImageShape, info: TLResizeInfo<TLImageShape>) {
    return super.onResize(shape, clampResizeInfo(info, RESIZE_POLICIES.image))
  }

  override component(shape: TLImageShape) {
    return <InkImage shape={shape} picture={super.component(shape)} />
  }
}

function InkImage({ shape, picture }: { shape: TLImageShape; picture: ReactNode }) {
  const editor = useEditor()
  const assetId = shape.props.assetId
  const asset = useValue('image asset', () => (assetId ? editor.getAsset(assetId) : undefined), [editor, assetId])
  const src = asset?.type === 'image' ? asset.props.src : null
  const ref = refOfSrc(src)
  const entry = useFileEntry(ref)
  const { w, h } = shape.props
  const name = asset?.type === 'image' ? asset.props.name : 'Image'
  if (entry && isGone(entry)) {
    return <MissingFilePlaceholder shapeId={shape.id} name={name} entry={entry} w={w} h={h} />
  }
  const size = entry?.size ?? (asset?.type === 'image' ? asset.props.fileSize : undefined)
  if (ref?.type === 'link' && size !== undefined && size > MAX_LINKED_BYTES) {
    return (
      <HTMLContainer>
        <div className="ib-image-toolarge" style={{ width: w, height: h }} data-testid="image-too-large">
          <Icon name="image" size={20} />
          <span>Too large to display</span>
        </div>
      </HTMLContainer>
    )
  }
  // A new version (the file came back or was relinked) remounts the picture, so it is fetched again.
  return <Fragment key={entry?.version ?? 0}>{picture}</Fragment>
}
