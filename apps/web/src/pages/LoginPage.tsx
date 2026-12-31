import { t } from '../i18n'
import { lazy, Suspense, useEffect, useState, type FormEvent, type MouseEvent } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import { authApi, describeAuthError, getAuthErrorMessage, getDesktopGoogleAuthUrl, getGoogleAuthUrl, TwoStepRequiredError } from '../api'
import type { AuthResponse } from '../api/contracts'
import { useAuthStore } from '../stores/auth'
import { useAppStore } from '../stores/app'
import { useFeatureStore } from '../stores/features'
import { isTauri } from '../secureStorage'
import { openExternalUrl } from '../openExternalUrl'
import { ROUTES } from '../routes'
import { useDocumentTitle } from './publicPageMetadata'
import { setPersistedSocialView } from '../socialView'
import { googleOAuthErrorMessage, resolvePostAuthRoute, safeRedirectPath, takeExpiredSession, twoStepChallenge, twoStepRoute } from '../authRedirect'
import AuthIntegrationStatus from '../components/AuthIntegrationStatus'
import AuthLayout from '../components/AuthLayout'
import DesktopSignInCode from '../components/DesktopSignInCode'
import TwoStepCodeForm from '../components/TwoStepCodeForm'
import CustomServerPanel from '../components/CustomServerPanel'

const DesktopUpdateNotice = lazy(() => import('../components/DesktopUpdateNotice'))

function GoogleLogoIcon() {
    return (
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden>
            <path
                fill="#4285F4"
                d="M16.51 8H8.98v3h4.3c-.18 1-.74 1.48-1.6 2.04v2.01h2.6a7.2 7.2 0 0 0 2.63-6.05z"
            />
            <path
                fill="#34A853"
                d="M8.98 17c2.16 0 3.97-.72 5.3-1.94l-2.6-2a4.4 4.4 0 0 1-2.7.94 4.5 4.5 0 0 1-4.27-3.1H1.83v2.07A7.5 7.5 0 0 0 8.98 17z"
            />
            <path
                fill="#FBBC05"
                d="M4.31 10.9a4.4 4.4 0 0 1 0-2.8V6.03H1.83a7.5 7.5 0 0 0 0 6.74l2.48-1.87z"
            />
            <path
                fill="#EA4335"
                d="M8.98 4.18c1.2 0 2.27.41 3.1 1.2l2.3-2.3A7.5 7.5 0 0 0 1.83 6.03l2.48 1.87a4.5 4.5 0 0 1 4.67-3.72z"
            />
        </svg>
    )
}

