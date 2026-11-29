import { t } from '../i18n'
import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { authApi, getAuthErrorMessage } from '../api'
import { ROUTES } from '../routes'
import { useFeatureStore } from '../stores/features'
import AuthIntegrationStatus from '../components/AuthIntegrationStatus'

export default function ForgotPasswordPage() {
    const [email, setEmail] = useState('')
    const [message, setMessage] = useState('')
    const [error, setError] = useState('')
    const [loading, setLoading] = useState(false)
    const navigate = useNavigate()
    const features = useFeatureStore((s) => s.features)
    const passwordResetEnabled = features?.password_reset_enabled === true

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault()
        setError('')
        setMessage('')
        setLoading(true)

        try {
            const res = await authApi.forgotPassword(email)
            setMessage(res.message)
        } catch (err: unknown) {
            const { message, code } = getAuthErrorMessage(err)
            setError(code ? t('{{message}} (Error code: {{code}})', { message, code }) : message || t('Failed to request password reset'))
        } finally {
            setLoading(false)
        }
    }

    if (!features) {
        return (
            <main className="auth-page">
                <div className="auth-card">
                    <img src="/voxpery-logo.svg" alt={t('Voxpery')} className="auth-logo" width={80} height={80} />
                    <h1>{t('Reset Password')}</h1>
                    <AuthIntegrationStatus
                        loadingMessage={t("Checking password recovery availability...")}
                        errorMessage={t("We couldn't check password recovery right now. Retry in a moment.")}
                    />

                    <div className="auth-footer" style={{ marginTop: '1.5rem' }}>
                        <a onClick={() => navigate(ROUTES.login)} style={{ cursor: 'pointer', color: 'var(--text-link)' }}>
                            {t('Back to Login')}
                        </a>
                    </div>
                </div>
            </main>
        )
    }

    if (!passwordResetEnabled) {
        return (
            <main className="auth-page">
                <div className="auth-card">
                    <img src="/voxpery-logo.svg" alt={t('Voxpery')} className="auth-logo" width={80} height={80} />
                    <h1>{t('Reset Password')}</h1>
                    <p>{t('Password reset is not available because this server has not configured email delivery.')}</p>

                    <div className="auth-footer" style={{ marginTop: '1.5rem' }}>
                        <a onClick={() => navigate(ROUTES.login)} style={{ cursor: 'pointer', color: 'var(--text-link)' }}>
                            {t('Back to Login')}
                        </a>
                    </div>
                </div>
            </main>
        )
    }

    return (
        <main className="auth-page">
            <form className="auth-card" onSubmit={handleSubmit}>
                <img src="/voxpery-logo.svg" alt={t('Voxpery')} className="auth-logo" width={80} height={80} />
                <h1>{t('Reset Password')}</h1>
                <p>{t('Enter your email to receive a reset link')}</p>

                {error && (
                    <div className="auth-error" role="alert">
                        {error && t(error)}
                    </div>
                )}
                {message && (
                    <div style={{ padding: '0.75rem', backgroundColor: 'color-mix(in srgb, var(--text-positive) 10%, transparent)', color: 'var(--text-positive)', borderRadius: '6px', marginBottom: '1rem', fontSize: '0.9em' }}>
                        {message}
                    </div>
                )}

                <div className="form-group">
                    <label htmlFor="forgot-password-page-email">{t('Email')}</label>
                    <input id="forgot-password-page-email"
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder={t('user@example.com')}
                        required
                    />
                </div>

                <button className="auth-btn" type="submit" disabled={loading}>
                    {loading ? t('Sending...') : t('Send Reset Link')}
                </button>

                <div className="auth-footer" style={{ marginTop: '1.5rem' }}>
                    <a onClick={() => navigate(ROUTES.login)} style={{ cursor: 'pointer', color: 'var(--text-link)' }}>
                        {t('Back to Login')}
                    </a>
                </div>
            </form>
        </main>
    )
}
