import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { cx } from './cx'
import { Icon } from './Icon'
import type { IconName } from './icons'

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'quiet' | 'primary' | 'ghost' | 'danger'
  size?: 'md' | 'sm'
  icon?: IconName
  children?: ReactNode
}

export function Button({ variant = 'quiet', size = 'md', icon, children, className, ...rest }: ButtonProps) {
  return (
    <button type="button" className={cx('ib-btn', `ib-btn-${variant}`, `ib-btn-${size}`, className)} {...rest}>
      {icon && <Icon name={icon} size={16} />}
      {children && <span>{children}</span>}
    </button>
  )
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: IconName
  label: string
  active?: boolean
  size?: number
}

export function IconButton({ icon, label, active, className, size = 20, ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active || undefined}
      className={cx('ib-iconbtn', active && 'is-active', className)}
      {...rest}
    >
      <Icon name={icon} size={size} />
    </button>
  )
}
