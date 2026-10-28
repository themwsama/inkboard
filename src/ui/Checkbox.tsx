import { ICONS } from './icons'
import { cx } from './cx'

interface CheckboxProps {
  checked: boolean
  label: string
  onChange(checked: boolean): void
  disabled?: boolean
}

/** A labelled checkbox whose tick draws itself in (design-system Checkbox). */
export function Checkbox({ checked, label, onChange, disabled }: CheckboxProps) {
  return (
    <label className={cx('ib-check', checked && 'is-on')}>
      <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        aria-label={label}
        className="ib-check-box"
        disabled={disabled}
        onClick={() => onChange(!checked)}
      >
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.6">
          <path d={ICONS.check[0]} pathLength="1" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <span>{label}</span>
    </label>
  )
}
