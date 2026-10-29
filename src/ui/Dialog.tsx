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

const FOCUSABLE = 'input, button:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** Modal dialog: Esc and the scrim close it, focus moves inside and returns on close. */
export function Dialog({ title, width = 440, onClose, footer, children, testId }: DialogProps) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const body = ref.current?.querySelector<HTMLElement>('.ib-dialog-body')
    const first = body?.querySelector<HTMLElement>(FOCUSABLE) ?? ref.current?.querySelector<HTMLElement>(FOCUSABLE)
    first?.focus()
    return () => previous?.focus?.()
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
