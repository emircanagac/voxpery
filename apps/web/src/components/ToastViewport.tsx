import { t } from '../i18n'
import { X } from 'lucide-react'
import { useToastStore } from '../stores/toast'
import PersonAvatar from './PersonAvatar'

export default function ToastViewport() {
  const toasts = useToastStore((s) => s.toasts)
  const dismissToast = useToastStore((s) => s.dismissToast)

  if (toasts.length === 0) return null

  return (
    <div className="toast-viewport" aria-live="polite" aria-atomic="true">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`toast-item ${toast.level === 'error' ? 'error' : 'info'}`}
          role={toast.level === 'error' ? 'alert' : 'status'}
        >
          {toast.person && <PersonAvatar username={toast.person.username} avatarUrl={toast.person.avatarUrl} />}
          <div className="toast-content">
            <div className="toast-title">{toast.person ? toast.title : t(toast.title)}</div>
            {/* Server error messages arrive in English and are translated here. */}
            <div className="toast-message">{toast.person ? toast.message : t(toast.message)}</div>
            {toast.action && (
              <button type="button" className="toast-action" onClick={toast.action.onSelect}>
                {t(toast.action.label)}
              </button>
            )}
          </div>
          <button
            type="button"
            className="toast-close"
            onClick={() => dismissToast(toast.id)}
            aria-label={t('Dismiss notification')}
          >
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  )
}

