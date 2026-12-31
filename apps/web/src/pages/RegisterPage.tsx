import { t } from '../i18n'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import type { TurnstileInstance } from '@marsidev/react-turnstile'
import { authApi, describeAuthError, getDesktopGoogleAuthUrl, getGoogleAuthUrl, type LegalConsentStatus } from '../api'
import { useAuthStore } from '../stores/auth'
import { useAppStore } from '../stores/app'
import { useFeatureStore } from '../stores/features'
import { inviteCodeFromInput, inviteCodeFromRedirect } from '../registrationInvite'
import { isTauri } from '../secureStorage'
import { openExternalUrl } from '../openExternalUrl'
import { ROUTES } from '../routes'
import { useDocumentTitle } from './publicPageMetadata'
import { setPersistedSocialView } from '../socialView'
import { resolvePostAuthRoute, safeRedirectPath } from '../authRedirect'
import AuthIntegrationStatus from '../components/AuthIntegrationStatus'
import AuthLayout from '../components/AuthLayout'
import { isReservedUsername } from '../components/accountValidation'
import { currentLegalAcceptance } from '../legal'
import LegalAcknowledgements from '../components/LegalAcknowledgements'
import RegistrationCaptcha from '../components/RegistrationCaptcha'
import DesktopRegistrationCaptcha from '../components/DesktopRegistrationCaptcha'
import { deploymentKey } from '../runtimeConfig'
import DesktopSignInCode from '../components/DesktopSignInCode'

function GoogleLogoIcon() {
    return (
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden>
            <path fill="#4285F4" d="M16.51 8H8.98v3h4.3c-.18 1-.74 1.48-1.6 2.04v2.01h2.6a7.2 7.2 0 0 0 2.63-6.05z" />
            <path fill="#34A853" d="M8.98 17c2.16 0 3.97-.72 5.3-1.94l-2.6-2a4.4 4.4 0 0 1-2.7.94 4.5 4.5 0 0 1-4.27-3.1H1.83v2.07A7.5 7.5 0 0 0 8.98 17z" />
            <path fill="#FBBC05" d="M4.31 10.9a4.4 4.4 0 0 1 0-2.8V6.03H1.83a7.5 7.5 0 0 0 0 6.74l2.48-1.87z" />
            <path fill="#EA4335" d="M8.98 4.18c1.2 0 2.27.41 3.1 1.2l2.3-2.3A7.5 7.5 0 0 0 1.83 6.03l2.48 1.87a4.5 4.5 0 0 1 4.67-3.72z" />
        </svg>
    )
}

