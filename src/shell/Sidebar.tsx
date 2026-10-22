import { useUi } from '../state/uiStore'
import { IconButton } from '../ui/Button'
import { Logo } from '../ui/Icon'
import { TabList } from './TabList'
import { WorkspaceSwitcher } from './WorkspaceSwitcher'

export function Sidebar() {
  const openSettings = useUi((s) => s.openSettings)
  return (
    <aside className="ib-sidebar" aria-label="Sidebar" data-testid="sidebar">
      <WorkspaceSwitcher />
      <TabList />
      <div className="ib-sidebar-foot">
        <span data-tour="settings">
          <IconButton
            icon="sliders"
            label="Settings (⌘,)"
            size={18}
            data-testid="open-settings"
            onClick={() => openSettings()}
          />
        </span>
        <Logo size={18} />
      </div>
    </aside>
  )
}
