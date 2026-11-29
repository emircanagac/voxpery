import { t } from '../i18n'
import { useState, type FormEvent, useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { authApi, getAuthErrorMessage } from '../api'
import { ROUTES } from '../routes'
import { useFeatureStore } from '../stores/features'
import AuthIntegrationStatus from '../components/AuthIntegrationStatus'

export default function ResetPasswordPage() {
    const [searchParams] = useSearchParams()
    const token = searchParams.get('token')
    const [password, setPassword] = useState('')
    const [confirmPassword, setConfirmPassword] = useState('')
    const [message, setMessage] = useState('')
    const [error, setError] = useState('')
    const [loading, setLoading] = useState(false)
    const navigate = useNavigate()
    const features = useFeatureStore((s) => s.features)
    const passwordResetEnabled = features?.password_reset_enabled === true

    useEffect(() => {
        if (!token) {
            setError(t('Invalid or missing password reset token. Please request a new link.'))
        }
    }, [token])

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault()
        setError('')
        setMessage('')
        
        if (!token) {
            setError(t('Invalid token'))
            return
        }
        
        if (password !== confirmPassword) {
            setError(t('Passwords do not match'))
            return
        }
        
        if (password.length < 8) {
            setError(t('Password must be at least 8 characters'))
            return
        }

        setLoading(true)

        try {
            const res = await authApi.resetPassword(token, password)
            setMessage(res.message)
            setTimeout(() => navigate(ROUTES.login), 3000)
        } catch (err: unknown) {
            const { message, code } = getAuthErrorMessage(err)
            setError(code ? t('{{message}} (Error code: {{code}})', { message, code }) : message || t('Failed to reset password'))
        } finally {
            setLoading(false)
        }
    }

    if (!features) {
        return (
            <main className="auth-page">
                <div className="auth-card">
                    <img src="/voxpery-logo.svg" alt={t('Voxpery')} className="auth-logo" width={80} height={80} />
                    <h1>{t('Set New Password')}</h1>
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
                    <h1>{t('Set New Password')}</h1>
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
                <h1>{t('Set New Password')}</h1>
                <p>{t('Choose a new password for your account')}</p>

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
                    <label htmlFor="reset-password-page-new-password">{t('New Password')}</label>
                    <input id="reset-password-page-new-password"
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        required
                        disabled={!token || !!message}
                    />
                </div>

                <div className="form-group">
                    <label htmlFor="reset-password-page-confirm-password">{t('Confirm Password')}</label>
                    <input id="reset-password-page-confirm-password"
                        type="password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        required
                        disabled={!token || !!message}
                    />
                </div>

                <button className="auth-btn" type="submit" disabled={loading || !token || !!message}>
                    {loading ? t('Resetting...') : t('Reset Password')}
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
