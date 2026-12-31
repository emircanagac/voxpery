import { t } from '../i18n'
import { tRich } from '../i18nRich'
import { useCallback, useEffect, useRef, useState } from 'react'
import { LogOut, ShieldCheck } from 'lucide-react'
import {
  authApi,
  getAuthErrorMessage,
  LEGAL_CONSENT_REQUIRED_EVENT,
  type LegalConsentStatus,
} from '../api'
import { currentLegalAcceptance, legalDocumentHref } from '../legal'
import { useAuthStore } from '../stores/auth'
import EmailVerificationGate from './EmailVerificationGate'
import AppLoading from './AppLoading'
import { DocumentLink } from './LegalAcknowledgements'

/**
 * What the screen says about the documents that changed. The Terms are accepted; the two notices
 * are only read, so nothing here may ask to accept those.
 */
function changedDocuments(status: LegalConsentStatus) {
  // A server before v1.4.0 does not say which document changed: then it may be any of them.
  const terms = status.terms_required ?? true
  const link = (document: 'terms' | 'privacy' | 'kvkk', name: string) =>
    <DocumentLink href={legalDocumentHref(status, document)}>{name}</DocumentLink>
  const notices = [
    ...(status.privacy_notice_required ?? true ? [link('privacy', t('Privacy Notice'))] : []),
    ...(status.kvkk_notice_required ?? true ? [link('kvkk', t('KVKK Aydınlatma Metni'))] : []),
  ]
  const [first, second] = notices
  if (terms) {
    const parts = { terms: link('terms', t('Terms of Service')), first, second }
    return {
      title: t('Our Terms of Service have changed'),
      text: second ? tRich('By continuing you accept the {{terms}} and confirm that you have read the {{first}} and the {{second}}.', parts)
        : first ? tRich('By continuing you accept the {{terms}} and confirm that you have read the {{first}}.', parts)
          : tRich('By continuing you accept the {{terms}}.', parts),
      button: t('Accept and continue'),
    }
  }
  return {
    title: t('Our privacy texts have changed'),
    text: second ? tRich('The {{first}} and the {{second}} have changed. Please read them before you continue.', { first, second })
      : tRich('The {{first}} has changed. Please read it before you continue.', { first }),
    button: second ? t('I have read them, continue') : t('I have read it, continue'),
  }
}

export default function LegalConsentBoundary() {
  const identity = useAuthStore((state) => `${state.user?.id}:${state.token}`)
  return <LegalConsentGate key={identity} />
}

function LegalConsentGate() {
  const token = useAuthStore((state) => state.token)
  const userId = useAuthStore((state) => state.user?.id)
  const logout = useAuthStore((state) => state.logout)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const initialStatus = useRef(useAuthStore.getState().legalConsent).current
  const [status, setStatus] = useState<LegalConsentStatus | null>(initialStatus)
  const [loading, setLoading] = useState(!initialStatus)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const requestId = useRef(0)

  const loadStatus = useCallback(async () => {
    const request = ++requestId.current
    if (userId) useAuthStore.getState().setLegalConsent(null, userId, token)
    setLoading(true)
    setError(null)
    setSubmitError(null)
    setSubmitting(false)
    try {
      const next = await authApi.getLegalConsent(token)
      if (request !== requestId.current) return
      setStatus(next)
      if (userId) useAuthStore.getState().setLegalConsent(next, userId, token)
    } catch (requestError) {
      if (request === requestId.current) setError(getAuthErrorMessage(requestError).message)
    } finally {
      if (request === requestId.current) setLoading(false)
    }
  }, [token, userId])

  useEffect(() => {
    if (!initialStatus) void loadStatus()
    const requests = requestId
    return () => { requests.current++ }
  }, [loadStatus, userId, initialStatus])

  useEffect(() => {
    const requireFreshConsent = () => void loadStatus()
    window.addEventListener(LEGAL_CONSENT_REQUIRED_EVENT, requireFreshConsent)
    return () => window.removeEventListener(LEGAL_CONSENT_REQUIRED_EVENT, requireFreshConsent)
  }, [loadStatus])

  useEffect(() => {
    if (status?.required) headingRef.current?.focus()
  }, [status?.required])

  if (loading) {
    return <AppLoading />
  }

  if (error || !status) {
    return (
      <main className="legal-consent-page">
        <section className="legal-consent-panel" aria-labelledby="legal-consent-error-title">
          <ShieldCheck aria-hidden="true" size={28} />
          <h1 id="legal-consent-error-title">{t('Legal documents could not be checked')}</h1>
          <p>{error || t('The server did not return a legal-document status.')}</p>
          <div className="legal-consent-actions">
            <button type="button" className="btn btn-secondary" onClick={logout}>
              <LogOut aria-hidden="true" size={16} />
              {t('Log out')}
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void loadStatus()}>
              {t('Try again')}
            </button>
          </div>
        </section>
      </main>
    )
  }

  if (!status.required) return <EmailVerificationGate />

  const submit = async () => {
    if (submitting) return
    const request = requestId.current
    setSubmitting(true)
    setSubmitError(null)
    try {
      const nextStatus = await authApi.acknowledgeLegalConsent(currentLegalAcceptance(status), token)
      if (request === requestId.current) {
        setStatus(nextStatus)
        if (userId) useAuthStore.getState().setLegalConsent(nextStatus, userId, token)
      }
    } catch (requestError) {
      if (request === requestId.current) setSubmitError(getAuthErrorMessage(requestError).message)
    } finally {
      if (request === requestId.current) setSubmitting(false)
    }
  }

  const { title, text, button } = changedDocuments(status)

  return (
    <main className="legal-consent-page">
      <section
        className="legal-consent-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="legal-consent-title"
        aria-describedby="legal-consent-description"
      >
        <div className="legal-consent-heading-icon" aria-hidden="true">
          <ShieldCheck size={24} />
        </div>
        <h1 id="legal-consent-title" ref={headingRef} tabIndex={-1}>{title}</h1>
        <p id="legal-consent-description">{text}</p>

        {submitError && <div className="pw-hint pw-hint-warn" role="alert">{submitError && t(submitError)}</div>}

        <div className="legal-consent-actions">
          <button type="button" className="btn btn-secondary" onClick={logout} disabled={submitting}>
            <LogOut aria-hidden="true" size={16} />
            {t('Log out')}
          </button>
          <button type="button" className="btn btn-primary" disabled={submitting} onClick={() => void submit()}>
            {submitting ? t('Saving...') : button}
          </button>
        </div>
      </section>
    </main>
  )
}
