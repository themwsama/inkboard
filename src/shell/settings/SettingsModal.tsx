// Settings (01 §13): General, Board, Keyboard.
import { useUi, type SettingsSection } from '../../state/uiStore'
import { cx } from '../../ui/cx'
import { Dialog } from '../../ui/Dialog'
import { BoardPane } from './BoardPane'
import { GeneralPane } from './GeneralPane'
import { KeyboardPane } from './KeyboardPane'

const SECTIONS: { id: SettingsSection; label: string }[] = [
  { id: 'general', label: 'General' },
  { id: 'board', label: 'Board' },
  { id: 'keyboard', label: 'Keyboard' },
]

export function SettingsModal({ section }: { section: SettingsSection }) {
  const { openSettings, closeSettings } = useUi.getState()
  return (
    <Dialog title="Settings" width={560} onClose={closeSettings} testId="settings">
      <div className="ib-settings">
        <nav className="ib-settings-nav" role="tablist" aria-label="Settings sections">
          {SECTIONS.map((s) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={section === s.id}
              data-testid={`settings-${s.id}`}
              className={cx('ib-settings-tab', section === s.id && 'is-active')}
              onClick={() => openSettings(s.id)}
            >
              <span className="ib-tab-swash" aria-hidden="true" />
              {s.label}
            </button>
          ))}
        </nav>
        <div className="ib-settings-pane" key={section} role="tabpanel">
          {section === 'general' && <GeneralPane />}
          {section === 'board' && <BoardPane />}
          {section === 'keyboard' && <KeyboardPane />}
        </div>
      </div>
    </Dialog>
  )
}
