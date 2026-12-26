import { t } from '../i18n'
import { tRich } from '../i18nRich'
import { useEffect, useState, type KeyboardEvent } from 'react'
import {
  checkDesktopServer,
  getDesktopServer,
  serverLabel,
  switchDesktopServer,
  type DesktopServer,
} from '../desktopServer'

type Props = {
  /** `login`: a collapsed "Advanced" link under the sign-in form; `settings`: a settings row. */
  variant: 'login' | 'settings'
}

/** Desktop only: connect to a self-hosted Voxpery server instead of voxpery.com. */
export default function CustomServerPanel({ variant }: Props) {
  const [active, setActive] = useState<DesktopServer | null>(null)
  const [open, setOpen] = useState(variant === 'settings')
  const [address, setAddress] = useState('')
  const [checked, setChecked] = useState<DesktopServer | null>(null)
  const [trusted, setTrusted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    void getDesktopServer()
      .then((server) => {
        if (!cancelled) setActive(server)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  // A server switch restarts the app once it has left voice, so its buttons stay busy until then.
  const run = async (task: () => Promise<void>, restartsApp = false) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await task()
      if (!restartsApp) setBusy(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Something went wrong.'))
      setBusy(false)
    }
  }

  const check = () => run(async () => {
    setChecked(null)
    setTrusted(false)
    setChecked(await checkDesktopServer(address))
  })
  const connect = () => run(() => switchDesktopServer(checked?.apiOrigin ?? null, trusted), true)
  const backToOfficial = () => run(() => switchDesktopServer(null, false), true)

  // The field may sit inside the sign-in form: Enter checks the server, not the password form.
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    void check()
  }

  // Settings buttons match the other settings actions (such as "Check now"); sign-in keeps its own.
  const actionClass = variant === 'settings' ? 'settings-button' : 'auth-btn'

  if (!open) {
    return (
      <button type="button" className="auth-sign-in-code-toggle" onClick={() => setOpen(true)}>
        {active ? t('Server: {{serverLabel}}', { serverLabel: serverLabel(active) }) : t('Advanced: custom server')}
      </button>
    )
  }

  return (
    <div className={variant === 'login' ? 'auth-sign-in-code custom-server-panel' : 'custom-server-panel custom-server-panel--settings'}>
      <p className="custom-server-current">
        {t('Connected to')}{' '}<strong>{serverLabel(active)}</strong>
        {active?.insecure && t(' (not encrypted)')}
      </p>
      {active && (
        <button type="button" className="auth-sign-in-code-toggle" onClick={() => void backToOfficial()} disabled={busy}>
          {t('Use voxpery.com instead (restarts Voxpery)')}
        </button>
      )}
      <label htmlFor={`custom-server-address-${variant}`} className={variant === 'settings' ? 'settings-row__title' : undefined}>
        {t('Self-hosted server address')}
      </label>
      <p className="custom-server-hint" id={`custom-server-hint-${variant}`}>
        {t('The server\'s website or its API address.')}
      </p>
      <div className="auth-sign-in-code-row">
        <input
          id={`custom-server-address-${variant}`}
          type="url"
          className={variant === 'settings' ? 'settings-input' : undefined}
          value={address}
          onChange={(event) => {
            setAddress(event.target.value)
            setChecked(null)
            setTrusted(false)
          }}
          onKeyDown={onKeyDown}
          aria-describedby={`custom-server-hint-${variant}`}
          placeholder="https://chat.example.org"
          autoComplete="off"
          spellCheck={false}
        />
        <button type="button" className={actionClass} onClick={() => void check()} disabled={busy || !address.trim()}>
          {busy && !checked ? t('Checking...') : t('Check')}
        </button>
      </div>
      {checked && (
        <div className="custom-server-confirm">
          <p>
            {checked.siteOrigin
              ? tRich('Found a Voxpery server at {{api}} (named by {{site}}).', { api: <strong>{checked.apiOrigin}</strong>, site: <strong>{checked.siteOrigin}</strong> })
              : tRich('Found a Voxpery server at {{api}}.', { api: <strong>{checked.apiOrigin}</strong> })}
            {' '}{t('Your account, messages, files and voice go to this server and its owner, not to voxpery.com. Only connect to servers you trust.')}
          </p>
          {checked.insecure && (
            <p className="custom-server-warning" role="alert">
              {t('This address is not encrypted (http). Anyone on the same network can read the traffic. Use it only for a server on this computer or your own network.')}
            </p>
          )}
          <label className="custom-server-trust">
            <input type="checkbox" checked={trusted} onChange={(event) => setTrusted(event.target.checked)} />
            {t('I trust this server')}
          </label>
          <button type="button" className={actionClass} onClick={() => void connect()} disabled={busy || !trusted}>
            {busy ? t('Connecting...') : t('Connect and restart')}
          </button>
        </div>
      )}
      {error && <div className="auth-error" role="alert">{error && t(error)}</div>}
    </div>
  )
}
