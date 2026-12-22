import { t } from '../i18n'
import { useEffect, useRef, useState } from 'react'
import { serverApi } from '../api'
import { useAppStore } from '../stores/app'
import { useAuthStore } from '../stores/auth'
import { useToastStore } from '../stores/toast'

/**
 * Replaces a server's invite link. The old link stops working at once, so the action asks for a
 * second click before it runs.
 */
export default function InviteRotateControl({ serverId }: { serverId: string }) {
  const token = useAuthStore((s) => s.token)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const wasConfirmingRef = useRef(false)

  // The buttons replace each other, so the keyboard focus moves with them.
  useEffect(() => {
    if (confirming) cancelRef.current?.focus()
    else if (wasConfirmingRef.current) triggerRef.current?.focus()
    wasConfirmingRef.current = confirming
  }, [confirming])

  useEffect(() => {
    if (!confirming) return
    // Escape cancels only this question, not the settings window around it.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (!busy) setConfirming(false)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [busy, confirming])

  const rotate = async () => {
    setBusy(true)
    try {
      const updated = await serverApi.rotateInvite(serverId, token)
      const store = useAppStore.getState()
      store.setServers(store.servers.map((server) => (server.id === updated.id
        ? { ...server, invite_code: updated.invite_code }
        : server)))
      useToastStore.getState().pushToast({
        level: 'info',
        title: t('Invite link reset'),
        message: t('The old invite link no longer works. Share the new one.'),
      })
    } catch (error) {
      useToastStore.getState().pushToast({
        level: 'error',
        title: t('Could not reset the invite link'),
        message: error instanceof Error ? error.message : t('Please try again.'),
      })
    } finally {
      setBusy(false)
      setConfirming(false)
    }
  }

  if (!confirming) {
    return (
      <div className="invite-rotate">
        <button ref={triggerRef} type="button" className="copy-btn" onClick={() => setConfirming(true)}>
          {t('Reset invite link')}
        </button>
      </div>
    )
  }

  return (
    <div className="invite-rotate" role="group" aria-label={t('Reset invite link')}>
      <p className="invite-rotate__warning">
        {t('The current link and code stop working right away. People who already joined stay.')}
      </p>
      <div className="invite-unified-actions">
        <button type="button" className="copy-btn invite-rotate__confirm" disabled={busy} onClick={() => { void rotate() }}>
          {busy ? t('Resetting…') : t('Reset link')}
        </button>
        <button ref={cancelRef} type="button" className="copy-btn" disabled={busy} onClick={() => setConfirming(false)}>
          {t('Cancel')}
        </button>
      </div>
    </div>
  )
}
