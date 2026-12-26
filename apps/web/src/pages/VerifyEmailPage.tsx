import { t } from '../i18n'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { authApi, getAuthErrorMessage } from '../api'
import { ROUTES } from '../routes'
import { useAuthStore } from '../stores/auth'
import { useDocumentTitle } from './publicPageMetadata'

type EmailVerificationRequest = ReturnType<typeof authApi.confirmEmailVerification>

const MAX_CACHED_VERIFICATION_REQUESTS = 20
const verificationRequests = new Map<string, EmailVerificationRequest>()

function confirmEmailOnce(token: string | null, verifyToken: string): EmailVerificationRequest {
  const existingRequest = verificationRequests.get(verifyToken)
  if (existingRequest) return existingRequest

  const request = authApi.confirmEmailVerification(token, verifyToken)
  if (verificationRequests.size >= MAX_CACHED_VERIFICATION_REQUESTS) {
    const oldestToken = verificationRequests.keys().next().value
    if (oldestToken) verificationRequests.delete(oldestToken)
  }
  verificationRequests.set(verifyToken, request)
  return request
}

/** What the server says about a link that is used up, unknown or too old. */
const DEAD_LINK = ['Invalid email verification token', 'Email verification token has expired']

function pageText(status: 'loading' | 'success' | 'error', verifyToken: string, message: string | undefined) {
  if (status === 'loading') return { title: t('Checking your link'), body: t('Verifying your email address...') }
  if (status === 'success') return { title: t('Your email is verified'), body: message! }
  if (!verifyToken) {
    return { title: t('This link is incomplete'), body: t('Open the newest email from Voxpery and press the button in it. You can also sign in and get a new one.') }
  }
  if (DEAD_LINK.includes(message ?? '')) {
    return { title: t('This link no longer works'), body: t('It is too old or was used before. Open the newest email from Voxpery, or sign in and get a new one.') }
  }
  return { title: t('This address could not be verified'), body: message! }
}

export default function VerifyEmailPage() {
  useDocumentTitle(t('Verify Email | Voxpery'))
  const location = useLocation()
  const navigate = useNavigate()
  const token = useAuthStore((s) => s.token)
  const user = useAuthStore((s) => s.user)
  const setUser = useAuthStore((s) => s.setUser)
  const verifyToken = useMemo(() => new URLSearchParams(location.search).get('token')?.trim() ?? '', [location.search])
  const authRef = useRef({ token, user })
  const [verificationState, setVerificationState] = useState<{
    verifyToken: string
    status: 'success' | 'error'
    message: string
  } | null>(null)
  const activeVerificationState = verificationState?.verifyToken === verifyToken ? verificationState : null
  const status = !verifyToken ? 'error' : activeVerificationState?.status ?? 'loading'
  const [request, setRequest] = useState<{ status: 'sending' | 'sent' } | { status: 'failed'; message: string } | null>(null)
  const sendAgain = async () => {
    setRequest({ status: 'sending' })
    try {
      await authApi.requestEmailVerification(token ?? null)
      setRequest({ status: 'sent' })
    } catch (error) {
      setRequest({ status: 'failed', message: getAuthErrorMessage(error).message || t('Could not send the verification email.') })
    }
  }
  const text = pageText(status, verifyToken, activeVerificationState?.message)

  useEffect(() => {
    authRef.current = { token, user }
  }, [token, user])

  useEffect(() => {
    if (!verifyToken) return

    let cancelled = false
    let redirectTimeout: number | null = null
    const { token: currentToken, user: currentUser } = authRef.current
    const verificationRequest = confirmEmailOnce(currentToken ?? null, verifyToken)

    verificationRequest
      .then(async (result) => {
        if (cancelled) return
        if (currentUser) {
          try {
            const freshUser = await authApi.getMe(currentToken ?? null)
            if (cancelled) return
            setUser(freshUser)
          } catch {
            // Keep success UX even if session refresh fails transiently.
          }
        }
        setVerificationState({
          verifyToken,
          status: 'success',
          message: result.message || t('Your email address has been verified.'),
        })
        redirectTimeout = window.setTimeout(() => {
          navigate(currentToken && currentUser ? ROUTES.home : ROUTES.login, { replace: true })
        }, 1200)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        if (currentUser) {
          authApi.getMe(currentToken ?? null)
            .then((freshUser) => {
              if (cancelled) return
            setUser(freshUser)

            if (freshUser.email_verified) {
                setVerificationState({
                  verifyToken,
                  status: 'success',
                  message: t('Your email address has already been verified.'),
                })
                redirectTimeout = window.setTimeout(() => {
                  navigate(ROUTES.home, { replace: true })
                }, 1200)
                return
              }

              setVerificationState({
                verifyToken,
                status: 'error',
                message: getAuthErrorMessage(err).message || t('Could not verify this email address.'),
              })
            })
            .catch(() => {
              if (cancelled) return
              setVerificationState({
                verifyToken,
                status: 'error',
                message: getAuthErrorMessage(err).message || t('Could not verify this email address.'),
              })
            })
          return
        }

        setVerificationState({
          verifyToken,
          status: 'error',
          message: getAuthErrorMessage(err).message || t('Could not verify this email address.'),
        })
      })

    return () => {
      cancelled = true
      if (redirectTimeout != null) window.clearTimeout(redirectTimeout)
    }
  }, [navigate, setUser, verifyToken])

  return (
    <main className="auth-page">
      <section className="auth-card verify-email">
        <img src="/voxpery-logo.svg" alt="" className="auth-logo" width={80} height={80} />
        <h1>{text.title}</h1>
        <p role="status">
          {t(text.body)}
          {status === 'success' && ` ${token && user ? t('Redirecting you back to Voxpery...') : t('Redirecting you to login...')}`}
        </p>
        {request?.status === 'sent' && <p className="verify-email__sent" role="status">{t('A new verification link is on its way. Check your inbox and spam folder.')}</p>}
        {request?.status === 'failed' && <div className="auth-error" role="alert">{t(request.message)}</div>}
        {status === 'error' && (
          <div className="verify-email__actions">
            {!user
              ? <Link className="auth-btn" to={ROUTES.login}>{t('Sign in and send a new email')}</Link>
              : user.email_verified === false && (
                <button type="button" className="auth-btn" disabled={request?.status === 'sending' || request?.status === 'sent'} onClick={() => void sendAgain()}>
                  {request?.status === 'sending' ? t('Sending...') : t('Send a new email')}
                </button>
              )}
            <Link className="auth-btn-google" to={ROUTES.home}>{t('Back to Voxpery')}</Link>
          </div>
        )}
      </section>
    </main>
  )
}
