import { useEditor, useValue } from 'tldraw'
import { ZOOM_MAX, ZOOM_MIN } from '../app/constants'
import { IconButton } from '../ui/Button'
import { zoomIn, zoomOut, zoomReset } from './actions'

export function ZoomControl() {
  const editor = useEditor()
  const zoom = useValue('zoom', () => editor.getZoomLevel(), [editor])
  const pct = Math.round(zoom * 100)
  return (
    <div className="ib-zoom ib-canvas-zoom" role="group" aria-label="Zoom" data-tour="zoom">
      <IconButton
        icon="minus"
        label="Zoom out (⌘−)"
        size={16}
        onClick={() => zoomOut(editor)}
        disabled={zoom <= ZOOM_MIN}
      />
      <button
        type="button"
        className="ib-zoom-pct"
        title="Reset to 100% (⌘0)"
        data-testid="zoom-pct"
        onClick={() => zoomReset(editor)}
      >
        <span key={pct}>{pct}%</span>
      </button>
      <IconButton
        icon="plus"
        label="Zoom in (⌘+)"
        size={16}
        onClick={() => zoomIn(editor)}
        disabled={zoom >= ZOOM_MAX}
      />
    </div>
  )
}
