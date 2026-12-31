import { runtimeConfig } from '../runtimeConfig'
import { noteStartupRequest } from '../startupTiming'
import { isTauri } from '../secureStorage'
import { isServerConnectionError, SERVER_TIMEOUT_MESSAGE, SERVER_UNREACHABLE_MESSAGE, ServerConnectionError } from '../connectionError'
import { t } from '../i18n'

declare global {
    interface Window {
        /** Set by the desktop shell before any script runs when a self-hosted server is chosen. */
        __VOXPERY_DESKTOP_SERVER__?: { apiBase?: string }
    }
}

/**
 * API origin of the self-hosted server the desktop app was started for, if any. The desktop shell
 * validates it and defines it (read-only) before any page script runs.
 */
export const desktopServerApiBase = (): string | undefined =>
    typeof window === 'undefined' ? undefined : window.__VOXPERY_DESKTOP_SERVER__?.apiBase

// Prefer localhost so cookie is sent after Google OAuth when frontend is at localhost:5173 (same host).
const API_BASE = desktopServerApiBase() || runtimeConfig().apiUrl || import.meta.env.VITE_API_URL || 'http://localhost:3001'
export const LEGAL_CONSENT_REQUIRED_EVENT = 'voxpery-legal-consent-required'

function isLoopbackHostname(hostname: string): boolean {
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1'
}

function isLoopbackApiBase(apiBase: string = effectiveApiBase()): boolean {
    try {
        const apiUrl = new URL(apiBase)
        return isLoopbackHostname(apiUrl.hostname)
    } catch {
        return false
    }
}

export function shouldUseTauriHttpPluginForApiBase(isDesktop: boolean, apiBase: string): boolean {
    return isDesktop && !isLoopbackApiBase(apiBase)
}

function shouldUseTauriHttpPlugin(): boolean {
    return shouldUseTauriHttpPluginForApiBase(isTauri(), effectiveApiBase())
}

/** In browser, if page is on localhost but API_BASE uses 127.0.0.1, return API base with localhost so the auth cookie is sent. */
export function effectiveApiBase(): string {
    if (typeof window === 'undefined') return API_BASE
    if (window.location.hostname === 'localhost' && API_BASE.includes('127.0.0.1')) {
        return API_BASE.replace(/127\.0\.0\.1/g, 'localhost')
    }
    return API_BASE
}

/** Exposed so UI can show which API the app is using (e.g. in connection errors). */
export function getApiBase(): string {
    return effectiveApiBase()
}

/** Ping backend /health endpoint. Returns true if server is reachable and healthy. */
export async function checkHealth(): Promise<boolean> {
    try {
        const url = `${effectiveApiBase()}/health`
        const deadline = requestDeadline(5000)
        try {
            const request = shouldUseTauriHttpPlugin()
                ? (await import('@tauri-apps/plugin-http')).fetch
                : fetch
            const res = await request(url, { method: 'GET', signal: deadline.signal })
            return res.ok
        } finally {
            deadline.clear()
        }
    } catch {
        return false
    }
}

/** True when page origin differs from API origin (e.g. localhost:5173 → api.voxpery.com). Cookie auth won't work; use Bearer token. */
export function isCrossOrigin(): boolean {
    if (typeof window === 'undefined') return false
    try {
        const apiOrigin = new URL(getApiBase()).origin
        return window.location.origin !== apiOrigin
    } catch {
        return false
    }
}


/** Token is optional: web uses httpOnly cookie when null. */
interface FetchOptions {
    method?: string
    body?: unknown
    token?: string | null
    /** Total deadline including the response body; defaults to API_REQUEST_TIMEOUT_MS. */
    timeoutMs?: number
}

const API_REQUEST_TIMEOUT_MS = 30_000
export const API_TRANSFER_TIMEOUT_MS = 60_000

/**
 * Abort a request (including its body) after `ms`. The Tauri HTTP plugin has no total
 * timeout option, but both it and browser fetch honor an AbortSignal.
 */
function requestDeadline(ms: number) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), ms)
    return { signal: controller.signal, clear: () => clearTimeout(timer) }
}

export interface DownloadResult {
    blob: Blob
    filename: string | null
}

let authFailureHandler: (() => void) | null = null

export function setAuthFailureHandler(handler: (() => void) | null) {
    authFailureHandler = handler
}

// Advances whenever the signed-in identity changes, so a 401 from a request that belongs
// to an earlier session cannot clear the current one.
let authSessionEpoch = 0

export function markAuthSessionChanged() {
    authSessionEpoch++
}

/** Servers before v1.0.0 answer a wrong current password with this 401; the session is still good. */
const WRONG_PASSWORD_BEFORE_V1 = 'Invalid credentials'

