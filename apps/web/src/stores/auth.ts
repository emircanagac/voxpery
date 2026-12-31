import { create } from 'zustand'
import { markStartup } from '../startupTiming'
import { createJSONStorage, persist } from 'zustand/middleware'
import { disableBrowserPush, syncBrowserPush } from '../webPush'
import { authApi } from '../api/auth'
import { getApiBase, getAuthErrorMessage, isAuthError, markAuthSessionChanged } from '../api/client'
import type { LegalConsentStatus, UserPublic } from '../api/contracts'
import { setImageProxyGrant } from '../api/imageProxyGrant'
import {
    isTauri,
    getSecureToken,
    setSecureToken,
    removeSecureToken,
    getPendingRevocations,
    setPendingRevocations,
} from '../secureStorage'

interface AuthState {
    token: string | null
    user: UserPublic | null
    /** True while we're logging out (web); prevents App from restoring session from cookie. */
    loggingOut: boolean
    sessionState: 'idle' | 'loading' | 'ready' | 'error'
    sessionError: string | null
    legalConsent: LegalConsentStatus | null
    restoreSession: () => Promise<void>
    setLegalConsent: (status: LegalConsentStatus | null, userId: string, token: string | null) => void
    setAuth: (token: string, user: UserPublic) => Promise<void>
    setUser: (user: UserPublic) => void
    setUserStatus: (status: UserPublic['status']) => void
    clearSession: () => void
    logout: () => void
}

const AUTH_STORAGE_KEY = 'voxpery-auth'
// A non-secret logout tombstone prevents restoring an undeleted credential after restart.
const DESKTOP_LOGOUT_PENDING = 'voxpery-desktop-logout-pending'
/** Per server: an unfinished sign-out elsewhere must not end the session of this one. */
const desktopLogoutPendingKey = () => `${DESKTOP_LOGOUT_PENDING}:${getApiBase()}`
// Earlier versions wrote the key without a server; such a flag applies to whichever comes next.
const hasDesktopLogoutPending = () =>
    !!localStorage.getItem(desktopLogoutPendingKey()) || !!localStorage.getItem(DESKTOP_LOGOUT_PENDING)
const clearDesktopLogoutPending = () => {
    localStorage.removeItem(desktopLogoutPendingKey())
    localStorage.removeItem(DESKTOP_LOGOUT_PENDING)
}

type SetState = (partial: Partial<AuthState> | ((s: AuthState) => Partial<AuthState>)) => void
type GetState = () => AuthState

