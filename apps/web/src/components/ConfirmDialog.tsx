import type { ReactNode, RefObject } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../i18n'
import ModalSurface from './ModalSurface'

/** A question with one answer that acts and one that goes back. */
export default function ConfirmDialog({ title, confirmLabel, cancelLabel, tone = 'danger', disabled, returnFocusRef, onConfirm, onCancel, children }: {
  title: string
  confirmLabel: string
  cancelLabel?: string
  tone?: 'danger' | 'primary'
  disabled?: boolean
  /** Where the focus goes when the answer also closes the window behind the question. */
  returnFocusRef?: RefObject<HTMLElement | null>
  onConfirm: () => void
  onCancel: () => void
  children: ReactNode
}) {
  return createPortal(
    <div className="modal-overlay" onClick={onCancel}>
      <ModalSurface name={title} returnFocusRef={returnFocusRef} className="modal confirm-modal" onClick={(event) => event.stopPropagation()} onEscape={onCancel}>
        <h2>{title}</h2>
        <div className="confirm-modal__body">{children}</div>
        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={onCancel}>{cancelLabel ?? t('Cancel')}</button>
          <button type="button" className={`btn btn-${tone}`} disabled={disabled} onClick={onConfirm}>{confirmLabel}</button>
        </div>
      </ModalSurface>
    </div>,
    document.body,
  )
}