function shouldBroadcastAuthFailure(path: string): boolean {
    // Bootstrap owns its request generation; a late 401 must not clear a newer login.
    return !(
        path === '/api/auth/session' ||
        path === '/api/auth/logout' ||
        path === '/api/auth/login' ||
        path === '/api/auth/login/two-step' ||
        path === '/api/auth/register' ||
        path === '/api/auth/forgot-password' ||
        path === '/api/auth/reset-password'
    )
}

function isNetworkError(err: unknown): boolean {
    if (err instanceof TypeError && err.message === 'Failed to fetch') return true
    if (err instanceof Error) {
        const msg = err.message.toLowerCase()
        const name = (err as { name?: string }).name ?? ''
        if (msg.includes('networkerror') || msg.includes('failed to fetch') || name === 'TypeError') return true
    }
    return false
}

/** True if error indicates auth failure (401); used to avoid logout on network/server errors. */
export function isAuthError(err: unknown): boolean {
    const msg = err instanceof Error ? err.message : String(err)
    return (
        msg.includes('Authentication required') ||
        msg.includes('Invalid credentials') ||
        msg.includes('Unauthorized')
    )
}

/** Logs why the server could not be reached and gives the error the user sees. */
function connectionError(url: string, err: unknown): ServerConnectionError {
    console.warn('[Voxpery] Could not reach the server.', url, err)
    return new ServerConnectionError(SERVER_UNREACHABLE_MESSAGE, { cause: err })
}

/** The password or the Google account was right; the sign-in goes on with a code for this challenge. */
export class TwoStepRequiredError extends Error {
    readonly challenge: string

    constructor(message: string, challenge: string) {
        super(message)
        this.name = 'TwoStepRequiredError'
        this.challenge = challenge
    }
}

/** Parses API errors so login/register can show a user-friendly message and error code. */
export function getAuthErrorMessage(err: unknown): { message: string; code?: string } {
    const msg = err instanceof Error ? err.message : String(err)
    const match = msg.match(/^([A-Z_]+):(.+)$/s)
    const code = match?.[1]
    const message = match ? match[2].trim() : msg
    // In desktop raw plugin errors have no code either.
    if (isServerConnectionError(err) || (!code && isTauri() && /fetch|network|connection/i.test(msg))) {
        const shown = err instanceof ServerConnectionError || code ? message : SERVER_UNREACHABLE_MESSAGE
        // In desktop always show the API URL so the user can see if the build or custom server is wrong.
        return { code: 'CONNECTION_ERROR', message: isTauri() ? `${shown} (API: ${getApiBase()})` : shown }
    }
    return { code, message }
}

/** The text a sign-in, sign-up or password form shows for a failed request. */
export function describeAuthError(err: unknown, fallback: string): string {
    const { message, code } = getAuthErrorMessage(err)
    if (!message) return fallback
    return code && code !== 'CONNECTION_ERROR' ? t('{{message}} (Error code: {{code}})', { message: t(message), code }) : message
}

export async function apiFetch<T>(path: string, options: FetchOptions = {}): Promise<T> {
    const deadline = requestDeadline(options.timeoutMs ?? API_REQUEST_TIMEOUT_MS)
    try {
        return await apiFetchWithin<T>(path, options, deadline.signal)
    } finally {
        deadline.clear()
    }
}

async function apiFetchWithin<T>(path: string, options: FetchOptions, signal: AbortSignal): Promise<T> {
    const { method = 'GET', body, token } = options
    noteStartupRequest(path)
    const sessionEpoch = authSessionEpoch

    // An empty body announced as JSON is refused by the server.
    const headers: Record<string, string> = body ? { 'Content-Type': 'application/json' } : {}

    if (token) {
        headers['Authorization'] = `Bearer ${token}`
    }

    const url = `${effectiveApiBase()}${path}`
    const fetchOptions: RequestInit = {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
        credentials: isTauri() ? 'omit' : 'include', // desktop: no cookies; web: httpOnly cookie
        signal,
    }

    let res: Response
    try {
        if (shouldUseTauriHttpPlugin()) {
            const { fetch: tauriFetch } = await import('@tauri-apps/plugin-http')
            res = await tauriFetch(url, fetchOptions)
        } else {
            res = await fetch(url, fetchOptions)
        }
    } catch (err) {
        if (signal.aborted) throw new ServerConnectionError(SERVER_TIMEOUT_MESSAGE, { cause: err })
        if (isNetworkError(err) || isTauri()) throw connectionError(url, err)
        throw err
    }

    if (!res.ok) {
        if (res.status === 428 && typeof window !== 'undefined') {
            window.dispatchEvent(new Event(LEGAL_CONSENT_REQUIRED_EVENT))
        }
        const text = await res.text()
        const message = apiErrorMessageFromText(text, res.status)
        if (res.status === 401 && message !== WRONG_PASSWORD_BEFORE_V1 && shouldBroadcastAuthFailure(path) && sessionEpoch === authSessionEpoch) {
            authFailureHandler?.()
        }
        const challenge = res.status === 403 && twoStepChallengeFromText(text)
        throw challenge ? new TwoStepRequiredError(message, challenge) : new Error(message)
    }

    // 204: done, and nothing to read.
    return res.status === 204 ? undefined as T : res.json()
}