const authSlice = (set: SetState, get: GetState): AuthState => {
    let generation = 0
    let pending: { generation: number; task: Promise<void> } | null = null
    let desktopTask: Promise<void> = Promise.resolve()
    const invalidate = () => { generation++; pending = null; markAuthSessionChanged() }
    const onDesktopQueue = (operation: () => Promise<void>) => {
        const task = desktopTask.then(operation)
        desktopTask = task.catch(() => {})
        return task
    }
    // A server or network failure must not block sign-in or sign-out: park the token for a
    // later revocation retry. Keyring failures still throw and keep the logout tombstone.
    const revokeOrPark = async (token: string) => {
        try {
            await authApi.logout(token)
        } catch {
            await setPendingRevocations([...await getPendingRevocations(), token])
        }
    }
    const retryPendingRevocations = async () => {
        const pendingTokens = await getPendingRevocations()
        if (pendingTokens.length === 0) return
        const remaining: string[] = []
        for (const pendingToken of pendingTokens) {
            try {
                await authApi.logout(pendingToken)
            } catch {
                remaining.push(pendingToken)
            }
        }
        await setPendingRevocations(remaining)
    }
    const cleanupDesktopSession = async (revoke = true) => {
        const storedToken = await getSecureToken()
        if (revoke && storedToken) await revokeOrPark(storedToken)
        await removeSecureToken()
    }
    return {
        token: null,
        user: null,
        loggingOut: false,
        sessionState: 'idle',
        sessionError: null,
        legalConsent: null,
        restoreSession: () => {
            if (pending?.generation === generation) return pending.task
            if (get().loggingOut) return Promise.resolve()
            const request = generation
            set({ sessionState: 'loading', sessionError: null, legalConsent: null })
            const task = (async () => {
                try {
                    const desktop = isTauri()
                    if (desktop) void onDesktopQueue(retryPendingRevocations).catch(() => {})
                    if (desktop && hasDesktopLogoutPending()) {
                        await onDesktopQueue(cleanupDesktopSession)
                        if (request === generation) {
                            clearDesktopLogoutPending()
                            set({ token: null, user: null, sessionState: 'ready', sessionError: null })
                        }
                        return
                    }
                    const token = desktop ? get().token ?? await getSecureToken() : null
                    if (desktop) markStartup('keyring')
                    if (request !== generation) return
                    if (desktop && !token) {
                        set({ token: null, user: null, sessionState: 'ready' })
                        return
                    }
                    const session = await authApi.getSession(token)
                    markStartup('session')
                    if (request !== generation) return
                    if (!session.legal_consent) throw new Error('The server did not return session document status.')
                    setImageProxyGrant(session.image_proxy?.grant)
                    set({
                        token, user: session.user, legalConsent: session.legal_consent,
                        sessionState: 'ready', sessionError: null,
                    })
                    if (!session.legal_consent.required) void syncBrowserPush(session.user.id, session.session_id, token)
                } catch (error) {
                    if (request !== generation) return
                    if (isAuthError(error)) {
                        get().clearSession()
                    } else {
                        set({ sessionState: 'error', sessionError: getAuthErrorMessage(error).message })
                    }
                } finally {
                    if (pending?.generation === request) pending = null
                }
            })()
            pending = { generation: request, task }
            return task
        },
        setLegalConsent: (status, userId, token) => {
            if (get().user?.id === userId && get().token === token) set({ legalConsent: status })
        },
        setAuth: async (token: string, user: UserPublic) => {
            invalidate()
            const request = generation
            if (isTauri()) {
                set({ sessionState: 'loading', sessionError: null, legalConsent: null })
                try {
                    await onDesktopQueue(async () => {
                        if (request !== generation) throw new Error('Sign-in was cancelled. Please try again.')
                        if (localStorage.getItem(DESKTOP_LOGOUT_PENDING)) await cleanupDesktopSession()
                        localStorage.setItem(desktopLogoutPendingKey(), '1')
                        await setSecureToken(token)
                        if (request !== generation) throw new Error('Sign-in was cancelled. Please try again.')
                        clearDesktopLogoutPending()
                    })
                    if (request !== generation) throw new Error('Sign-in was cancelled. Please try again.')
                } catch (error) {
                    if (request === generation) set({ token: null, user: null, sessionState: 'error', sessionError: getAuthErrorMessage(error).message })
                    throw error
                }
            }
            // Web tokens remain in memory; desktop commits only after the keyring write succeeds.
            set({ token, user, legalConsent: null, sessionState: 'idle', sessionError: null, loggingOut: false })
        },
        setUser: (user: UserPublic) => {
            if (get().user?.id !== user.id) {
                invalidate()
                set({ legalConsent: null, sessionState: 'idle', sessionError: null })
            }
            set({ user })
        },
        setUserStatus: (status: UserPublic['status']) =>
            set((s) => ({
                user: s.user ? { ...s.user, status } : s.user,
            })),
        clearSession: () => {
            invalidate()
            setImageProxyGrant(null)
            const request = generation
            if (isTauri()) {
                localStorage.setItem(desktopLogoutPendingKey(), '1')
                void onDesktopQueue(removeSecureToken).then(() => {
                    if (request === generation) clearDesktopLogoutPending()
                }).catch(error => {
                    if (request === generation) set({ sessionState: 'error', sessionError: getAuthErrorMessage(error).message })
                })
            }
            set({ loggingOut: false, token: null, user: null, legalConsent: null, sessionState: 'ready', sessionError: null })
        },
        logout: () => {
            const currentToken = get().token
            invalidate()
            const request = generation
            set({ legalConsent: null, sessionState: 'ready', sessionError: null })
            if (isTauri()) {
                localStorage.setItem(desktopLogoutPendingKey(), '1')
                set({ token: null, user: null, loggingOut: true })
                void onDesktopQueue(async () => {
                    if (currentToken) await revokeOrPark(currentToken)
                    await cleanupDesktopSession(false)
                }).then(() => {
                    if (request === generation) {
                        clearDesktopLogoutPending()
                        set({ loggingOut: false })
                    }
                }).catch(error => {
                    if (request === generation) set({ loggingOut: false, sessionState: 'error', sessionError: getAuthErrorMessage(error).message })
                })
            } else {
                // Clear state immediately so UI shows login without delay. Set loggingOut so App
                // skips restoring session from cookie. Clear cookie in background.
                set({ loggingOut: true, token: null, user: null })
                // This browser stops receiving the account's notifications; the request goes
                // out while the session cookie is still valid.
                disableBrowserPush(null)
                    .then(() => authApi.logout(null))
                    .catch(() => {})
                    .finally(() => { if (request === generation) set({ loggingOut: false }) })
            }
        },
    }
}

type ProfileHint = Pick<UserPublic, 'id' | 'username' | 'avatar_url'>

/** Only what may be shown before the server session snapshot arrives; never email or settings. */
function toProfileHint(user: Partial<UserPublic> | null | undefined): ProfileHint | null {
    if (!user?.id || !user.username) return null
    return { id: user.id, username: user.username, ...(user.avatar_url ? { avatar_url: user.avatar_url } : {}) }
}

/** The app renders signed-in screens only after restoreSession replaces this placeholder. */
function userFromProfileHint(user: Partial<UserPublic> | null | undefined): UserPublic | null {
    const hint = toProfileHint(user)
    return hint ? { ...hint, email: '', email_verified: false, status: 'offline' } : null
}

/** Persist only display profile hints. Session validity and consent are restored from the server. */
export const useAuthStore = create<AuthState>()(
    persist(authSlice, {
        name: AUTH_STORAGE_KEY,
        storage: createJSONStorage(() => localStorage),
        // v3 drops email and account settings from the stored hint; older entries are rewritten.
        version: 3,
        merge: (persisted, current) => ({
            ...current,
            user: userFromProfileHint((persisted as { user?: Partial<UserPublic> | null } | null)?.user),
            token: null, legalConsent: null, sessionState: 'idle', sessionError: null, loggingOut: false,
        }),
        migrate: (persistedState) => {
            if (!persistedState || typeof persistedState !== 'object') {
                return persistedState as AuthState
            }
            const stateObj = persistedState as { token?: unknown }
            return {
                ...stateObj,
                token: null,
            } as AuthState
        },
        partialize: (state) => ({
            token: null,
            user: toProfileHint(state.user),
        }),
    })
)