export default function RegisterPage() {
    useDocumentTitle(t('Create an account | Voxpery'))
    const [searchParams] = useSearchParams()
    const redirectTo = safeRedirectPath(searchParams.get('redirect'))
    const [username, setUsername] = useState('')
    const [email, setEmail] = useState('')
    const [password, setPassword] = useState('')
    const [confirmPassword, setConfirmPassword] = useState('')
    const [captchaToken, setCaptchaToken] = useState<string>('')
    const captchaRef = useRef<TurnstileInstance | undefined>(undefined)
    const [desktopCaptchaReset, setDesktopCaptchaReset] = useState(0)
    const [termsAccepted, setTermsAccepted] = useState(false)
    const [privacyAcknowledged, setPrivacyAcknowledged] = useState(false)
    const [error, setError] = useState('')
    const [loading, setLoading] = useState(false)
    const [documents, setDocuments] = useState<LegalConsentStatus | null>(null)
    const [documentError, setDocumentError] = useState('')
    const [documentAttempt, setDocumentAttempt] = useState(0)
    const [openingGoogle, setOpeningGoogle] = useState(false)
    const [inviteInput, setInviteInput] = useState('')
    useEffect(() => {
        let cancelled = false
        authApi.getLegalDocuments().then((status) => {
            if (!cancelled) { setDocuments(status); setDocumentError('') }
        }).catch(() => {
            if (!cancelled) setDocumentError(t('Legal documents could not be loaded. Please try again.'))
        })
        return () => { cancelled = true }
    }, [documentAttempt])
    const setAuth = useAuthStore((s) => s.setAuth)
    const setActiveDmChannelId = useAppStore((s) => s.setActiveDmChannelId)
    const features = useFeatureStore((s) => s.features)
    const navigate = useNavigate()
    const googleOAuthEnabled = features?.google_oauth_enabled === true
    const legalReady = !!documents && termsAccepted && privacyAcknowledged
    const registrationMode = features?.registration_mode ?? 'open'
    // An invite-only server takes the invite from the link the visitor arrived with, or asks for it.
    const redirectInvite = inviteCodeFromRedirect(redirectTo)
    const inviteCode = redirectInvite ?? inviteCodeFromInput(inviteInput)
    const inviteRequired = registrationMode === 'invite'
    const missingInviteMessage = t('Enter the invite link or code you were given.')

    const turnstileSiteKey = deploymentKey('turnstileSiteKey', import.meta.env.VITE_TURNSTILE_SITE_KEY)
    const desktopApp = isTauri()

    const handleGoogleLogin = async () => {
        if (!googleOAuthEnabled || !legalReady || !documents || loading || openingGoogle) return
        if (inviteRequired && !inviteCode) {
            setError(missingInviteMessage)
            return
        }
        // The server reads the invite from the return path, so a typed code travels as one.
        const googleRedirect = inviteRequired && inviteCode ? ROUTES.invite(inviteCode) : redirectTo
        setOpeningGoogle(true)
        setError('')
        try {
            if (isTauri()) {
                const url = await getDesktopGoogleAuthUrl(googleRedirect, {
                    intent: 'register',
                    legal: currentLegalAcceptance(documents),
                })
                await openExternalUrl(url)
            } else {
                window.location.assign(getGoogleAuthUrl(googleRedirect, { intent: 'register', legal: currentLegalAcceptance(documents) }))
            }
        } catch {
            setError(t('Could not open Google sign-in in your browser. Try again or use email/password.'))
        } finally {
            setOpeningGoogle(false)
        }
    }

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault()
        setError('')

        if (!legalReady || !documents || loading || openingGoogle) {
            setError(t('Accept the Terms of Service and acknowledge the Privacy Notice before continuing.'))
            return
        }
        if (username.length < 3) {
            setError(t('Username must be at least 3 characters'))
            return
        }
        if (password.length < 8) {
            setError(t('Password must be at least 8 characters'))
            return
        }
        if (password !== confirmPassword) {
            setError(t('Passwords do not match'))
            return
        }
        if (inviteRequired && !inviteCode) {
            setError(missingInviteMessage)
            return
        }
        if (turnstileSiteKey && !captchaToken) {
            setError(t('Please complete the CAPTCHA verification'))
            return
        }
        setLoading(true)
        try {
            const res = await authApi.register(
                username,
                email,
                password,
                currentLegalAcceptance(documents),
                captchaToken || undefined,
                inviteRequired ? inviteCode ?? undefined : undefined,
            )
            await setAuth(res.token, res.user)
            setActiveDmChannelId(null)
            setPersistedSocialView('friends')
            // Desktop: also save to secure storage
            navigate(resolvePostAuthRoute(redirectTo))
        } catch (err: unknown) {
            setCaptchaToken('')
            captchaRef.current?.reset()
            setDesktopCaptchaReset((count) => count + 1)
            setError(describeAuthError(err, t('Registration failed')))
        } finally {
            setLoading(false)
        }
    }

    if (registrationMode === 'closed') {
        return (
            <main className="auth-page">
                <div className="auth-card">
                    <Link to={ROUTES.landing} className="auth-landing-link" aria-label={t('Back to Voxpery')} title={t('Back to Voxpery')}>
                        <img src="/fox-animated.svg" alt="" className="auth-logo" width={80} height={80} />
                    </Link>
                    <h1>{t('Voxpery')}</h1>
                    <p>{t('This server is not accepting new accounts.')}</p>
                    <p className="auth-footer">
                        {t('Already have an account?')}{' '}
                        <Link to={redirectTo ? `${ROUTES.login}?redirect=${encodeURIComponent(redirectTo)}` : ROUTES.login}>{t('Sign In')}</Link>
                    </p>
                </div>
            </main>
        )
    }

    return (
        <AuthLayout introFrom={1200}>
            <form className="auth-card auth-card-register" onSubmit={handleSubmit}>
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
                <p>{t('Create an account and join your group')}</p>

                {error && (
                    <div className="auth-error" role="alert">
                        {error && t(error)}
                    </div>
                )}

                <div className="auth-register-fields">
                {inviteRequired && !redirectInvite && (
                <div className="form-group">
                    <label htmlFor="register-invite">{t('Invite link or code')}</label>
                    <input
                        id="register-invite"
                        type="text"
                        value={inviteInput}
                        onChange={(e) => setInviteInput(e.target.value)}
                        placeholder={t('Paste the invite you were given')}
                        autoComplete="off"
                        required
                    />
                </div>
                )}
                <div className="form-group">
                    <label htmlFor="register-username">{t('Username')}</label>
                    <input
                        id="register-username"
                        name="username"
                        autoComplete="username"
                        type="text"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="your_username"
                        aria-describedby="register-username-hint"
                        required
                        minLength={3}
                        maxLength={32}
                    />
                    <div id="register-username-hint" aria-live="polite">
                        {username.length > 0 && username.length < 3 && (
                            <div className="form-hint form-hint--error">{t('At least 3 characters')}</div>
                        )}
                        {username.length >= 3 && !/^[a-z0-9_.]+$/i.test(username) && (
                            <div className="form-hint form-hint--error">{t('Only letters, numbers, underscores, and periods')}</div>
                        )}
                        {username.length >= 3 && /^[a-z0-9_.]+$/i.test(username) && (username.startsWith('_') || username.startsWith('.') || username.endsWith('_') || username.endsWith('.')) && (
                            <div className="form-hint form-hint--error">{t('Cannot start or end with \'_\' or \'.\'')}</div>
                        )}
                        {username.length >= 3 && /^[a-z0-9_.]+$/i.test(username) && (username.includes('..') || username.includes('__') || username.includes('._') || username.includes('_.')) && (
                            <div className="form-hint form-hint--error">{t('Cannot contain consecutive \'_\' or \'.\'')}</div>
                        )}
                        {isReservedUsername(username) && (
                            <div className="form-hint form-hint--error">{t('This username is reserved. Choose another one.')}</div>
                        )}
                    </div>
                </div>

                <div className="form-group">
                    <label htmlFor="register-email">{t('Email')}</label>
                    <input
                        id="register-email"
                        name="email"
                        autoComplete="email"
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder={t('you@example.com')}
                        required
                    />
                </div>

                <div className="form-group">
                    <label htmlFor="register-password">{t('Password')}</label>
                    <input
                        id="register-password"
                        name="password"
                        autoComplete="new-password"
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        required
                        minLength={8}
                    />
                </div>

                <div className="form-group">
                    <label htmlFor="register-confirm-password">{t('Confirm password')}</label>
                    <input
                        id="register-confirm-password"
                        name="confirmPassword"
                        autoComplete="new-password"
                        type="password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        required
                        minLength={8}
                    />
                </div>

                </div>
                {turnstileSiteKey && !desktopApp && (
                    <RegistrationCaptcha widgetRef={captchaRef} siteKey={turnstileSiteKey} onToken={setCaptchaToken} />
                )}
                {turnstileSiteKey && desktopApp && (
                    <DesktopRegistrationCaptcha onToken={setCaptchaToken} resetSignal={desktopCaptchaReset} />
                )}

                {documentError && <div className="auth-error" role="alert">{documentError && t(documentError)}
                    <button type="button" className="btn btn-secondary" onClick={() => setDocumentAttempt((attempt) => attempt + 1)}>{t('Try again')}</button>
                </div>}
                <LegalAcknowledgements documents={documents} terms={termsAccepted} privacy={privacyAcknowledged} onTerms={setTermsAccepted} onPrivacy={setPrivacyAcknowledged} disabled={!documents || loading || openingGoogle} />

                <button className="auth-btn" type="submit" disabled={loading || openingGoogle || !legalReady || (!!turnstileSiteKey && !captchaToken)}>
                    {loading ? t('Creating account...') : t('Sign Up')}
                </button>

                <AuthIntegrationStatus />

                {googleOAuthEnabled && (
                    <>
                        <div className="auth-divider">
                            <span>{t('or')}</span>
                        </div>

                        <button
                            type="button"
                            className="auth-btn-google"
                            disabled={!legalReady || loading || openingGoogle}
                            onClick={() => void handleGoogleLogin()}
                        >
                            <GoogleLogoIcon />
                            <span>{t('Continue with Google')}</span>
                        </button>
                        {desktopApp && <DesktopSignInCode />}
                    </>
                )}

                <div className="auth-footer">
                    {t('Already have an account?')}{' '}
                    <Link
                        to={redirectTo ? `${ROUTES.login}?redirect=${encodeURIComponent(redirectTo)}` : ROUTES.login}
                    >
                        {t('Sign In')}
                    </Link>
                </div>
            </form>
        </AuthLayout>
    )
}
