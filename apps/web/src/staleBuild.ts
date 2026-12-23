import { lazy, type ComponentType, type LazyExoticComponent } from 'react'
import { t } from './i18n'
import { isTauri } from './secureStorage'
import StaleBuildPage from './components/StaleBuildPage'
import { useAppStore } from './stores/app'
import { useToastStore } from './stores/toast'

// After a deploy, a tab opened on the previous build asks for code files (chunks) of that build,
// which the server no longer has. Instead of the error screen, the page reloads once to get the
// new build, or, during a voice call, says that a new version is ready and leaves the reload to
// the user. The desktop app carries its files with it and does not use this.

const RELOAD_AT_KEY = 'voxpery-stale-build-reload-at'
/** A chunk that still fails this soon after such a reload is not a new build: let the error show. */
const RELOAD_GUARD_MS = 60_000
/** A page still here this long after it was about to be left (a download, a canceled navigation) stays. */
const LEAVING_MS = 10_000

export type StaleBuildOutcome = 'reloading' | 'notified' | 'leaving' | null

let reloading = false

// Firefox cancels the chunks that are still loading as soon as the page is being left, and reports
// them like missing ones. A reload then would replace the navigation the user asked for.
let leaving: { stays: Promise<void>; stay: () => void; timer: number } | null = null

function handleBeforeUnload(): void {
    if (leaving) {
        window.clearTimeout(leaving.timer)
    } else {
        let resolve = () => {}
        const stays = new Promise<void>((done) => { resolve = done })
        leaving = { stays, stay: resolve, timer: 0 }
    }
    leaving.timer = window.setTimeout(handlePageStays, LEAVING_MS)
}

/** The page was not left after all, or came back from the back/forward cache. */
function handlePageStays(): void {
    if (!leaving) return
    window.clearTimeout(leaving.timer)
    const { stay } = leaving
    leaving = null
    stay()
}

/** The errors browsers give for a module or CSS file of a dynamic import that cannot be loaded. */
export function isChunkLoadError(error: unknown): boolean {
    const message = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
    return /dynamically imported module|Importing a module script failed|Unable to preload CSS/i.test(message)
}

/**
 * Handles a failed chunk: 'reloading' when the page reloads, 'notified' when a call keeps it from
 * reloading and the user was told, 'leaving' when the page is being left (handled later if it
 * stays), null when the error is not a missing chunk or a reload just happened (the caller then
 * lets the error through).
 */
export function recoverFromStaleBuild(error: unknown): StaleBuildOutcome {
    if (isTauri() || !isChunkLoadError(error)) return null
    if (reloading) return 'reloading'
    if (leaving) {
        void leaving.stays.then(() => recoverFromStaleBuild(error))
        return 'leaving'
    }
    if (useAppStore.getState().joinedVoiceChannelId) {
        useToastStore.getState().pushToast({
            level: 'info',
            title: t('A new version of Voxpery is ready'),
            message: t('Reload to use it. Reloading ends your voice call.'),
            action: { label: t('Reload'), onSelect: () => window.location.reload() },
        }, Infinity)
        return 'notified'
    }
    try {
        const last = Number(window.sessionStorage.getItem(RELOAD_AT_KEY) ?? 0)
        if (Date.now() - last < RELOAD_GUARD_MS) return null
        window.sessionStorage.setItem(RELOAD_AT_KEY, String(Date.now()))
    } catch {
        // Without session storage a reload loop could not be stopped.
        return null
    }
    reloading = true
    window.location.reload()
    return 'reloading'
}

/** Vite reports a dynamic import it could not load (with its CSS) through `vite:preloadError`. */
export function installStaleBuildRecovery(): void {
    window.addEventListener('beforeunload', handleBeforeUnload)
    window.addEventListener('pageshow', handlePageStays)
    window.addEventListener('vite:preloadError', (event) => {
        recoverFromStaleBuild((event as Event & { payload?: unknown }).payload)
    })
}

/**
 * Loads the module of a lazy page. While the page reloads it stays on the loading screen; during a
 * call it shows that a new version is ready instead of the error screen.
 */
export function loadPageModule<T>(load: () => Promise<{ default: T }>): Promise<{ default: T }> {
    const recover = (error: unknown): Promise<{ default: T }> => {
        const stays = leaving?.stays
        const outcome = recoverFromStaleBuild(error)
        if (outcome === 'leaving' && stays) return stays.then(() => recover(error))
        if (outcome === 'reloading') return new Promise<never>(() => {})
        if (outcome === 'notified') return Promise.resolve({ default: StaleBuildPage as unknown as T })
        return Promise.reject(error)
    }
    return load().catch(recover)
}

/** `React.lazy` for a page of this build (see loadPageModule). */
export function lazyPage<T extends ComponentType<object>>(load: () => Promise<{ default: T }>): LazyExoticComponent<T> {
    return lazy(() => loadPageModule(load))
}

export function resetStaleBuildRecoveryForTests(): void {
    reloading = false
    if (leaving) window.clearTimeout(leaving.timer)
    leaving = null
}
