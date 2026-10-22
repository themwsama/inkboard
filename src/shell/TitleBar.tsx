import { useEffect } from 'react'
import { useSettings } from '../state/settingsStore'
import { activeTab, useWorkspace } from '../state/workspaceStore'
import { DrawnCheck, Icon } from '../ui/Icon'

export function SaveIndicator({ state }: { state: 'saved' | 'saving' }) {
  return (
    <span className={`ib-save is-${state}`} aria-live="polite" data-testid="save-indicator">
      {state === 'saving' ? (
        <>
          <span className="ib-save-pencil">
            <Icon name="pen" size={13} />
          </span>
          Saving…
        </>
      ) : (
        <>
          <DrawnCheck className="ib-save-check" size={13} />
          Saved
        </>
      )}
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
