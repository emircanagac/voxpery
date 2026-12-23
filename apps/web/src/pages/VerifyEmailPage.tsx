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
  const message = !verifyToken
    ? t('This verification link is missing a token.')
    : activeVerificationState?.message ?? t('Verifying your email address...')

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
      <section className="auth-card" style={{ maxWidth: 520 }}>
        <h1>{t('Verify Email')}</h1>
        <p role="status">{t(message)}</p>
        {status === 'success' && (
          <p className="auth-success">
            {token && user ? t('Redirecting you back to Voxpery...') : t('Redirecting you to login...')}
          </p>
        )}
        {status === 'error' && (
          <div style={{ display: 'grid', gap: 12, marginTop: 20 }}>
            <Link className="btn btn-primary" to={ROUTES.login}>
              {t('Go to login')}
            </Link>
            <Link className="btn btn-secondary" to={ROUTES.home}>
              {t('Back to app')}
            </Link>
          </div>
        )}
      </section>
    </main>
  )
}
