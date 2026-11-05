// The flat list of tabs in the sidebar (01 §4).
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { MAX_TABS_WITH_SHORTCUT } from '../app/constants'
import { forgetBoard } from '../canvas/storeCache'
import { errorMessage, logError } from '../ipc/errors'
import type { TabMeta } from '../ipc/types'
import { useUi } from '../state/uiStore'
import { dropTarget, gapAt } from '../state/tabOrder'
import { useWorkspace } from '../state/workspaceStore'
import { ContextMenu, type MenuEntry } from '../ui/ContextMenu'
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
  /** The one tab in the tab order (roving tabindex). */
  stop: boolean
  editing: boolean
  dragging: boolean
  drop: 'before' | 'after' | null
  onEditingChange(editing: boolean): void
  onMenu(x: number, y: number): void
  onPointerDown(e: PointerEvent<HTMLDivElement>): void
}

function TabItem({
  tab,
  index,
  active,
  stop,
  editing,
  dragging,
  drop,
  onEditingChange,
  onMenu,
  onPointerDown,
}: TabItemProps) {
  const [value, setValue] = useState(tab.title)
  const ref = useRef<HTMLInputElement>(null)
  const tabRef = useRef<HTMLDivElement>(null)
  const wasEditing = useRef(false)

  useEffect(() => {
    if (!editing) {
      setValue(tab.title)
      // The field is gone: keep the keyboard on the tab unless the click went somewhere else.
      if (wasEditing.current && document.activeElement === document.body) tabRef.current?.focus()
      wasEditing.current = false
      return
    }
    wasEditing.current = true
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
      ref={tabRef}
      role="tab"
      aria-selected={active}
      tabIndex={stop ? 0 : -1}
      data-testid="tab"
      data-tab-id={tab.id}
      className={cx(
        'ib-tab',
        active && 'is-active',
        editing && 'is-editing',
        dragging && 'is-dragging',
        drop && `is-drop-${drop}`,
      )}
      onClick={() => useWorkspace.getState().switchTab(tab.id)}
      onDoubleClick={() => onEditingChange(true)}
      onPointerDown={onPointerDown}
      onKeyDown={(e) => {
        if (editing || e.target !== e.currentTarget) return
        if (e.key === 'F2' || (e.key === 'Enter' && active)) {
          e.preventDefault()
          onEditingChange(true)
        } else if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault() // Space would scroll the list
          useWorkspace.getState().switchTab(tab.id)
        }
      }}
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

const DRAG_THRESHOLD = 4

interface Drag {
  id: string
  pointerId: number
  startY: number
  active: boolean
  gap: number
}

export function TabList() {
  const tabs = useWorkspace((s) => s.manifest?.tabs ?? NO_TABS)
  const activeTabId = useWorkspace((s) => s.activeTabId)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ tab: TabMeta; x: number; y: number } | null>(null)
  const [focusId, setFocusId] = useState<string | null>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const dragRef = useRef<Drag | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const suppressClick = useRef(false)

  // The tab that holds the tab stop: the one last focused, else the active one.
  const stopId = tabs.some((t) => t.id === focusId) ? focusId : activeTabId

  const focusTab = (id: string) => {
    setFocusId(id)
    listRef.current?.querySelector<HTMLElement>(`[data-tab-id="${id}"]`)?.focus()
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const el = e.target as HTMLElement
    const from = tabs.findIndex((t) => t.id === el.dataset.tabId)
    if (from < 0 || el.getAttribute('role') !== 'tab' || e.metaKey || e.altKey || e.ctrlKey) return
    const to = { ArrowDown: from + 1, ArrowUp: from - 1, Home: 0, End: tabs.length - 1 }[e.key]
    if (to === undefined) return
    e.preventDefault()
    if (to >= 0 && to < tabs.length) focusTab(tabs[to].id)
  }

  const move = (id: string, to: number) => void useWorkspace.getState().moveTab(id, to).catch(report('reorder tabs'))

  const gapFor = (y: number) => {
    const rows = Array.from(listRef.current?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])
    return gapAt(
      rows.map((el) => el.getBoundingClientRect()),
      y,
    )
  }

  const endDrag = (drop: boolean) => {
    const d = dragRef.current
    dragRef.current = null
    setDrag(null)
    if (!d?.active) return
    suppressClick.current = true // the click that follows the release is not a tab switch
    setTimeout(() => (suppressClick.current = false), 0)
    const to = dropTarget(
      tabs.findIndex((t) => t.id === d.id),
      d.gap,
    )
    if (drop && to !== null) move(d.id, to)
  }

  const onPointerDown = (tab: TabMeta) => (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || editingId === tab.id) return
    dragRef.current = { id: tab.id, pointerId: e.pointerId, startY: e.clientY, active: false, gap: 0 }
  }

  useEffect(() => {
    const onMove = (e: globalThis.PointerEvent) => {
      const d = dragRef.current
      if (!d || e.pointerId !== d.pointerId) return
      if (!d.active && Math.abs(e.clientY - d.startY) < DRAG_THRESHOLD) return
      const next = { ...d, active: true, gap: gapFor(e.clientY) }
      dragRef.current = next
      setDrag(next)
    }
    const onUp = (e: globalThis.PointerEvent) => dragRef.current?.pointerId === e.pointerId && endDrag(true)
    const onCancel = (e: globalThis.PointerEvent) => dragRef.current?.pointerId === e.pointerId && endDrag(false)
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || !dragRef.current?.active) return
      e.stopPropagation()
      endDrag(false)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('keydown', onKey, true)
    }
    // endDrag reads this render's tabs; re-subscribing whenever they change keeps it current.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabs])

  const dragFrom = drag?.active ? tabs.findIndex((t) => t.id === drag.id) : -1
  const dropGap = drag?.active && dropTarget(dragFrom, drag.gap) !== null ? drag.gap : null
  const dropFor = (i: number): 'before' | 'after' | null =>
    dropGap === i ? 'before' : dropGap === i + 1 && i === tabs.length - 1 ? 'after' : null

  const moveItems = (tab: TabMeta): MenuEntry[] => {
    const at = tabs.findIndex((t) => t.id === tab.id)
    const items: MenuEntry[] = []
    if (at > 0)
      items.push({ label: 'Move up', keyHint: '⌥⌘↑', testId: 'tab-move-up', onSelect: () => move(tab.id, at - 1) })
    if (at < tabs.length - 1)
      items.push({ label: 'Move down', keyHint: '⌥⌘↓', testId: 'tab-move-down', onSelect: () => move(tab.id, at + 1) })
    return items.length ? [...items, '-'] : items
  }

  return (
    <div className="ib-tablist" data-tour="tabs">
      {/* A tablist may hold only tabs, so New tab sits beside it; `display: contents` keeps one column. */}
      <div
        ref={listRef}
        className="ib-tablist-tabs"
        role="tablist"
        aria-orientation="vertical"
        aria-label="Tabs"
        onKeyDown={onKeyDown}
        onFocus={(e) => {
          const el = e.target as HTMLElement
          if (el.getAttribute('role') === 'tab' && el.dataset.tabId) setFocusId(el.dataset.tabId)
        }}
        onClickCapture={(e) => {
          if (!suppressClick.current) return
          e.stopPropagation()
          suppressClick.current = false
        }}
      >
        {tabs.map((tab, i) => (
          <TabItem
            key={tab.id}
            tab={tab}
            index={i}
            active={tab.id === activeTabId}
            stop={tab.id === stopId}
            editing={tab.id === editingId}
            dragging={drag?.active === true && drag.id === tab.id}
            drop={dropFor(i)}
            onEditingChange={(on) => setEditingId(on ? tab.id : null)}
            onMenu={(x, y) => setMenu({ tab, x, y })}
            onPointerDown={onPointerDown(tab)}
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
            ...moveItems(menu.tab),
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
