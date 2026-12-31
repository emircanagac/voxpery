import { apiFetch } from './api/client'
import type { AuthToken } from './api/contracts'
import { isTauri } from './secureStorage'

/**
 * Web Push: lets the server notify this browser about direct messages and mentions while no
 * Voxpery tab is open. The subscription belongs to this browser; the server keeps it for the
 * signed-in account until sign-out or until the setting is turned off.
 */

export const pushApi = {
    subscribe: (subscription: PushSubscriptionJSON, token: AuthToken) =>
        apiFetch<void>('/api/push/subscriptions', { method: 'POST', body: subscription, token }),
    unsubscribe: (endpoint: string, token: AuthToken) =>
        apiFetch<void>('/api/push/subscriptions', { method: 'DELETE', body: { endpoint }, token }),
}

/** Push needs a service worker, which only production web builds register (not the desktop app). */
export function webPushSupported(): boolean {
    if (typeof window === 'undefined' || isTauri()) return false
    return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

export async function activeRegistration(): Promise<ServiceWorkerRegistration | null> {
    if (!webPushSupported()) return null
    try {
        const registration = await navigator.serviceWorker.getRegistration()
        return registration?.active ? registration : null
    } catch {
        return null
    }
}

/** Whose sign-in the server keeps this browser's subscription for: `<user id>:<session id>`. */
const REGISTERED_FOR_KEY = 'voxpery-push-registered-for'

/**
 * Ties the subscription this browser already has to the current sign-in. The server drops it when
 * that sign-in ends elsewhere, so a later sign-in of the same account registers it again; another
 * account does not take it over.
 */
export async function syncBrowserPush(userId: string, sessionId: string | undefined, token: AuthToken): Promise<void> {
    if (!sessionId || !webPushSupported()) return
    try {
        const registeredFor = localStorage.getItem(REGISTERED_FOR_KEY)
        const current = `${userId}:${sessionId}`
        if (registeredFor === current) return
        const registration = await activeRegistration()
        const subscription = await registration?.pushManager.getSubscription()
        if (!subscription) return
        if (registeredFor && !registeredFor.startsWith(`${userId}:`)) {
            await disableBrowserPush(token)
            return
        }
        await pushApi.subscribe(subscription.toJSON(), token)
        localStorage.setItem(REGISTERED_FOR_KEY, current)
    } catch {
        // Tried again the next time the app opens.
    }
}

/**
 * Stops pushes to this browser: tells the server first (while still signed in), then drops the
 * browser subscription. Never throws; used on sign-out too.
 */
export async function disableBrowserPush(token: AuthToken): Promise<void> {
    const registration = await activeRegistration()
    if (!registration) return
    try {
        const subscription = await registration.pushManager.getSubscription()
        if (!subscription) return
        await pushApi.unsubscribe(subscription.endpoint, token).catch(() => {
            // The push service reports the dropped subscription on the next push and the
            // server forgets it then.
        })
        await subscription.unsubscribe()
        localStorage.removeItem(REGISTERED_FOR_KEY)
    } catch {
        // Nothing more to do in this browser.
    }
}
