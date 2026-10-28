import { useState } from 'react'
import { useEditor, useValue } from 'tldraw'
import { useOnline } from '../importVideo/useOnline'
import type { Keymap, ToolKey } from '../ipc/types'
import { runCommand } from '../shell/commands'
import { useSettings } from '../state/settingsStore'
import { cx } from '../ui/cx'
import { Icon } from '../ui/Icon'
import type { IconName } from '../ui/icons'
import { ToolButton } from '../ui/ToolButton'
import { currentInk, setInk } from './actions'
import { ColorSwatches } from './ColorSwatches'
import { currentGeo, GEO_KINDS, selectShapeTool, selectTool, TOOL_IDS, TOOL_LABELS, type GeoKind } from './keymap'
import { INK_LABELS, INKS, type Ink } from './palette'

const BAR_TOOLS: ToolKey[] = ['select', 'pen', 'eraser', 'text', 'shape', 'arrow']
const GEO_ICONS: Record<GeoKind, IconName> = {
  ellipse: 'circle',
  rectangle: 'rect',
  diamond: 'diamond',
  triangle: 'triangle',
}
const GEO_LABELS: Record<GeoKind, string> = {
  ellipse: 'Circle',
  rectangle: 'Rectangle',
  diamond: 'Diamond',
  triangle: 'Triangle',
}
const INK_SWATCHES = INKS.map((id) => ({ id, label: INK_LABELS[id] }))

const keyLabel = (key: string) => key.toUpperCase()

export function Toolbar({ keymap }: { keymap: Keymap }) {
  const editor = useEditor()
  const toolId = useValue('tool', () => editor.getCurrentToolId(), [editor])
  const geo = useValue('geo', () => currentGeo(editor), [editor])
  const ink = useValue('ink', () => currentInk(editor), [editor])
  const canUndo = useValue('can undo', () => editor.getCanUndo(), [editor])
  const canRedo = useValue('can redo', () => editor.getCanRedo(), [editor])
  const [pickerOpen, setPickerOpen] = useState(false)
  const importOn = useSettings((s) => s.features.youtubeImport)
  const online = useOnline()

  const pick = (key: ToolKey) => {
    selectTool(editor, key)
    setPickerOpen(key === 'shape')
  }

  return (
    <div className="ib-toolbar ib-canvas-toolbar" role="toolbar" aria-label="Tools" data-tour="toolbar">
      <div className="ib-toolbar-group">
        <ToolButton
          icon="undo"
          label="Undo"
          keyHint="⌘Z"
          showKey={false}
          disabled={!canUndo}
          onClick={() => editor.undo()}
        />
        <ToolButton
          icon="redo"
          label="Redo"
          keyHint="⌘⇧Z"
          showKey={false}
          disabled={!canRedo}
          onClick={() => editor.redo()}
        />
      </div>
      <span className="ib-toolbar-sep" />
      <div className="ib-toolbar-group">
        {BAR_TOOLS.map((key) => (
          <span key={key} className="ib-tool-slot">
            <ToolButton
              icon={key === 'shape' ? GEO_ICONS[geo] : (key as IconName)}
              label={TOOL_LABELS[key]}
              keyHint={keyLabel(keymap[key])}
              active={toolId === TOOL_IDS[key]}
              testId={`tool-${key}`}
              onClick={() => pick(key)}
            />
            {key === 'shape' && (
              <ShapePicker
                value={geo}
                open={pickerOpen && toolId === 'geo'}
                onChange={(kind) => {
                  selectShapeTool(editor, kind)
                  setPickerOpen(false)
                }}
              />
            )}
          </span>
        ))}
      </div>
      <span className="ib-toolbar-sep" />
      <ColorSwatches value={ink} colors={INK_SWATCHES} label="Ink" onChange={(id) => setInk(editor, id as Ink)} />
      {importOn && (
        <>
          <span className="ib-toolbar-sep" />
          <div className="ib-toolbar-group">
            <ToolButton
              icon="video"
              label={online ? 'Import video' : 'Needs internet'}
              keyHint="⌘⇧I"
              showKey={false}
              disabled={!online}
              testId="import-video"
              onClick={() => runCommand('import-video')}
            />
          </div>
        </>
      )}
    </div>
  )
}

function ShapePicker({ value, open, onChange }: { value: GeoKind; open: boolean; onChange(kind: GeoKind): void }) {
  return (
    <div
      className={cx('ib-pop', 'ib-shapepicker', open && 'is-open')}
      role="menu"
      aria-label="Shape"
      aria-hidden={!open}
    >
      {GEO_KINDS.map((kind) => (
        <button
          key={kind}
          type="button"
          role="menuitemradio"
          aria-checked={value === kind}
          title={GEO_LABELS[kind]}
          aria-label={GEO_LABELS[kind]}
          tabIndex={open ? 0 : -1}
          data-testid={`shape-${kind}`}
          className={cx('ib-shapepick', value === kind && 'is-active')}
          onClick={() => onChange(kind)}
        >
          <Icon name={GEO_ICONS[kind]} size={20} />
        </button>
      ))}
    </div>
  )
}
