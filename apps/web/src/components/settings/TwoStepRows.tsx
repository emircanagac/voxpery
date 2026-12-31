import { lazy, Suspense, useEffect, useState } from 'react'
import { List, Smartphone } from 'lucide-react'
import { authApi } from '../../api/auth'
import { getAuthErrorMessage } from '../../api/client'
import type { TwoStepStatus } from '../../api/contracts'
import { signInWithGoogleAgain } from '../../googleReauth'
import { t } from '../../i18n'
import { useToastStore } from '../../stores/toast'
import ConfirmDialog from '../ConfirmDialog'
import type { TwoStepAction } from '../TwoStepDialogs'
import { SettingsButton, SettingsRow } from './SettingsParts'

// Draws the QR code; most visits to the settings never need it.
const TwoStepDialogs = lazy(() => import('../TwoStepDialogs'))
const RECOVERY_CODES = 10

/** Two-step sign-in in the sign-in box: on or off, and the recovery codes that are left. */
export default function TwoStepRows({ needsPassword, token }: { needsPassword: boolean; token: string | null }) {
  const [status, setStatus] = useState<TwoStepStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [action, setAction] = useState<TwoStepAction | null>(null)
  const [starting, setStarting] = useState(false)
  const [askGoogle, setAskGoogle] = useState(false)
  const pushToast = useToastStore((state) => state.pushToast)

  useEffect(() => {
    let current = true
    authApi.getTwoStep(token)
      .then((next) => {
        if (!current) return
        setStatus(next)
        setError(null)
      })
      .catch((reason: unknown) => {
        if (current) setError(getAuthErrorMessage(reason).message)
      })
    return () => { current = false }
  }, [attempt, token])

  const reload = () => setAttempt((count) => count + 1)

  const start = async () => {
    setStarting(true)
    try {
      setAction({ kind: 'on', setup: await authApi.setUpTwoStep(token) })
    } catch (reason) {
      const { code, message } = getAuthErrorMessage(reason)
      if (code === 'REAUTH_REQUIRED') setAskGoogle(true)
      else pushToast({ level: 'error', title: t('Could not turn on two-step sign-in'), message: t(message) })
      reload()
    } finally {
      setStarting(false)
    }
  }

  const icon = <Smartphone size={18} />
  if (!status) {
    return (
      <SettingsRow icon={icon} title={t('Two-step sign-in')} description={error ? t(error) : t('Loading…')}>
        {error && <SettingsButton onClick={reload}>{t('Try again')}</SettingsButton>}
      </SettingsRow>
    )
  }
  return <>
    {status.enabled ? <>
      <SettingsRow
        icon={icon}
        title={<>{t('Two-step sign-in')}<span className="settings-badge">{t('On')}</span></>}
        description={t('Signing in also asks for a code from your authenticator app.')}
      >
        <SettingsButton onClick={() => setAction({ kind: 'off' })}>{t('Turn off')}</SettingsButton>
      </SettingsRow>
      <SettingsRow
        icon={<List size={18} />}
        title={t('Recovery codes')}
        description={t('{{left}} of {{total}} left. Each one signs you in once if you lose your phone.', { left: status.recovery_codes_left, total: RECOVERY_CODES })}
      >
        <SettingsButton onClick={() => setAction({ kind: 'codes' })}>{t('Get new codes')}</SettingsButton>
      </SettingsRow>
    </> : (
      <SettingsRow
        icon={icon}
        title={t('Two-step sign-in')}
        description={t('Off. When it is on, signing in also asks for a code from an app on your phone.')}
      >
        <SettingsButton tone="primary" aria-busy={starting || undefined} disabled={starting} onClick={() => void start()}>{t('Turn on')}</SettingsButton>
      </SettingsRow>
    )}
    {action && (
      <Suspense fallback={null}>
        <TwoStepDialogs action={action} needsPassword={needsPassword} token={token} onClose={() => setAction(null)} onDone={reload} />
      </Suspense>
    )}
    {askGoogle && (
      <ConfirmDialog
        title={t('Turn on two-step sign-in')}
        confirmLabel={t('Sign in with Google')}
        onCancel={() => setAskGoogle(false)}
        onConfirm={() => void signInWithGoogleAgain()}
      >
        <p>{t('Sign in with Google again first. Then come back here and turn it on.')}</p>
      </ConfirmDialog>
    )}
  </>
}
