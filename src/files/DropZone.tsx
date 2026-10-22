// Files dragged from Finder over the board (01 §12.1, 07 §1): the design system's DropZone while they
// hover the canvas, and linking at the drop point. Present only with the fileImport feature.
import { useEffect, useState } from 'react'
import { useEditor, type Editor } from 'tldraw'
import { events } from '../ipc/commands'
import { logError } from '../ipc/errors'
import type { FileDragEvent } from '../ipc/types'
import { useSettings } from '../state/settingsStore'
import { cx } from '../ui/cx'
import { Icon } from '../ui/Icon'
import { linkFiles } from './placeFiles'

function isOverCanvas(editor: Editor, x: number, y: number): boolean {
  const r = editor.getContainer().getBoundingClientRect()
  return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
}

export function DropZone({ workspaceId }: { workspaceId: string }) {
  const editor = useEditor()
  const isOn = useSettings((s) => s.features.fileImport)
  const [isActive, setActive] = useState(false)

  useEffect(() => {
    if (!isOn) return
    const onDrag = (e: FileDragEvent) => {
      if (e.type === 'leave') return setActive(false)
      const isOver = isOverCanvas(editor, e.x, e.y)
      if (e.type !== 'drop') return setActive(isOver)
      setActive(false)
      if (!isOver || e.paths.length === 0) return
      const point = editor.screenToPage({ x: e.x, y: e.y })
      linkFiles(editor, workspaceId, e.paths, point).catch((err) => logError('drop files', err))
    }
    const off = events.onFileDrag(onDrag)
    return () => void off.then((unlisten) => unlisten())
  }, [editor, isOn, workspaceId])

  if (!isOn) return null
  return (
    <div className={cx('ib-dropzone', isActive && 'is-active')} data-testid="dropzone" aria-hidden={!isActive}>
      <div className="ib-dropzone-inner">
        <Icon name="image" size={30} />
        <div className="ib-dropzone-title">Drop images, PDFs or Word docs onto the board</div>
        <div className="ib-dropzone-note">they stay where they are — I just link them</div>
      </div>
    </div>
  )
}