export async function apiDownload(path: string, options: FetchOptions = {}): Promise<DownloadResult> {
    const deadline = requestDeadline(options.timeoutMs ?? API_TRANSFER_TIMEOUT_MS)
    try {
        return await apiDownloadWithin(path, options, deadline.signal)
    } catch (err) {
        if (deadline.signal.aborted) throw new ServerConnectionError(SERVER_TIMEOUT_MESSAGE, { cause: err })
        throw err
    } finally {
        deadline.clear()
    }
}

async function apiDownloadWithin(path: string, options: FetchOptions, signal: AbortSignal): Promise<DownloadResult> {
    const { method = 'POST', body, token } = options
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (token) headers.Authorization = `Bearer ${token}`
    const url = `${effectiveApiBase()}${path}`
    const request: RequestInit = {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
        credentials: isTauri() ? 'omit' : 'include',
        signal,
    }

    let response: Response
    try {
        if (shouldUseTauriHttpPlugin()) {
            const mod = await import('@tauri-apps/plugin-http')
            response = await mod.fetch(url, request)
        } else {
            response = await fetch(url, request)
        }
    } catch (err) {
        if (!signal.aborted && (isNetworkError(err) || isTauri())) throw connectionError(url, err)
        throw err
    }
    if (!response.ok) {
        if (response.status === 428 && typeof window !== 'undefined') {
            window.dispatchEvent(new Event(LEGAL_CONSENT_REQUIRED_EVENT))
        }
        const text = await response.text()
        throw new Error(apiErrorMessageFromText(text, response.status))
    }
    const disposition = response.headers.get('content-disposition')
    const filename = disposition?.match(/filename="([^"]+)"/i)?.[1] ?? null
    return { blob: await response.blob(), filename }
}

export async function apiMultipartFetch<T>(path: string, formData: FormData, token?: string | null, timeoutMs = API_TRANSFER_TIMEOUT_MS): Promise<T> {
    const deadline = requestDeadline(timeoutMs)
    try {
        return await apiMultipartFetchWithin<T>(path, formData, token, deadline.signal)
    } catch (err) {
        if (deadline.signal.aborted) throw new ServerConnectionError(SERVER_TIMEOUT_MESSAGE, { cause: err })
        throw err
    } finally {
        deadline.clear()
    }
}

async function apiMultipartFetchWithin<T>(path: string, formData: FormData, token: string | null | undefined, signal: AbortSignal): Promise<T> {
    const sessionEpoch = authSessionEpoch
    const headers: Record<string, string> = {}
    if (token) headers['Authorization'] = `Bearer ${token}`

    const url = `${effectiveApiBase()}${path}`
    let res: Response
    try {
        if (shouldUseTauriHttpPlugin()) {
            const mod = await import('@tauri-apps/plugin-http')
            res = await mod.fetch(url, {
                method: 'POST',
                headers,
                body: formData,
                credentials: 'omit',
                signal,
            })
        } else {
            res = await fetch(url, {
                method: 'POST',
                headers,
                body: formData,
                credentials: 'include',
                signal,
            })
        }
    } catch (err) {
        if (!signal.aborted && (isNetworkError(err) || isTauri())) throw connectionError(url, err)
        throw err
    }

    if (!res.ok) {
        if (res.status === 401 && shouldBroadcastAuthFailure(path) && sessionEpoch === authSessionEpoch) {
            authFailureHandler?.()
        }
        if (res.status === 428 && typeof window !== 'undefined') {
            window.dispatchEvent(new Event(LEGAL_CONSENT_REQUIRED_EVENT))
        }
        const text = await res.text()
        const message = apiErrorMessageFromText(text, res.status)
        throw new Error(message)
    }

    return res.json()
}

/** The parts of an error an API request threw: the text for people and the server's code for it. */
export function apiErrorParts(error: unknown): { message: string; code?: string } {
    const text = error instanceof Error ? error.message : ''
    const match = text.match(/^([A-Z_]+):(.+)$/s)
    return match ? { code: match[1], message: match[2].trim() } : { message: text }
}

interface ApiErrorPayload {
    error?: string
    code?: string
    challenge?: string
}

function twoStepChallengeFromText(text: string): string | undefined {
    try {
        const json = JSON.parse(text) as ApiErrorPayload
        return json.code === 'TWO_STEP_REQUIRED' ? json.challenge : undefined
    } catch {
        return undefined
    }
}

function apiErrorMessageFromText(text: string, status: number): string {
    try {
        const json = JSON.parse(text) as ApiErrorPayload
        const message = json.error || text || `HTTP ${status}`
        return json.code ? `${json.code}:${message}` : message
    } catch {
        return text || `HTTP ${status}`
    }
}
