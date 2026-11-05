import { useEffect } from 'react'
import { useSettings } from '../state/settingsStore'
import { activeTab, useWorkspace } from '../state/workspaceStore'
import { DrawnCheck, Icon } from '../ui/Icon'

export function SaveIndicator({ state }: { state: 'saved' | 'saving' }) {
  // Not a live region: every keystroke saves, so announcing it would chatter. Failures surface as toasts.
  // Both icons stay mounted: every keystroke saves, and remounting them would restart their animations.
  return (
    <span className={`ib-save is-${state}`} data-testid="save-indicator">
      <span className="ib-save-icon">
        <span className="ib-save-pencil">
          <Icon name="pen" size={13} />
        </span>
        <DrawnCheck className="ib-save-check" size={13} />
      </span>
      {state === 'saving' ? 'Saving…' : 'Saved'}
    </span>
  )
}

/** `<Inkboard> — <Tab>` over the native traffic lights (overlay title bar), and the save state. */
export function TitleBar() {
  const name = useWorkspace((s) => s.manifest?.name)
  const tab = useWorkspace((s) => activeTab(s)?.title)
  const save = useWorkspace((s) => s.saveState)
  const rootOk = useSettings((s) => s.view?.rootOk)
  const title = name ? `${name}${tab ? ` — ${tab}` : ''}` : 'Inkboard'

  useEffect(() => {
    document.title = title
  }, [title])

  return (
    <div className="ib-titlebar" data-tauri-drag-region>
      <span className="ib-titlebar-title" data-tauri-drag-region data-testid="window-title">
        {title}
      </span>
      {name && rootOk && <SaveIndicator state={save} />}
    </div>
  )
}
