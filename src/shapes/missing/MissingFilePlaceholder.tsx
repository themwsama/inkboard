// An item whose file is gone (01 §12.2, 04 §11): the design system's MissingFile, drawn in the
// item's own bounds. Below 160 × 64 only the icon and name show; the actions move to the menu.
import { HTMLContainer, stopEventPropagation, useEditor, type TLShapeId } from 'tldraw'
import { MISSING_COMPACT_H, MISSING_COMPACT_W } from '../../app/constants'
import { locateFile, removeItem } from '../../files/fileActions'
import type { FileEntry } from '../../files/linkStatusStore'
import { Button } from '../../ui/Button'
import { cx } from '../../ui/cx'
import { Icon } from '../../ui/Icon'

interface MissingFilePlaceholderProps {
  shapeId: TLShapeId
  name: string
  entry: FileEntry
  w: number
  h: number
}

export const isCompactMissing = (w: number, h: number) => w < MISSING_COMPACT_W || h < MISSING_COMPACT_H

export function MissingFilePlaceholder({ shapeId, name, entry, w, h }: MissingFilePlaceholderProps) {
  const editor = useEditor()
  const compact = isCompactMissing(w, h)
  const offline = entry.status === 'offline'
  return (
    <HTMLContainer>
      <div
        className={cx('ib-missing', compact && 'is-compact')}
        style={{ width: w, height: h }}
        data-testid="missing-file"
        data-reason={offline ? 'drive' : 'moved'}
      >
        <Icon name="broken" size={compact ? 18 : 24} className="ib-missing-icon" />
        <div className="ib-missing-name">{name}</div>
        {!compact && (
          <>
            <div className="ib-missing-reason">
              {offline ? "On a drive that isn't connected" : 'Item deleted or moved'}
            </div>
            {!offline && entry.location && <div className="ib-missing-loc">Last seen in {entry.location}</div>}
            <div className="ib-missing-actions" onPointerDown={stopEventPropagation}>
              <Button
                size="sm"
                variant="primary"
                icon="locate"
                data-testid="missing-locate"
                onClick={() => void locateFile(editor, shapeId)}
              >
                Locate…
              </Button>
              <Button size="sm" data-testid="missing-remove" onClick={() => removeItem(editor, shapeId)}>
                Remove
              </Button>
            </div>
          </>
        )}
      </div>
    </HTMLContainer>
  )
}
