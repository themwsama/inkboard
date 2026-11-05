import { useEffect, useState } from 'react'
import { assignKey, DEFAULT_KEYMAP, TOOL_LABELS } from '../../canvas/keymap'
import { errorMessage, logError } from '../../ipc/errors'
import { TOOL_KEYS, type Keymap, type ToolKey } from '../../ipc/types'
import { useSettings } from '../../state/settingsStore'
import { useUi } from '../../state/uiStore'
import { Button } from '../../ui/Button'
import { cx } from '../../ui/cx'
import { Kbd } from '../../ui/Icon'

const FIXED_SHORTCUTS: [string, string][] = [
  ['Undo / Redo', '⌘Z  ⌘⇧Z'],
  ['Cut / Copy / Paste', '⌘X  ⌘C  ⌘V'],
  ['Duplicate / Delete', '⌘D  ⌫'],
  ['Zoom in / out / 100%', '⌘=  ⌘−  ⌘0'],
  ['Pan', 'Space + drag'],
  ['Toggle sidebar', '⌘\\'],
  ['Go to tab 1–9', '⌘1–9'],
  ['Next / previous tab', '⌃Tab  ⌃⇧Tab'],
  ['Ink colors', '1–5'],
]

export function KeyboardPane() {
  const keymap = useSettings((s) => s.view?.keymap ?? DEFAULT_KEYMAP)
  const [recording, setRecording] = useState<ToolKey | null>(null)

  const save = (next: Keymap) =>
    useSettings
      .getState()
      .update({ keymap: next })
      .catch((e) => {
        logError('save keys', e)
        useUi.getState().toast(errorMessage(e), 'close')
      })

  useEffect(() => {
    if (!recording) return
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') return setRecording(null)
      if (e.metaKey || e.ctrlKey || e.altKey || !/^[a-z]$/i.test(e.key)) return
      setRecording(null)
      void save(assignKey(keymap, recording, e.key))
    }
    // Capture, so the dialog's Esc (close) and the canvas never see the key being recorded.
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [recording, keymap])

  return (
    <>
      <div className="ib-setting-label">Tools</div>
      <div className="ib-keys">
        {TOOL_KEYS.map((tool) => (
          <div key={tool} className="ib-keyrow">
            <span>{TOOL_LABELS[tool]}</span>
            <button
              type="button"
              data-testid={`key-${tool}`}
              className={cx('ib-keycap', recording === tool && 'is-recording')}
              onClick={() => setRecording(recording === tool ? null : tool)}
            >
              {recording === tool ? 'Press a key…' : keymap[tool].toUpperCase()}
            </button>
          </div>
        ))}
        <Button size="sm" className="ib-keys-reset" data-testid="keys-reset" onClick={() => save(DEFAULT_KEYMAP)}>
          Reset to defaults
        </Button>
      </div>
      <div className="ib-setting-label">Fixed shortcuts</div>
      <div className="ib-fixed-keys">
        {FIXED_SHORTCUTS.map(([label, keys]) => (
          <div key={label} className="ib-keyrow">
            <span>{label}</span>
            <Kbd>{keys}</Kbd>
          </div>
        ))}
      </div>
    </>
  )
}
