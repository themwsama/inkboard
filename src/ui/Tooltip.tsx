import type { ReactNode } from 'react'
import { cx } from './cx'
import { Kbd } from './Icon'

interface TooltipProps {
  label: string
  keyHint?: string | null
  side?: 'bottom' | 'left' | 'top'
  open?: boolean
  children: ReactNode
}

/** Shows `Name (Key)` on hover after a short delay (01 §5). */
export function Tooltip({ label, keyHint, children, side = 'bottom', open }: TooltipProps) {
  return (
    <span className={cx('ib-tip-wrap', open && 'is-open')}>
      {children}
      <span role="tooltip" className={cx('ib-tip', `ib-tip-${side}`)}>
        {label}
        {keyHint && <Kbd>{keyHint}</Kbd>}
      </span>
    </span>
  )
}
