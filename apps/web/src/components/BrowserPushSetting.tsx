import { t } from '../i18n'
import { useEffect, useState } from 'react'
import { BellRing } from 'lucide-react'
import type { ToastItem } from '../stores/toast'
import { SettingsRow, SettingsSwitch } from './settings/SettingsParts'
import { useFeatureStore } from '../stores/features'
import { watchPushNotificationPermission } from '../pushNotifications'
import { disableBrowserPush, webPushSupported } from '../webPush'
import { browserPushEnabled, enableBrowserPush } from '../webPushSubscribe'

/**
 * Settings row for notifications while no Voxpery tab is open. Shown only when the server has
 * push keys and this browser can receive pushes.
 */
export default function BrowserPushSetting({
  token,
  pushToast,
}: {
  token: string | null
  pushToast: (toast: Omit<ToastItem, 'id'>, ttlMs?: number) => void
}) {
  const publicKey = useFeatureStore((s) => s.features?.web_push_public_key ?? null)
  const [enabled, setEnabled] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!publicKey) return
    let cancelled = false
    const check = () => void browserPushEnabled(publicKey).then((value) => {
      if (!cancelled) setEnabled(value)
    })
    check()
    const stopWatching = watchPushNotificationPermission(check)
    return () => {
      cancelled = true
      stopWatching()
    }
  }, [publicKey])

  if (!publicKey || !webPushSupported()) return null

  const toggle = async () => {
    setBusy(true)
    try {
      if (enabled) {
        await disableBrowserPush(token)
        setEnabled(false)
      } else {
        await enableBrowserPush(publicKey, token)
        setEnabled(true)
      }
    } catch (error) {
      pushToast({
        level: 'error',
        title: t('Could not turn on notifications'),
        message: error instanceof Error ? error.message : t('Please try again.'),
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingsRow
      icon={<BellRing size={18} />}
      title={t('Notifications when Voxpery is closed')}
      description={t("Get direct messages and mentions on this device even when no Voxpery tab is open. Only the sender's name is sent, never the message.")}
    >
      <SettingsSwitch checked={enabled} label={t('Notifications when Voxpery is closed')} disabled={busy} busy={busy} onChange={() => { void toggle() }} />
    </SettingsRow>
  )
}
