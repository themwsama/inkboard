// Settings (01 §13): General, Agents (only with chat on), Board, Keyboard.
import { useSettings } from '../../state/settingsStore'
import { useUi, type SettingsSection } from '../../state/uiStore'
import { cx } from '../../ui/cx'
import { Dialog } from '../../ui/Dialog'
import { AgentsPane } from './AgentsPane'
import { BoardPane } from './BoardPane'
import { GeneralPane } from './GeneralPane'
import { KeyboardPane } from './KeyboardPane'

const SECTIONS: { id: SettingsSection; label: string }[] = [
  { id: 'general', label: 'General' },
  { id: 'agents', label: 'Agents' },
  { id: 'board', label: 'Board' },
  { id: 'keyboard', label: 'Keyboard' },
]

export function SettingsModal({ section }: { section: SettingsSection }) {
  const { openSettings, closeSettings } = useUi.getState()
  const chatOn = useSettings((s) => s.features.chat)
  const sections = SECTIONS.filter((s) => s.id !== 'agents' || chatOn)
  const shown = sections.some((s) => s.id === section) ? section : 'general'
  return (
    <Dialog title="Settings" width={560} onClose={closeSettings} testId="settings">
      <div className="ib-settings">
        <nav className="ib-settings-nav" role="tablist" aria-label="Settings sections">
          {sections.map((s) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={shown === s.id}
              data-testid={`settings-${s.id}`}
              className={cx('ib-settings-tab', shown === s.id && 'is-active')}
              onClick={() => openSettings(s.id)}
            >
              <span className="ib-tab-swash" aria-hidden="true" />
              {s.label}
            </button>
          ))}
        </nav>
        <div className="ib-settings-pane" key={shown} role="tabpanel">
          {shown === 'general' && <GeneralPane />}
          {shown === 'agents' && <AgentsPane />}
          {shown === 'board' && <BoardPane />}
          {shown === 'keyboard' && <KeyboardPane />}
        </div>
      </div>
    </Dialog>
  )
}
