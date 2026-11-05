import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { cx } from './cx'
import { Icon } from './Icon'
import type { IconName } from './icons'

export interface MenuItem {
  label: string
  keyHint?: string
  icon?: IconName
  danger?: boolean
  testId?: string
  onSelect(): void
}

export type MenuEntry = MenuItem | '-'

interface ContextMenuProps {
  x: number
  y: number
  items: MenuEntry[]
  label: string
  onClose(): void
}

/** A right-click menu at a screen point; closes on Esc, a click outside, or after a choice. */
export function ContextMenu({ x, y, items, label, onClose }: ContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ x, y })
  const trigger = useRef<HTMLElement | null>(document.activeElement as HTMLElement | null)

  // Focus goes back to what had it, unless a choice already moved it somewhere on purpose (a rename field, a dialog).
  useEffect(() => {
    const from = trigger.current
    const menu = ref.current
    return () => {
      const at = document.activeElement
      if (from?.isConnected && (!at || at === document.body || menu?.contains(at))) from.focus?.()
    }
  }, [])

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const { width, height } = el.getBoundingClientRect()
    setPos({ x: Math.min(x, window.innerWidth - width), y: Math.min(y, window.innerHeight - height) })
    el.querySelector<HTMLButtonElement>('button')?.focus()
  }, [x, y])

  const buttons = () => Array.from(ref.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])
  const onKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation()
    if (e.key === 'Escape') return onClose()
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const all = buttons()
    const i = all.indexOf(document.activeElement as HTMLButtonElement)
    all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus()
  }

  return createPortal(
    <div
      className="ib-ctxmenu-layer"
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
      onContextMenu={(e) => {
        e.preventDefault()
        onClose()
      }}
    >
      <div
        ref={ref}
        className="ib-pop ib-ctxmenu is-open"
        role="menu"
        aria-label={label}
        data-testid="context-menu"
        style={{ left: pos.x, top: pos.y }}
        onKeyDown={onKeyDown}
      >
        {items.map((it, i) =>
          it === '-' ? (
            <div key={`sep${i}`} className="ib-menu-sep" />
          ) : (
            <button
              key={it.label}
              type="button"
              role="menuitem"
              data-testid={it.testId}
              className={cx('ib-menu-item', it.danger && 'is-danger')}
              style={{ '--i': i } as React.CSSProperties}
              onClick={() => {
                onClose()
                it.onSelect()
              }}
            >
              <span className="ib-menu-ico">{it.icon && <Icon name={it.icon} size={15} />}</span>
              <span className="ib-menu-label">{it.label}</span>
              {it.keyHint && <span className="ib-menu-key">{it.keyHint}</span>}
            </button>
          ),
        )}
      </div>
    </div>,
    document.body,
  )
}
