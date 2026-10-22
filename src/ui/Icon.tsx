import type { SVGProps } from 'react'
import { cx } from './cx'
import { ICONS, LOGO, type IconName } from './icons'

interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'name'> {
  name: IconName
  size?: number
}

export function Icon({ name, size = 20, className, ...rest }: IconProps) {
  return (
    <svg
      className={cx('ib-icon', `ib-icon-${name}`, className)}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {ICONS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  )
}

/** The drawn check that strokes itself in (`pathLength=1`). */
export function DrawnCheck({ size = 13, className }: { size?: number; className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={ICONS.check[0]} pathLength="1" />
    </svg>
  )
}

export function Logo({
  size = 28,
  wordmark = true,
  className,
}: {
  size?: number
  wordmark?: boolean
  className?: string
}) {
  return (
    <span className={cx('ib-logo', className)}>
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle className="ib-logo-dot" cx="19.4" cy="17.6" r="2.6" />
        <path className="ib-logo-ink" d={LOGO[0]} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {wordmark && <span className="ib-logo-word">inkboard</span>}
    </span>
  )
}

/** Hand-drawn underline that draws itself in. */
export function Scribble({ className, width = 28 }: { className?: string; width?: number }) {
  return (
    <svg
      className={cx('ib-scribble', className)}
      width={width}
      height="6"
      viewBox="0 0 28 6"
      fill="none"
      aria-hidden="true"
    >
      <path d="M1.5 3.8c3-1.8 5.6-1.9 8.2-.4 2.5 1.4 5 1.4 7.6-.2 2.6-1.5 5.6-1.5 9.2.4" pathLength="1" />
    </svg>
  )
}

export function Kbd({ children, className }: { children: React.ReactNode; className?: string }) {
  return <kbd className={cx('ib-kbd', className)}>{children}</kbd>
}
