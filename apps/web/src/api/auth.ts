import { getLanguage } from '../i18n'
import { isTauri } from '../secureStorage'
import { resolvePostAuthRoute } from '../authRedirect'
import { API_TRANSFER_TIMEOUT_MS, apiDownload, apiFetch, effectiveApiBase } from './client'
import type {
    AccountDeletionPreview,
    AuthResponse,
    DeleteAccountPayload,
    EmailVerificationConfirmResponse,
    LegalConsentStatus,
    SessionResponse,
    SignedInDevice,
    TwoStepSetup,
    TwoStepStatus,
    UserPublic,
} from './contracts'
import type { RegistrationLegalAcceptance } from '../legal'

const DESKTOP_OAUTH_VERIFIER_KEY = 'voxpery.desktop.oauth.code_verifier'

interface GoogleAuthUrlOptions {
    origin?: string
    codeChallenge?: string
    intent?: 'login' | 'register'
    legal?: RegistrationLegalAcceptance
}

function base64UrlEncode(bytes: Uint8Array): string {
    let binary = ''
    for (const b of bytes) binary += String.fromCharCode(b)
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function randomPkceVerifier(length: number = 64): string {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~'
    const bytes = new Uint8Array(length)
    crypto.getRandomValues(bytes)
    let out = ''
    for (const b of bytes) {
        out += alphabet[b % alphabet.length]
    }
    return out
}

async function createDesktopPkcePair(): Promise<{ verifier: string; challenge: string }> {
    const verifier = randomPkceVerifier()
    const data = new TextEncoder().encode(verifier)
    const digest = await crypto.subtle.digest('SHA-256', data)
    const challenge = base64UrlEncode(new Uint8Array(digest))
    return { verifier, challenge }
}

export function getStoredDesktopOAuthVerifier(): string | null {
    if (typeof window === 'undefined') return null
    return window.localStorage.getItem(DESKTOP_OAUTH_VERIFIER_KEY)
}

export function clearStoredDesktopOAuthVerifier(): void {
    if (typeof window === 'undefined') return
    window.localStorage.removeItem(DESKTOP_OAUTH_VERIFIER_KEY)
}

export async function getDesktopGoogleAuthUrl(
    redirectPath: string = resolvePostAuthRoute(),
    options?: Pick<GoogleAuthUrlOptions, 'intent' | 'legal'>,
): Promise<string> {
    const { verifier, challenge } = await createDesktopPkcePair()
    if (typeof window !== 'undefined') {
        window.localStorage.setItem(DESKTOP_OAUTH_VERIFIER_KEY, verifier)
    }
    return getGoogleAuthUrl(redirectPath, {
        origin: 'voxpery://auth',
        codeChallenge: challenge,
        intent: options?.intent,
        legal: options?.legal,
    })
}

/** API-hosted Turnstile frame used by in-app desktop registration (posts the token to this window). */
export function getDesktopCaptchaFrameUrl(): string {
    const params = new URLSearchParams({ parent: window.location.origin })
    return `${effectiveApiBase()}/api/auth/captcha-frame?${params.toString()}`
}

/** URL to start Google OAuth. Redirects to Google then back to callback; frontend should use window.location or <a href>. */
export function getGoogleAuthUrl(redirectPath: string = resolvePostAuthRoute(), options?: GoogleAuthUrlOptions): string {
    const origin = options?.origin ?? (isTauri() ? 'voxpery://auth' : (typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173'))
    const params = new URLSearchParams({
        redirect: redirectPath,
        origin,
        language: getLanguage(),
    })
    if (options?.codeChallenge) {
        params.set('code_challenge', options.codeChallenge)
    }
    if (options?.intent) params.set('intent', options.intent)
    if (options?.legal) {
        params.set('terms_accepted', String(options.legal.terms_accepted))
        params.set('terms_version', options.legal.terms_version)
        params.set('privacy_notice_acknowledged', String(options.legal.privacy_notice_acknowledged))
        params.set('privacy_notice_version', options.legal.privacy_notice_version)
        params.set('kvkk_notice_acknowledged', String(options.legal.kvkk_notice_acknowledged))
        params.set('kvkk_notice_version', options.legal.kvkk_notice_version)
    }
    return `${effectiveApiBase()}/api/auth/google?${params.toString()}`
}

// A web logout clears the auth cookie in its response. Sign-in waits for it so a late
// logout response cannot delete the cookie of the newer session.
let pendingLogout: Promise<unknown> = Promise.resolve()

export const authApi = {
    getLegalDocuments: () => apiFetch<LegalConsentStatus>('/api/auth/legal-documents'),
    register: (
        username: string,
        email: string,
        password: string,
        legal: RegistrationLegalAcceptance,
        captcha_token?: string,
        invite_code?: string,
    ) =>
        pendingLogout.then(() => apiFetch<AuthResponse>('/api/auth/register', {
            method: 'POST',
            body: { username, email, password, captcha_token, invite_code, ...legal },
        })),

    login: (identifier: string, password: string) =>
        pendingLogout.then(() => apiFetch<AuthResponse>('/api/auth/login', {
            method: 'POST',
            body: { identifier, password },
        })),

    /** The second step of any sign-in: a code from the app, or a recovery code. */
    loginWithCode: (challenge: string, code: string) =>
        apiFetch<AuthResponse>('/api/auth/login/two-step', {
            method: 'POST',
            body: { challenge, code },
        }),

    getTwoStep: (token: string | null) =>
        apiFetch<TwoStepStatus>('/api/auth/two-step', { token: token ?? undefined }),

    /** A new key for an authenticator app. Nothing changes until `turnOnTwoStep`. */
    setUpTwoStep: (token: string | null) =>
        apiFetch<TwoStepSetup>('/api/auth/two-step/setup', { method: 'POST', token: token ?? undefined }),

    /** Accounts without a password leave it out in these three. */
    turnOnTwoStep: (code: string, password: string | undefined, token: string | null) =>
        apiFetch<{ recovery_codes: string[] }>('/api/auth/two-step/enable', {
            method: 'POST',
            body: { code, password },
            token: token ?? undefined,
        }),

    turnOffTwoStep: (code: string, password: string | undefined, token: string | null) =>
        apiFetch<void>('/api/auth/two-step/disable', {
            method: 'POST',
            body: { code, password },
            token: token ?? undefined,
        }),

    renewRecoveryCodes: (code: string, password: string | undefined, token: string | null) =>
        apiFetch<{ recovery_codes: string[] }>('/api/auth/two-step/recovery-codes', {
            method: 'POST',
            body: { code, password },
            token: token ?? undefined,
        }),

    /** Desktop-only: exchange short-lived OAuth code from deep-link into JWT + user payload. */
    exchangeDesktopOAuthCode: (code: string, codeVerifier: string) =>
        apiFetch<AuthResponse>('/api/auth/desktop-exchange', {
            method: 'POST',
            body: { code, code_verifier: codeVerifier },
        }),

    /** token optional: web uses httpOnly cookie when null. */
    updateStatus: (status: 'online' | 'dnd' | 'invisible', token: string | null) =>
        apiFetch<UserPublic>('/api/auth/status', {
            method: 'PATCH',
            body: { status },
            token: token ?? undefined,
        }),

    getMe: (token: string | null) =>
        apiFetch<UserPublic>('/api/auth/me', { token: token ?? undefined }),

    getSession: (token: string | null) =>
        apiFetch<SessionResponse>('/api/auth/session', { token: token ?? undefined }),

    /** Where the account is signed in, this device first. */
    listSessions: (token: string | null) =>
        apiFetch<{ sessions: SignedInDevice[] }>('/api/auth/sessions', { token: token ?? undefined }),

    endSession: (id: string, token: string | null) =>
        apiFetch<void>(`/api/auth/sessions/${encodeURIComponent(id)}`, { method: 'DELETE', token: token ?? undefined }),

    /** Signs out every device but this one. */
    endOtherSessions: (token: string | null) =>
        apiFetch<{ signed_out: number }>('/api/auth/sessions', { method: 'DELETE', token: token ?? undefined }),

    getLegalConsent: (token: string | null) =>
        apiFetch<LegalConsentStatus>('/api/auth/legal-consent', {
            token: token ?? undefined,
        }),

    acknowledgeLegalConsent: (
        payload: {
            terms_accepted: boolean
            terms_version: string
            privacy_notice_acknowledged: boolean
            privacy_notice_version: string
            kvkk_notice_acknowledged: boolean
            kvkk_notice_version: string
        },
        token: string | null,
    ) =>
        apiFetch<LegalConsentStatus>('/api/auth/legal-consent', {
            method: 'POST',
            body: payload,
            token: token ?? undefined,
        }),

    /** GET /api/auth/check-username?username=xxx — returns { available: boolean }. */
    checkUsername: (username: string, token: string | null) =>
        apiFetch<{ available: boolean }>(
            `/api/auth/check-username?username=${encodeURIComponent(username.trim())}`,
            { token: token ?? undefined },
        ),

    /** token optional: web uses httpOnly cookie when null. */
    updateProfile: (
        payload: {
            avatar_url?: string
            clear_avatar?: boolean
            /** A `data:` image. */
            banner?: string
            clear_banner?: boolean
            dm_privacy?: 'everyone' | 'friends'
            username?: string
            about_me?: string
            /** At most 80 characters; an empty text removes the status message. */
            status_text?: string
            /** Without it the new status message stays until it is changed. */
            status_duration_secs?: number
        },
        token: string | null,
    ) =>
        apiFetch<UserPublic>('/api/auth/profile', {
            method: 'PATCH',
            body: payload,
            token: token ?? undefined,
            // A GIF of 5 MB takes a while on a slow connection.
            ...(payload.avatar_url || payload.banner ? { timeoutMs: API_TRANSFER_TIMEOUT_MS } : {}),
        }),

    /** Clears httpOnly auth cookie (web). No token needed; call with credentials. */
    logout: (token: string | null = null) => {
        const task = apiFetch<void>('/api/auth/logout', {
            method: 'POST',
            token: token ?? undefined,
            // Sign-in waits for logout (and desktop serializes behind revocation); fail fast.
            timeoutMs: 10_000,
        })
        pendingLogout = task.catch(() => {})
        return task
    },

    /** Change password. Returns success message and clears cookie (forces re-login). */
    changePassword: (oldPassword: string, newPassword: string, token: string | null) =>
        apiFetch<{ message: string }>('/api/auth/change-password', {
            method: 'POST',
            body: { old_password: oldPassword, new_password: newPassword },
            token: token ?? undefined,
        }),

    /** Set local password for Google-only accounts. Returns refreshed auth payload. */
    setPassword: (newPassword: string, token: string | null) =>
        apiFetch<AuthResponse>('/api/auth/set-password', {
            method: 'POST',
            body: { new_password: newPassword },
            token: token ?? undefined,
        }),

    forgotPassword: (email: string) =>
        apiFetch<{ message: string }>('/api/auth/forgot-password', {
            method: 'POST',
            body: { email, language: getLanguage() },
        }),

    /** Changing to another address needs `currentPassword` (password accounts) or a recent Google sign-in. */
    requestEmailVerification: (token: string | null, email?: string, currentPassword?: string) =>
        apiFetch<UserPublic>('/api/auth/email/request-verification', {
            method: 'POST',
            body: { language: getLanguage(), ...(email ? { email } : {}), ...(email && currentPassword ? { current_password: currentPassword } : {}) },
            token: token ?? undefined,
        }),

    confirmEmailVerification: (token: string | null, tokenValue: string) =>
        apiFetch<EmailVerificationConfirmResponse>('/api/auth/email/confirm', {
            method: 'POST',
            body: { token: tokenValue },
            token: token ?? undefined,
        }),

    resetPassword: (token: string, newPassword: string) =>
        apiFetch<{ message: string }>('/api/auth/reset-password', {
            method: 'POST',
            body: { token, new_password: newPassword },
        }),

    exportData: (token: string | null, password?: string) =>
        apiDownload('/api/auth/data-export', {
            method: 'POST',
            body: { password },
            token: token ?? undefined,
        }),

    accountDeletionPreview: (token: string | null) =>
        apiFetch<AccountDeletionPreview>('/api/auth/account/deletion-preview', { token: token ?? undefined }),

    deleteAccount: (payload: DeleteAccountPayload, token: string | null) =>
        apiFetch<{ message: string }>('/api/auth/account', {
            method: 'DELETE',
            body: payload,
            token: token ?? undefined,
        }),
}
