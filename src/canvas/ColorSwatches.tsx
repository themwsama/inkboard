import { cx } from '../ui/cx'
import { Tooltip } from '../ui/Tooltip'

export interface Swatch {
  id: string
  label: string
}

interface ColorSwatchesProps {
  value: string | null
  colors: readonly Swatch[]
  label: string
  showKeys?: boolean
  onChange(id: string): void
}

/** Round swatches with a hand-drawn ring on the chosen one (design-system ColorSwatches). */
export function ColorSwatches({ value, colors, label, showKeys = true, onChange }: ColorSwatchesProps) {
  return (
    <div className="ib-swatches" role="radiogroup" aria-label={label}>
      {colors.map((c, i) => (
        <Tooltip key={c.id} label={c.label} keyHint={showKeys ? String(i + 1) : null}>
          <button
            type="button"
            role="radio"
            aria-checked={value === c.id}
            aria-label={c.label}
            data-testid={`swatch-${c.id}`}
            className={cx('ib-swatch', `ib-swatch-${c.id}`, value === c.id && 'is-active')}
            // Keep focus (and the text selection) in the editor when used from the format bar.
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => onChange(c.id)}
          >
            <span className="ib-swatch-dot" />
            <svg className="ib-swatch-ring" viewBox="0 0 28 28" width="28" height="28" fill="none" aria-hidden="true">
              <path
                d="M14.6 3.2c6 .2 10.4 4.9 10.2 10.9-.2 5.8-5 10.5-10.9 10.4-6-.1-10.5-4.8-10.4-10.8.1-6 4.9-10.6 11.6-10.2"
                pathLength="1"
              />
            </svg>
          </button>
        </Tooltip>
      ))}
    </div>
  )
}