export default function LoginPage() {
    useDocumentTitle(t('Sign in | Voxpery'))
    const location = useLocation()
    const [searchParams] = useSearchParams()
    const [expiredSession] = useState(() => takeExpiredSession())
    const redirectTo = safeRedirectPath(searchParams.get('redirect')) ?? expiredSession?.returnTo
    const oauthError = googleOAuthErrorMessage(searchParams.get('error'))
    const [identifier, setIdentifier] = useState('')
    const [password, setPassword] = useState('')
    const [error, setError] = useState(oauthError)
    useEffect(() => { setError(oauthError) }, [oauthError, location.key])
    /** Why the code step was left. */
    const [expired, setExpired] = useState('')
    const [loading, setLoading] = useState(false)
    const setAuth = useAuthStore((s) => s.setAuth)
    const setActiveDmChannelId = useAppStore((s) => s.setActiveDmChannelId)
    const features = useFeatureStore((s) => s.features)
    const navigate = useNavigate()
    const googleOAuthEnabled = features?.google_oauth_enabled === true
    const passwordResetEnabled = features?.password_reset_enabled === true
    const googleAuthHref = isTauri() ? '#' : getGoogleAuthUrl(redirectTo)

    const handleGoogleLogin = async (e: MouseEvent<HTMLAnchorElement>) => {
        if (!googleOAuthEnabled) {
            e.preventDefault()
            setError(t('Google sign-in is disabled on this server.'))
            return
        }
        if (isTauri()) {
            e.preventDefault()
            setError('')
            try {
                const url = await getDesktopGoogleAuthUrl(redirectTo)
                await openExternalUrl(url)
            } catch {
                setError(t('Could not open Google sign-in in your browser. Try again or use email/password.'))
            }
        }
    }

    const challenge = twoStepChallenge(location.hash)
    const signInAgain = () => navigate({ pathname: ROUTES.login, search: location.search }, { replace: true })

    const enter = async ({ token, user }: AuthResponse) => {
        await setAuth(token, user)
        setActiveDmChannelId(null)
        setPersistedSocialView('friends')
        // The page with the used challenge must not stay behind the back button.
        navigate(resolvePostAuthRoute(redirectTo), { replace: challenge !== null })
    }

    const handleCode = async (code: string) => {
        try {
            await enter(await authApi.loginWithCode(challenge!, code))
        } catch (err: unknown) {
            const { code: reason, message } = getAuthErrorMessage(err)
            if (reason !== 'TWO_STEP_EXPIRED') throw err
            setPassword('')
            setExpired(message)
            signInAgain()
        }
    }

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault()
        setError('')
        setExpired('')
        setLoading(true)

        try {
            await enter(await authApi.login(identifier, password))
        } catch (err: unknown) {
            if (err instanceof TwoStepRequiredError) {
                navigate(twoStepRoute(err.challenge, redirectTo))
                return
            }
            setError(describeAuthError(err, t('Login failed')))
        } finally {
            setLoading(false)
        }
    }

    if (challenge) {
        return (
            <AuthLayout introFrom={960}>
                <TwoStepCodeForm key={challenge} onCode={handleCode} onBack={signInAgain} />
            </AuthLayout>
        )
    }

    const shownError = error || expired
    return (
        <AuthLayout introFrom={960}>
            <form className="auth-card" onSubmit={handleSubmit}>
                <div className="auth-head">
                    <Link
                        to={ROUTES.landing}
                        className="auth-landing-link"
                        aria-label={t('Back to Voxpery')}
                        title={t('Back to Voxpery')}
                    >
                        <img src="/fox-animated.svg" alt="" className="auth-logo" width={80} height={80} />
                    </Link>
                    <h1>{t('Voxpery')}</h1>
                </div>
                <p>{t('Sign in to get back to your group')}</p>

                {isTauri() && (
                    <Suspense fallback={null}>
                        <DesktopUpdateNotice />
                    </Suspense>
                )}

                {expiredSession && !shownError && (
                    <div className="auth-notice" role="status">
                        {t('Your session ended. Sign in again to continue where you left off.')}
                    </div>
                )}

                {shownError && (
                    <div className="auth-error" role="alert">
                        {t(shownError)}
                    </div>
                )}

                <div className="form-group">
                    <label htmlFor="login-identifier">{t('Email or Username')}</label>
                    <input
                        id="login-identifier"
                        name="username"
                        autoComplete="username"
                        type="text"
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        placeholder={t('you@example.com or your_username')}
                        required
                    />
                </div>

                <div className="form-group">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <label htmlFor="login-password">{t('Password')}</label>
                        {passwordResetEnabled && (
                            <Link
                                to={ROUTES.forgotPassword}
                                style={{ fontSize: '0.8em', cursor: 'pointer', color: 'var(--text-link)' }}
                            >
                                {t('Forgot password?')}
                            </Link>
                        )}
                    </div>
                    <input
                        id="login-password"
                        name="password"
                        autoComplete="current-password"
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        required
                    />
                </div>

                <button className="auth-btn" type="submit" disabled={loading}>
                    {loading ? t('Signing in...') : t('Sign In')}
                </button>

                <AuthIntegrationStatus />

                {googleOAuthEnabled && (
                    <>
                        <div className="auth-divider">
                            <span>{t('or')}</span>
                        </div>

                        <a
                            href={googleAuthHref}
                            className="auth-btn-google"
                            onClick={handleGoogleLogin}
                        >
                            <GoogleLogoIcon />
                            <span>{t('Continue with Google')}</span>
                        </a>
                        {isTauri() && <DesktopSignInCode />}
                    </>
                )}

                {isTauri() && <CustomServerPanel variant="login" />}

                <div className="auth-footer">
                    {t('Don\'t have an account?')}{' '}
                    <Link
                        to={redirectTo ? `${ROUTES.register}?redirect=${encodeURIComponent(redirectTo)}` : ROUTES.register}
                    >
                        {t('Sign Up')}
                    </Link>
                </div>
            </form>
        </AuthLayout>
    )
}
