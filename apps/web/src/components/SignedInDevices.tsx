import { useEffect, useState } from 'react'
import { Globe, Monitor, Smartphone } from 'lucide-react'
import { authApi } from '../api/auth'
import { getAuthErrorMessage } from '../api/client'
import type { SignedInDevice } from '../api/contracts'
import { formatDate } from '../dateFormat'
import { t } from '../i18n'
import { deviceName, lastActive } from '../signedInDevices'
import { useToastStore } from '../stores/toast'
import ConfirmDialog from './ConfirmDialog'
import { SettingsBox, SettingsButton, SettingsRow } from './settings/SettingsParts'

function DeviceIcon({ client, platform }: SignedInDevice) {
  if (['android', 'iphone', 'ipad'].includes(platform)) return <Smartphone size={18} />
  return client === 'app' ? <Monitor size={18} /> : <Globe size={18} />
}

/** Where the account is signed in, with a way to sign the other devices out. */
export default function SignedInDevices({ token }: { token: string | null }) {
  const [devices, setDevices] = useState<SignedInDevice[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  /** The sign-in that is being ended, or `all` for every other one. */
  const [ending, setEnding] = useState<string | null>(null)
  const [confirmAll, setConfirmAll] = useState(false)
  const pushToast = useToastStore((state) => state.pushToast)

  useEffect(() => {
    let current = true
    authApi.listSessions(token)
      .then(({ sessions }) => {
        if (!current) return
        setDevices(sessions)
        setError(null)
      })
      .catch((reason: unknown) => {
        if (current) setError(getAuthErrorMessage(reason).message)
      })
    return () => { current = false }
  }, [attempt, token])

  const end = async (id: string, request: () => Promise<unknown>, message: string) => {
    setEnding(id)
    try {
      await request()
      setDevices((list) => list?.filter((device) => device.current || (id !== 'all' && device.id !== id)) ?? null)
      pushToast({ level: 'info', title: t('Signed out'), message })
    } catch (reason) {
      pushToast({ level: 'error', title: t('Could not sign the device out'), message: t(getAuthErrorMessage(reason).message) })
    } finally {
      setEnding(null)
      // What the server says counts, whichever way it went.
      setAttempt((count) => count + 1)
    }
  }
  const others = devices?.some((device) => !device.current)

  return (
    <SettingsBox
      title={t('Where you are signed in')}
      action={others && (
        <SettingsButton tone="outline" disabled={ending !== null} onClick={() => setConfirmAll(true)}>{t('Sign out all others')}</SettingsButton>
      )}
    >
      {error && !devices && (
        <SettingsRow icon={<Globe size={18} />} title={t('Could not load your devices')} description={t(error)}>
          <SettingsButton onClick={() => setAttempt((count) => count + 1)}>{t('Try again')}</SettingsButton>
        </SettingsRow>
      )}
      {!error && !devices && <SettingsRow icon={<Globe size={18} />} title={t('Loading…')} />}
      {devices?.map((device) => {
        const name = deviceName(device)
        return (
          <SettingsRow
            key={device.id}
            icon={<DeviceIcon {...device} />}
            title={<>{name}{device.current && <span className="settings-badge">{t('This device')}</span>}</>}
            description={`${lastActive(device)} · ${t('Signed in on {{date}}', { date: formatDate(device.created_at) })}`}
          >
            {!device.current && (
              <SettingsButton
                aria-label={t('Sign out {{device}}', { device: name })}
                aria-busy={ending === device.id}
                disabled={ending !== null}
                onClick={() => void end(device.id, () => authApi.endSession(device.id, token), t('{{device}} is signed out.', { device: name }))}
              >
                {t('Sign out')}
              </SettingsButton>
            )}
          </SettingsRow>
        )
      })}
      {confirmAll && (
        <ConfirmDialog
          title={t('Sign out all other devices?')}
          confirmLabel={t('Sign out all others')}
          onCancel={() => setConfirmAll(false)}
          onConfirm={() => {
            setConfirmAll(false)
            void end('all', () => authApi.endOtherSessions(token), t('Only this device is still signed in.'))
          }}
        >
          <p>{t('They have to sign in again. This device stays signed in.')}</p>
        </ConfirmDialog>
      )}
    </SettingsBox>
  )
}
