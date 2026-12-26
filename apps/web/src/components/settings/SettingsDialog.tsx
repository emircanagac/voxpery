import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useDialogFocus } from '../../hooks/useDialogFocus'
import { t } from '../../i18n'
import ConfirmDialog from '../ConfirmDialog'
import SettingsWindow, { type SettingsWindowProps } from './SettingsWindow'
import { UnsavedChangesContext } from './settingsContext'

/** A settings window as a dialog: it holds the focus, closes with Escape, and asks before unsaved changes are lost. */
export default function SettingsDialog<T extends string>({ returnFocusRef, onSelect, onClose, children, ...props }: Omit<SettingsWindowProps<T>, 'modalRef'> & {
  returnFocusRef: RefObject<HTMLElement | null>
}) {
  // Only the open section can hold something unsaved, so one flag is enough.
  const dirty = useRef(false)
  const [leaving, setLeaving] = useState<{ then: () => void } | null>(null)
  const leave = useCallback((then: () => void) => {
    if (dirty.current) setLeaving({ then })
    else then()
  }, [])
  const unsaved = useMemo(() => ({ report: (value: boolean) => { dirty.current = value }, leave }), [leave])
  const close = useCallback(() => leave(onClose), [leave, onClose])

  const modalRef = useRef<HTMLDivElement>(null)
  useDialogFocus(modalRef, true, returnFocusRef)
  useEffect(() => {
    // Dialogs and menus on top handle Escape themselves and stop it on its way here.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      close()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [close])

  return createPortal(
    <>
      <SettingsWindow {...props} modalRef={modalRef} onSelect={(next) => leave(() => onSelect(next))} onClose={close}>
        <UnsavedChangesContext value={unsaved}>{children}</UnsavedChangesContext>
      </SettingsWindow>
      {leaving && (
        <ConfirmDialog
          title={t('Discard changes?')}
          confirmLabel={t('Discard changes')}
          returnFocusRef={returnFocusRef}
          onCancel={() => setLeaving(null)}
          onConfirm={() => {
            setLeaving(null)
            dirty.current = false
            leaving.then()
          }}
        >
          {t('Your changes here are not saved. They are lost if you go on.')}
        </ConfirmDialog>
      )}
    </>,
    document.body,
  )
}
