import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import { IconButton } from './Button'

interface DialogProps {
  title: string
  width?: number
  /** Omit for a dialog that can't be dismissed. */
  onClose?(): void
  footer?: ReactNode
  children: ReactNode
  testId?: string
}

export const FOCUSABLE =
  'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'

/** Tab stops inside `root` in DOM order, skipping hidden ones. */
function tabStops(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => !el.hidden && !el.closest('[inert], [hidden]') && el.getAttribute('tabindex') !== '-1',
  )
}

/** Modal dialog: Esc and the scrim close it, focus moves inside and returns on close. */
export function Dialog({ title, width = 440, onClose, footer, children, testId }: DialogProps) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const body = ref.current?.querySelector<HTMLElement>('.ib-dialog-body')
    const first = body?.querySelector<HTMLElement>(FOCUSABLE) ?? ref.current?.querySelector<HTMLElement>(FOCUSABLE)
    first?.focus()
    // The scrim is modal: Tab wraps inside the dialog, even when focus was lost to the page behind it.
    // Only the topmost dialog traps.
    const trap = (e: KeyboardEvent) => {
      const dialog = ref.current
      if (e.key !== 'Tab' || !dialog) return
      const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]')
      if (dialogs[dialogs.length - 1] !== dialog) return
      const stops = tabStops(dialog)
      if (stops.length === 0) {
        e.preventDefault()
        return dialog.focus()
      }
      const at = stops.indexOf(document.activeElement as HTMLElement)
      const last = stops.length - 1
      if (at !== -1 && (e.shiftKey ? at > 0 : at < last)) return // inside the dialog: the browser moves focus
      e.preventDefault()
      const next = e.shiftKey ? last : 0
      stops[next].focus()
    }
    document.addEventListener('keydown', trap, true)
    return () => {
      document.removeEventListener('keydown', trap, true)
      if (previous?.isConnected) previous.focus?.()
    }
  }, [])

  const onKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation()
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose?.()
    }
  }

  return (
    <div
      className="ib-scrim is-open"
      onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}
      onKeyDown={onKeyDown}
      data-testid={testId}
    >
      <div
        ref={ref}
        className="ib-dialog"
        // WebKit doesn't focus a clicked button, so a click would drop focus to the body and Esc would
        // miss the dialog. A focusable panel catches that focus instead.
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        style={{ '--ib-dialog-w': `${width}px` } as CSSProperties}
      >
        <div className="ib-dialog-head">
          <span className="ib-dialog-title">{title}</span>
          {onClose && <IconButton icon="close" label="Close" size={16} onClick={onClose} />}
        </div>
        <div className="ib-dialog-body">{children}</div>
        {footer && <div className="ib-dialog-foot">{footer}</div>}
      </div>
    </div>
  )
}
