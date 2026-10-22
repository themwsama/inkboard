import { useUi } from '../state/uiStore'
import { Icon } from './Icon'

export function Toasts() {
  const toasts = useUi((s) => s.toasts)
  return (
    <div className="ib-toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="ib-toast" role="status">
          <span className="ib-toast-ico">
            <Icon name={t.icon} size={16} />
          </span>
          <span>{t.text}</span>
        </div>
      ))}
    </div>
  )
}
