import { useState, type FormEvent } from 'react'
import { describeAuthError } from '../api'
import { t } from '../i18n'

/** The second step of signing in: the code of the app, or a recovery code when the phone is lost. */
export default function TwoStepCodeForm({ onCode, onBack }: {
  onCode: (code: string) => Promise<void>
  onBack: () => void
}) {
  const [recovery, setRecovery] = useState(false)
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await onCode(code)
    } catch (reason) {
      setError(describeAuthError(reason, t('Login failed')))
      setCode('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="auth-card" onSubmit={submit}>
      <div className="auth-head">
        <span className="auth-landing-link">
          <img src="/fox-animated.svg" alt="" className="auth-logo" width={80} height={80} />
        </span>
        <h1>{t('Voxpery')}</h1>
      </div>
      <p>{recovery ? t('Enter one of the recovery codes you saved') : t('Enter the code from your authenticator app')}</p>
      {error && <div className="auth-error" role="alert">{t(error)}</div>}
      <div className="form-group">
        <label htmlFor="two-step-code">{recovery ? t('Recovery code') : t('6-digit code')}</label>
        <input
          key={recovery ? 'recovery' : 'app'}
          id="two-step-code"
          className="two-step-code"
          type="text"
          inputMode={recovery ? 'text' : 'numeric'}
          autoComplete={recovery ? 'off' : 'one-time-code'}
          autoCapitalize="none"
          spellCheck={false}
          maxLength={20}
          autoFocus
          value={code}
          onChange={(event) => setCode(event.target.value)}
          required
        />
      </div>
      <button className="auth-btn" type="submit" disabled={busy}>
        {busy ? t('Signing in...') : t('Continue')}
      </button>
      <button type="button" className="auth-sign-in-code-toggle" onClick={() => { setRecovery(!recovery); setCode(''); setError('') }}>
        {recovery ? t('Use a code from your app') : t('Lost your phone? Use a recovery code')}
      </button>
      <button type="button" className="auth-sign-in-code-toggle" onClick={onBack}>{t('Back to sign in')}</button>
    </form>
  )
}
