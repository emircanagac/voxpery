import { useState } from 'react'
import { Copy, Download, Lock, Smartphone } from 'lucide-react'
import { encode } from 'uqr'
import { authApi } from '../api/auth'
import { getAuthErrorMessage } from '../api/client'
import type { TwoStepSetup } from '../api/contracts'
import { t } from '../i18n'
import { useToastStore } from '../stores/toast'
import FormDialog, { DialogField } from './FormDialog'
import { SettingsButton } from './settings/SettingsParts'

export type TwoStepAction = { kind: 'on'; setup: TwoStepSetup } | { kind: 'off' } | { kind: 'codes' }

/** Drawn dark on white in both themes, because many apps cannot read it the other way round. */
function QrCode({ text }: { text: string }) {
  const { data, size } = encode(text, { ecc: 'M', border: 3 })
  const path = data.map((row, y) => row.map((dark, x) => dark ? `M${x} ${y}h1v1h-1z` : '').join('')).join('')
  return (
    <svg className="two-step-qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={t('QR code for your authenticator app')} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  )
}

/** Turning two-step sign-in on or off, and new recovery codes. Codes that were made are shown once, at the end. */
export default function TwoStepDialogs({ action, needsPassword, token, onClose, onDone }: {
  action: TwoStepAction
  /** Accounts that only use Google have no password to ask for. */
  needsPassword: boolean
  token: string | null
  onClose: () => void
  /** The change is made; the window may still show the recovery codes. */
  onDone: () => void
}) {
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null)
  const pushToast = useToastStore((state) => state.pushToast)

  if (recoveryCodes) return <RecoveryCodes codes={recoveryCodes} turnedOn={action.kind === 'on'} onClose={onClose} />

  const submit = async () => {
    setBusy(true)
    setError(null)
    const given = needsPassword ? password : undefined
    try {
      if (action.kind === 'off') {
        await authApi.turnOffTwoStep(code, given, token)
        pushToast({ level: 'info', title: t('Two-step sign-in is off'), message: t('Signing in no longer asks for a code.') })
        onDone()
        onClose()
        return
      }
      const made = action.kind === 'on'
        ? await authApi.turnOnTwoStep(code, given, token)
        : await authApi.renewRecoveryCodes(code, given, token)
      setRecoveryCodes(made.recovery_codes)
      onDone()
    } catch (reason) {
      setError(t(getAuthErrorMessage(reason).message))
    } finally {
      setBusy(false)
    }
  }

  const texts = {
    on: { title: t('Turn on two-step sign-in'), submit: t('Turn on') },
    off: { title: t('Turn off two-step sign-in'), submit: t('Turn off') },
    codes: { title: t('Get new recovery codes'), submit: t('Get new codes') },
  }[action.kind]
  const codeField = (
    <DialogField key="code" label={t('Code from the app')} htmlFor="two-step-code" hint={action.kind === 'on' ? undefined : t('or a recovery code')}>
      <div className="form-dialog__icon-input">
        <Smartphone size={16} aria-hidden="true" />
        <input
          id="two-step-code"
          type="text"
          inputMode={action.kind === 'on' ? 'numeric' : 'text'}
          autoComplete="one-time-code"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={20}
          value={code}
          onChange={(event) => setCode(event.target.value)}
        />
      </div>
    </DialogField>
  )
  const passwordField = needsPassword && (
    <DialogField key="password" label={t('Your password')} htmlFor="two-step-password">
      <div className="form-dialog__icon-input">
        <Lock size={16} aria-hidden="true" />
        <input id="two-step-password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />
      </div>
    </DialogField>
  )

  return (
    <FormDialog
      title={texts.title}
      submitLabel={texts.submit}
      tone={action.kind === 'off' ? 'danger' : 'primary'}
      width={460}
      disabled={!code.trim() || (needsPassword && !password)}
      busy={busy}
      error={error}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      {action.kind === 'on' && <>
        <p className="two-step-text">{t('Scan this with an authenticator app, such as Google Authenticator or 2FAS.')}</p>
        <div className="two-step-setup">
          <QrCode text={action.setup.uri} />
          <div>
            <strong>{t('Cannot scan it?')}</strong>
            <p>{t('Type this key into the app:')}</p>
            <code>{action.setup.key.match(/.{1,4}/g)?.join(' ')}</code>
          </div>
        </div>
      </>}
      {action.kind === 'off' && (
        <p className="two-step-text">{needsPassword ? t('Signing in will ask only for your password again.') : t('Signing in will no longer ask for a code.')}</p>
      )}
      {action.kind === 'codes' && <p className="two-step-text">{t('You get ten new codes. The ones you saved before stop working.')}</p>}
      {action.kind === 'on' ? [codeField, passwordField] : [passwordField, codeField]}
    </FormDialog>
  )
}

function RecoveryCodes({ codes, turnedOn, onClose }: { codes: string[]; turnedOn: boolean; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const text = `${codes.join('\n')}\n`

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setError(null)
    } catch {
      setError(t('Could not copy. Select the codes and copy them yourself.'))
    }
  }

  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'voxpery-recovery-codes.txt'
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
  }

  return (
    <FormDialog title={t('Save your recovery codes')} submitLabel={t('I saved them')} mustAnswer width={460} error={error} onSubmit={onClose} onClose={onClose}>
      <p className="two-step-text">
        {turnedOn && <>{t('Two-step sign-in is on.')} </>}
        {t('If you lose your phone, each code signs you in once. They are not shown again.')}
      </p>
      <ul className="two-step-recovery" aria-label={t('Recovery codes')}>
        {codes.map((code) => <li key={code}><code>{code}</code></li>)}
      </ul>
      <div className="two-step-actions">
        <SettingsButton onClick={() => void copy()}><Copy size={15} aria-hidden="true" />{copied ? t('Copied') : t('Copy')}</SettingsButton>
        <SettingsButton onClick={download}><Download size={15} aria-hidden="true" />{t('Download')}</SettingsButton>
      </div>
    </FormDialog>
  )
}
