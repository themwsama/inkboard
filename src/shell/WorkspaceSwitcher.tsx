// The inkboard name at the top of the sidebar; ⌘O opens it (01 §3).
import { useEffect, useRef, useState } from 'react'
import { useSettings } from '../state/settingsStore'
import { useUi } from '../state/uiStore'
import { useWorkspace } from '../state/workspaceStore'
import { errorMessage, logError } from '../ipc/errors'
import { cx } from '../ui/cx'
import { Icon } from '../ui/Icon'

const homeRelative = (path: string) => path.replace(/^\/Users\/[^/]+/, '~')

export function WorkspaceSwitcher() {
  const manifest = useWorkspace((s) => s.manifest)
  const workspaces = useWorkspace((s) => s.workspaces)
  const open = useUi((s) => s.switcherOpen)
  const setOpen = useUi((s) => s.setSwitcherOpen)
  const setNewOpen = useUi((s) => s.setNewInkboardOpen)
  const root = useSettings((s) => s.view?.rootFolder ?? '')
  const [query, setQuery] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return setQuery('')
    void useWorkspace.getState().refreshList()
    searchRef.current?.focus({ preventScroll: true })
    const onDown = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    window.addEventListener('pointerdown', onDown)
    return () => window.removeEventListener('pointerdown', onDown)
  }, [open, setOpen])

  const shown = workspaces.filter((w) => w.name.toLowerCase().includes(query.trim().toLowerCase()))
  const choose = (id: string) => {
    setOpen(false)
    // After the key event: moving focus to the button inside an Enter keydown would click it.
    setTimeout(() => buttonRef.current?.focus(), 0)
    if (id !== manifest?.id)
      useWorkspace
        .getState()
        .open(id)
        .catch((e) => {
          logError('open inkboard', e)
          useUi.getState().toast(errorMessage(e), 'close')
        })
  }

  return (
    <div className="ib-switcher" ref={ref} data-tour="switcher">
      <button
        ref={buttonRef}
        type="button"
        className={cx('ib-switcher-btn', open && 'is-open')}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-testid="switcher"
        onClick={() => setOpen(!open)}
      >
        <span className="ib-switcher-name">{manifest?.name ?? 'Inkboard'}</span>
        <Icon name="chevron" size={16} className="ib-switcher-chev" />
      </button>
      <div
        className={cx('ib-pop', 'ib-switcher-pop', open && 'is-open')}
        role="dialog"
        aria-label="Inkboards"
        aria-hidden={!open}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            setOpen(false)
            buttonRef.current?.focus()
          }
        }}
      >
        <label className="ib-search">
          <Icon name="search" size={15} />
          <input
            ref={searchRef}
            placeholder="Search inkboards"
            value={query}
            tabIndex={open ? 0 : -1}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && shown[0] && choose(shown[0].id)}
          />
        </label>
        <div className="ib-menu-list">
          {shown.map((w) => (
            <button
              key={w.id}
              type="button"
              tabIndex={open ? 0 : -1}
              data-testid="switcher-item"
              className={cx('ib-menu-item', w.id === manifest?.id && 'is-current')}
              onClick={() => choose(w.id)}
            >
              <span>{w.name}</span>
              {w.id === manifest?.id && <Icon name="check" size={15} />}
            </button>
          ))}
          {shown.length === 0 && <div className="ib-switcher-empty">No inkboard matches</div>}
        </div>
        <div className="ib-menu-sep" />
        <button
          type="button"
          tabIndex={open ? 0 : -1}
          className="ib-menu-item ib-menu-new"
          data-testid="new-inkboard"
          onClick={() => {
            buttonRef.current?.focus() // the dialog returns focus here, not into the closing popover
            setNewOpen(true)
          }}
        >
          <Icon name="plus" size={15} />
          <span>New inkboard</span>
        </button>
        <div className="ib-switcher-root">{homeRelative(root)}</div>
      </div>
    </div>
  )
}
