// The board color and pattern, drawn in page space so the pattern pans and zooms with the canvas (04 §5).
import { useMemo, type CSSProperties } from 'react'
import { useEditor, useValue } from 'tldraw'
import { useWorkspace } from '../state/workspaceStore'
import { cx } from '../ui/cx'
import { token } from './palette'

const FALLBACK_SPACING = 20

export function BoardBackground() {
  const editor = useEditor()
  const board = useWorkspace((s) => s.manifest?.board)
  const camera = useValue('camera', () => editor.getCamera(), [editor])
  const spacing = useMemo(() => parseFloat(token('space-5')) || FALLBACK_SPACING, [])
  const pattern = board?.pattern ?? 'dots'
  const size = spacing * camera.z
  const style = {
    '--ib-board': `var(--${board?.background ?? 'bg-1'})`,
    backgroundSize: pattern === 'plain' ? undefined : `${size}px ${size}px`,
    backgroundPosition: `${camera.x * camera.z}px ${camera.y * camera.z}px`,
  } as CSSProperties
  return <div className={cx('ib-board', `ib-board-${pattern}`, 'ib-canvas-board')} data-testid="board" style={style} />
}
