// The flat list of tabs in the sidebar (01 §4).
import { useEffect, useRef, useState } from 'react'
import { MAX_TABS_WITH_SHORTCUT } from '../app/constants'
import { forgetBoard } from '../canvas/storeCache'
import { errorMessage, logError } from '../ipc/errors'
import type { TabMeta } from '../ipc/types'
import { useUi } from '../state/uiStore'
import { useWorkspace } from '../state/workspaceStore'
import { ContextMenu } from '../ui/ContextMenu'
import { cx } from '../ui/cx'
import { Icon, Kbd } from '../ui/Icon'

function report(context: string) {
  return (e: unknown) => {
    logError(context, e)
    useUi.getState().toast(errorMessage(e), 'close')
  }
}

export function confirmDeleteTab(tab: TabMeta) {
  useUi.getState().askConfirm({
    title: 'Delete tab',
    message: `Delete tab "${tab.title}"? Its file moves to the Trash.`,
    okLabel: 'Delete',
    danger: true,
    onOk: () => {
      const workspaceId = useWorkspace.getState().manifest?.id
      useWorkspace
        .getState()
        .deleteTab(tab.id)
        .then(() => workspaceId && forgetBoard(workspaceId, tab.id), report('delete tab'))
    },
  })
}

interface TabItemProps {
  tab: TabMeta
  index: number
  active: boolean
  editing: boolean
  onEditingChange(editing: boolean): void
  onMenu(x: number, y: number): void
}

function TabItem({ tab, index, active, editing, onEditingChange, onMenu }: TabItemProps) {
  const [value, setValue] = useState(tab.title)
  const ref = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!editing) return setValue(tab.title)
    ref.current?.focus()
    ref.current?.select()
  }, [editing, tab.title])

  const done = (save: boolean) => {
    onEditingChange(false)
    const title = value.trim()
    if (save && title && title !== tab.title)
      useWorkspace.getState().renameTab(tab.id, title).catch(report('rename tab'))
  }

  return (
    <div
      role="tab"
      aria-selected={active}
      tabIndex={0}
      data-testid="tab"
      data-tab-id={tab.id}
      className={cx('ib-tab', active && 'is-active', editing && 'is-editing')}
      onClick={() => useWorkspace.getState().switchTab(tab.id)}
      onDoubleClick={() => onEditingChange(true)}
      onKeyDown={(e) => !editing && e.key === 'Enter' && useWorkspace.getState().switchTab(tab.id)}
      onContextMenu={(e) => {
        e.preventDefault()
        onMenu(e.clientX, e.clientY)
      }}
    >
      <span className="ib-tab-swash" aria-hidden="true" />
      {editing ? (
        <input
          ref={ref}
          className="ib-tab-input"
          aria-label="Tab name"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Enter') done(true)
            if (e.key === 'Escape') done(false)
          }}
          onBlur={() => done(true)}
        />
      ) : (
        <span className="ib-tab-name">{tab.title}</span>
      )}
      {index < MAX_TABS_WITH_SHORTCUT && !editing && <Kbd className="ib-tab-key">⌘{index + 1}</Kbd>}
    </div>
  )
}

const NO_TABS: TabMeta[] = []

export function TabList() {
  const tabs = useWorkspace((s) => s.manifest?.tabs ?? NO_TABS)
  const activeTabId = useWorkspace((s) => s.activeTabId)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ tab: TabMeta; x: number; y: number } | null>(null)

  return (
    <div className="ib-tablist" data-tour="tabs">
      {/* A tablist may hold only tabs, so New tab sits beside it; `display: contents` keeps one column. */}
      <div className="ib-tablist-tabs" role="tablist" aria-orientation="vertical" aria-label="Tabs">
        {tabs.map((tab, i) => (
          <TabItem
            key={tab.id}
            tab={tab}
            index={i}
            active={tab.id === activeTabId}
            editing={tab.id === editingId}
            onEditingChange={(on) => setEditingId(on ? tab.id : null)}
            onMenu={(x, y) => setMenu({ tab, x, y })}
          />
        ))}
      </div>
      <button
        type="button"
        className="ib-newtab"
        data-testid="new-tab"
        onClick={() => useWorkspace.getState().createTab().catch(report('new tab'))}
      >
        <Icon name="plus" size={16} />
        <span>New tab</span>
      </button>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label="Tab"
          onClose={() => setMenu(null)}
          items={[
            { label: 'Rename', testId: 'tab-rename', onSelect: () => setEditingId(menu.tab.id) },
            {
              label: 'Duplicate tab',
              icon: 'copy',
              testId: 'tab-duplicate',
              onSelect: () => void useWorkspace.getState().duplicateTab(menu.tab.id).catch(report('duplicate tab')),
            },
            '-',
            {
              label: 'Delete tab',
              icon: 'trash',
              danger: true,
              testId: 'tab-delete',
              onSelect: () => confirmDeleteTab(menu.tab),
            },
          ]}
        />
      )}
    </div>
  )
}
