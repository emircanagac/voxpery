import { t } from '../i18n'
import { useEffect, useMemo, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router'
import { useShallow } from 'zustand/react/shallow'
import { resolveServerIconUrl, serverApi } from '../api'
import { listInviteRules } from '../api/inviteRules'
import type { ServerRule } from '../api/contracts'
import { ROUTES } from '../routes'
import { isTauri } from '../secureStorage'
import { useAuthStore } from '../stores/auth'
import { useAppStore } from '../stores/app'
import { useFeatureStore } from '../stores/features'
import type { Server, ServerInvitePreview } from '../types'
import { useDocumentTitle } from './publicPageMetadata'

function getServerInitial(name: string) {
    return name.charAt(0).toUpperCase()
}

function memberCountLabel(count: number) {
    return count === 1 ? t('{{count}} member', { count }) : t('{{count}} members', { count })
}

export default function InvitePage() {
    const { code } = useParams<{ code: string }>()
    const navigate = useNavigate()
    const user = useAuthStore((s) => s.user)
    const token = useAuthStore((s) => s.token)
    // Signed-out web visitors see the invite first; the desktop app keeps sending them to sign-in.
    const isDesktopApp = isTauri()
    const registrationClosed = useFeatureStore((s) => s.features?.registration_mode === 'closed')
    const { setServers, setActiveServer } = useAppStore(
        useShallow((s) => ({
            setServers: s.setServers,
            setActiveServer: s.setActiveServer,
        })),
    )
    const trimmedCode = code?.trim() ?? ''
    const [preview, setPreview] = useState<ServerInvitePreview | null>(null)
    const [previewLoading, setPreviewLoading] = useState(true)
    // 'invalid': the server does not know the code; 'unreachable': the preview could not be loaded.
    const [previewError, setPreviewError] = useState<'invalid' | 'unreachable' | null>(null)
    const [rules, setRules] = useState<ServerRule[]>([])
    const [rulesLoading, setRulesLoading] = useState(true)
    const [acceptedRules, setAcceptedRules] = useState(false)
    const [joining, setJoining] = useState(false)
    const [joinError, setJoinError] = useState<string | null>(null)
    const [memberServers, setMemberServers] = useState<Server[] | null>(null)
    useDocumentTitle(preview ? t('Join {{name}} | Voxpery', { name: preview.name }) : t('Invite | Voxpery'))

    useEffect(() => {
        if (!user && isDesktopApp) return
        if (!trimmedCode) {
            setPreview(null)
            setPreviewError('invalid')
            setPreviewLoading(false)
            setRules([])
            setRulesLoading(false)
            return
        }
        setPreviewLoading(true)
        setPreviewError(null)
        serverApi
            .getInvitePreview(trimmedCode)
            .then((data) => {
                setPreview(data)
            })
            .catch((err: unknown) => {
                setPreview(null)
                const message = err instanceof Error ? err.message : ''
                setPreviewError(message.startsWith('CONNECTION_ERROR:') ? 'unreachable' : 'invalid')
            })
            .finally(() => setPreviewLoading(false))
    }, [trimmedCode, user, isDesktopApp])

    useEffect(() => {
        if (!user || !preview) return
        setRulesLoading(true)
        listInviteRules(trimmedCode, token)
            .then((data) => {
                setRules(data)
                setAcceptedRules(data.length === 0)
            })
            .catch(() => {
                setRules([])
                setAcceptedRules(true)
            })
            .finally(() => setRulesLoading(false))
    }, [preview, user, token, trimmedCode])

    useEffect(() => {
        if (!user || !preview) return
        let cancelled = false
        serverApi
            .list(token)
            .then((list) => { if (!cancelled) setMemberServers(list) })
            .catch(() => { if (!cancelled) setMemberServers(null) })
        return () => { cancelled = true }
    }, [preview, user, token])

    const alreadyMember = !!preview && !!memberServers?.some((server) => server.id === preview.id)

    const invitePath = useMemo(() => ROUTES.invite(trimmedCode || ''), [trimmedCode])
    const loginUrl = `${ROUTES.login}?redirect=${encodeURIComponent(invitePath)}`
    const registerUrl = `${ROUTES.register}?redirect=${encodeURIComponent(invitePath)}`

    const canJoin = rules.length === 0 || acceptedRules

    const joinServer = async () => {
        if (!user || !trimmedCode || !canJoin) return
        setJoinError(null)
        setJoining(true)
        try {
            const server = await serverApi.join(trimmedCode, token)
            const list = await serverApi.list(token)
            setServers(list)
            setActiveServer(server.id)
            navigate(ROUTES.servers, { replace: true })
        } catch (err: unknown) {
            setJoinError(err instanceof Error ? err.message : t('Could not join server.'))
        } finally {
            setJoining(false)
        }
    }

    const openServer = (serverId: string) => {
        if (memberServers) setServers(memberServers)
        setActiveServer(serverId)
        navigate(ROUTES.servers, { replace: true })
    }

    if (!user && isDesktopApp) {
        return <Navigate to={loginUrl} replace />
    }
    const signedOut = !user

    const heading = previewLoading
        ? t('Checking invite…')
        : previewError === 'unreachable'
            ? t('Could not load invite')
            : previewError
                ? t('Invite unavailable')
                : signedOut
                    ? t('You’re invited')
                    : alreadyMember
                        ? t('You’re already a member')
                        : t('Join server')
    const subheading = previewLoading
        ? t('Loading server details.')
        : previewError === 'unreachable'
            ? t('Could not reach the server. Check your connection and try again.')
            : previewError
                ? t('This invite may have expired or been removed. Ask for a new link.')
                : signedOut
                    ? registrationClosed
                        ? t('Sign in to join this server.')
                        : t('Create a Voxpery account or sign in to join this server.')
                    : alreadyMember
                        ? t('You are already in this server.')
                        : t('Preview the server before you join.')

    return (
        <main className="auth-page">
            <div className="auth-card invite-preview-card">
                <img src="/voxpery-logo.svg" alt={t('Voxpery')} className="auth-logo" width={80} height={80} />
                <h1>{heading}</h1>
                <p>{subheading}</p>

                {previewError ? (
                    <>
                        <div className="invite-preview-actions">
                            {signedOut && (
                                <button type="button" className="auth-btn" onClick={() => navigate(ROUTES.login)}>
                                    {t('Sign in')}
                                </button>
                            )}
                            <button
                                type="button"
                                className={signedOut ? 'btn btn-secondary' : 'auth-btn'}
                                onClick={() => navigate(ROUTES.home, { replace: true })}
                            >
                                {t('Back to Voxpery')}
                            </button>
                        </div>
                    </>
                ) : preview ? (
                    <div className="invite-preview-panel">
                        <div className="invite-preview-server">
                            <div className="invite-preview-icon">
                                {preview.icon_url ? (
                                    <img src={resolveServerIconUrl(preview.icon_url, preview.icon_grant) ?? ''} alt={preview.name} className="invite-preview-icon-image" />
                                ) : (
                                    getServerInitial(preview.name)
                                )}
                            </div>
                            <div className="invite-preview-copy">
                                <div className="invite-preview-title">{preview.name}</div>
                                {preview.description && (
                                    <div className="invite-preview-description">{preview.description}</div>
                                )}
                                <div className="invite-preview-meta">
                                    <span className="invite-preview-pill">{memberCountLabel(preview.member_count)}</span>
                                </div>
                            </div>
                        </div>

                        {signedOut || alreadyMember ? null : rulesLoading ? (
                            <div className="invite-rules-loading">{t('Loading rules...')}</div>
                        ) : rules.length > 0 ? (
                            <div className="invite-rules-section">
                                <div className="invite-rules-header">
                                    <span className="invite-rules-eyebrow">{t('Server Rules')}</span>
                                    <span className="invite-rules-count">{rules.length} {rules.length === 1 ? 'rule' : 'rules'}</span>
                                </div>
                                <ol className="invite-rules-list">
                                    {rules.map((rule, index) => (
                                        <li key={rule.id} className="invite-rule-item">
                                            <span className="invite-rule-number">{index + 1}</span>
                                            <span className="invite-rule-text">{rule.rule_text}</span>
                                        </li>
                                    ))}
                                </ol>
                                <label className="invite-rules-accept">
                                    <input
                                        type="checkbox"
                                        checked={acceptedRules}
                                        onChange={(e) => setAcceptedRules(e.target.checked)}
                                    />
                                    <span>{t('I have read and agree to the server rules')}</span>
                                </label>
                            </div>
                        ) : null}

                        {joinError && (
                            <div className="auth-error invite-preview-error" role="alert">
                                {joinError && t(joinError)}
                            </div>
                        )}

                        {signedOut ? (
                            <div className="invite-preview-actions">
                                {!registrationClosed && (
                                    <button type="button" className="auth-btn" onClick={() => navigate(registerUrl)}>
                                        {t('Create account')}
                                    </button>
                                )}
                                <button
                                    type="button"
                                    className={registrationClosed ? 'auth-btn' : 'btn btn-secondary'}
                                    onClick={() => navigate(loginUrl)}
                                >
                                    {t('Sign in')}
                                </button>
                            </div>
                        ) : (
                            <div className="invite-preview-actions">
                                {alreadyMember ? (
                                    <button type="button" className="auth-btn" onClick={() => openServer(preview.id)}>
                                        {t('Open server')}
                                    </button>
                                ) : (
                                    <button
                                        type="button"
                                        className="auth-btn"
                                        onClick={() => void joinServer()}
                                        disabled={joining || !canJoin}
                                    >
                                        {joining ? t('Joining…') : t('Join server')}
                                    </button>
                                )}
                                <button
                                    type="button"
                                    className="btn btn-secondary"
                                    onClick={() => navigate(ROUTES.home, { replace: true })}
                                >
                                    {t('Not now')}
                                </button>
                            </div>
                        )}
                    </div>
                ) : null}
            </div>
        </main>
    )
}
