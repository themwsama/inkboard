import type { CSSProperties } from 'react'
import { Button } from './Button'
import { cx } from './cx'
import { Icon } from './Icon'
import { ICONS } from './icons'

export interface StepView {
  label: string
  state: 'pending' | 'active' | 'done' | 'failed'
  /** A failure's reason, or what an active step is doing right now. */
  reason?: string
}

/** Job steps: a pending ring, a spinner, a drawn check, or failed with its reason and Retry. */
export function StepList({ steps, onRetry }: { steps: StepView[]; onRetry?(): void }) {
  return (
    <ol className="ib-steps" aria-label="Steps">
      {steps.map((step, i) => (
        <li
          key={step.label.split(' (')[0]}
          className={cx('ib-step', `is-${step.state}`)}
          style={{ '--i': i } as CSSProperties}
          data-state={step.state}
        >
          <span className="ib-step-mark" aria-hidden="true">
            {step.state === 'done' && (
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.6">
                <path d={ICONS.check[0]} pathLength="1" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
            {step.state === 'active' && <span className="ib-spinner" />}
            {step.state === 'failed' && <Icon name="close" size={12} />}
          </span>
          <span className="ib-step-label">
            {step.label}
            {step.reason && <span className="ib-step-reason">{step.reason}</span>}
          </span>
          {step.state === 'failed' && onRetry && (
            <Button size="sm" onClick={onRetry}>
              Retry
            </Button>
          )}
        </li>
      ))}
    </ol>
  )
}
