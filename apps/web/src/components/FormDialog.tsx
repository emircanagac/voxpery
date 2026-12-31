import type { FormEvent, ReactNode, RefObject } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { t } from '../i18n'
import ModalSurface from './ModalSurface'

/** A small window that asks for a few things: a title, the fields, and one button that acts. */
export default function FormDialog({ title, subtitle, submitLabel, submitIcon, cancelLabel = t('Cancel'), tone = 'primary', disabled, busy, mustAnswer, error, footer, width, className = '', returnFocusRef, onSubmit, onClose, onEscape, children }: {
  title: string
  subtitle?: ReactNode
  submitLabel: string
  submitIcon?: ReactNode
  cancelLabel?: string
  tone?: 'primary' | 'danger'
  disabled?: boolean
  /** While the answer is being sent the window stays as it is. */
  busy?: boolean
  /** Only the button at the end closes the window, because what it shows cannot be shown again. */
  mustAnswer?: boolean
  error?: string | null
  /** A further button at the start of the bottom row. */
  footer?: ReactNode
  /** The widest the window gets, in pixels. */
  width?: number
  className?: string
  returnFocusRef?: RefObject<HTMLElement | null>
  onSubmit: () => void
  onClose: () => void
  /** What Escape does instead of closing, while something inside is open. */
  onEscape?: () => void
  children: ReactNode
}) {
  const close = () => { if (!busy && !mustAnswer) onClose() }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!busy && !disabled) onSubmit()
  }
  return createPortal(
    <div className="modal-overlay" onClick={close}>
      <ModalSurface
        as="form"
        name={title}
        className={`modal form-dialog ${className}`}
        style={width ? { maxWidth: width } : undefined}
        returnFocusRef={returnFocusRef}
        aria-busy={busy || undefined}
        onClick={(event) => event.stopPropagation()}
        onSubmit={submit}
        onEscape={onEscape ?? close}
      >
        <header className="form-dialog__header">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          {!mustAnswer && <button type="button" className="settings-window__close" aria-label={t('Close')} disabled={busy} onClick={close}><X size={18} aria-hidden="true" /></button>}
        </header>
        <div className="form-dialog__body" data-first-focus>
          {children}
          {error && <p className="form-dialog__error" role="alert">{error}</p>}
        </div>
        <footer className="form-dialog__footer">
          {footer}
          {!mustAnswer && <button type="button" className="btn btn-secondary" disabled={busy} onClick={close}>{cancelLabel}</button>}
          <button type="submit" className={`btn btn-${tone}`} disabled={disabled || busy}>{submitIcon}{submitLabel}</button>
        </footer>
      </ModalSurface>
    </div>,
    document.body,
  )
}

/** A named part of such a window, with a remark (Optional, 13/100) at the end of its title row. */
export function DialogField({ label, htmlFor, hint, children }: { label: string; htmlFor?: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="form-dialog__field">
      <div className="form-dialog__field-head">
        {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : <span>{label}</span>}
        {hint !== undefined && <small>{hint}</small>}
      </div>
      {children}
    </div>
  )
}

/** A remark under the fields, with an icon before it. */
export function DialogNote({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return <p className="form-dialog__note">{icon}<span>{children}</span></p>
}
