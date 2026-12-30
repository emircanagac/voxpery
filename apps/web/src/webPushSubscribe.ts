import type { AuthToken } from './api/contracts'
import { t } from './i18n'
import { activeRegistration, pushApi } from './webPush'

export function applicationServerKey(base64url: string): Uint8Array<ArrayBuffer> {
    const base64 = base64url.replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
    const binary = atob(padded)
    const bytes = new Uint8Array(new ArrayBuffer(binary.length))
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
    return bytes
}

function sameKey(subscription: PushSubscription, key: Uint8Array): boolean {
    const current = subscription.options?.applicationServerKey
    if (!current) return false
    const bytes = new Uint8Array(current)
    return bytes.length === key.length && bytes.every((byte, index) => byte === key[index])
}

/** Whether this browser currently receives pushes from this server. */
export async function browserPushEnabled(publicKey: string): Promise<boolean> {
    const registration = await activeRegistration()
    if (!registration) return false
    try {
        const subscription = await registration.pushManager.getSubscription()
        return !!subscription && sameKey(subscription, applicationServerKey(publicKey))
    } catch {
        return false
    }
}

/** Subscribes this browser and registers it with the server. Throws with a readable message. */
export async function enableBrowserPush(publicKey: string, token: AuthToken): Promise<void> {
    const registration = await activeRegistration()
    if (!registration) throw new Error(t('Notifications when Voxpery is closed are not available in this browser.'))
    if (Notification.permission !== 'granted') {
        const permission = await Notification.requestPermission()
        if (permission !== 'granted') throw new Error(t('Allow notifications for Voxpery in your browser first.'))
    }
    const key = applicationServerKey(publicKey)
    let subscription = await registration.pushManager.getSubscription()
    // A subscription made for another server key (the server's keys changed) cannot be used.
    if (subscription && !sameKey(subscription, key)) {
        await subscription.unsubscribe()
        subscription = null
    }
    subscription ??= await registration.pushManager
        .subscribe({ userVisibleOnly: true, applicationServerKey: key })
        .catch((error: unknown) => {
            // The browser's own text is technical and always in the browser's words.
            console.warn('Push subscription failed', error)
            throw new Error(error instanceof DOMException && error.name === 'NotAllowedError'
                ? t('Allow notifications for Voxpery in your browser first.')
                : t('This browser could not turn on notifications for a closed Voxpery. Some browsers have push messages turned off in their settings.'))
        })
    await pushApi.subscribe(subscription.toJSON(), token)
}
