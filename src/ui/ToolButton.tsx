import { useState, type ReactNode } from 'react'
import { cx } from './cx'
import { Icon, Scribble } from './Icon'
import type { IconName } from './icons'
import { Tooltip } from './Tooltip'

interface ToolButtonProps {
  icon: IconName
  label: string
  keyHint?: string
  active?: boolean
  disabled?: boolean
  showKey?: boolean
  testId?: string
  onClick?: () => void
  children?: ReactNode
}

/** A toolbar button: wiggles and gets a marker scribble when chosen (design-system ToolButton). */
export function ToolButton({
  icon,
  label,
  keyHint,
  active,
  disabled,
  showKey = true,
  testId,
  onClick,
}: ToolButtonProps) {
  const [pop, setPop] = useState(0)
  return (
    <Tooltip label={label} keyHint={keyHint}>
      <button
        type="button"
        aria-label={keyHint ? `${label} (${keyHint})` : label}
        aria-pressed={active}
        disabled={disabled}
        data-testid={testId}
        className={cx('ib-tool', active && 'is-active')}
        onClick={() => {
          setPop(pop + 1)
          onClick?.()
        }}
      >
        <span className="ib-tool-icon" key={active ? `a${pop}` : 'i'}>
          <Icon name={icon} size={20} />
        </span>
        {showKey && keyHint && <span className="ib-tool-key">{keyHint}</span>}
        {active && <Scribble className="ib-tool-scribble" width={24} />}
      </button>
    </Tooltip>
  )
}
