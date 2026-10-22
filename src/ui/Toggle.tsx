import { cx } from './cx'

interface ToggleProps {
  checked: boolean
  onChange(next: boolean): void
  label: string
  hint?: string
  disabled?: boolean
  testId?: string
}

export function Toggle({ checked, onChange, label, hint, disabled, testId }: ToggleProps) {
  return (
    <label className={cx('ib-toggle', disabled && 'is-disabled')}>
      <span className="ib-toggle-text">
        <span className="ib-toggle-label">{label}</span>
        {hint && <span className="ib-toggle-hint">{hint}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        data-testid={testId}
        className={cx('ib-switch', checked && 'is-on')}
        onClick={() => onChange(!checked)}
      >
        <span className="ib-switch-knob" />
      </button>
    </label>
  )
}
