import { dispatchGlobalMuteShortcut, isEditableShortcutTarget } from './globalMuteShortcut'
import { dispatchGlobalPushToTalk } from './globalPushToTalk'
import { isTauri } from './secureStorage'

/**
 * Desktop app: push-to-talk and the microphone shortcut in other applications. The shell only
 * watches input (it never takes a key away from other applications) and reports the assigned
 * bindings as events. The page turns it on while the user is in a voice channel.
 */

const PUSH_TO_TALK_EVENT = 'voxpery://push-to-talk'
const MUTE_SHORTCUT_EVENT = 'voxpery://mute-shortcut'

export type DesktopInputBindings = {
  pushToTalk: string | null
  muteShortcut: string | null
}

/** `systemWide` is false where the shell cannot see other applications' keys (Wayland, macOS
 * without the Input Monitoring permission); the page then handles the bindings while focused. */
export type DesktopInputListenerStatus = {
  systemWide: boolean
  needsPermission: boolean
}

let eventListeners: Promise<void> | null = null
let appliedBindings: string | null = null
let listenerStatus: DesktopInputListenerStatus | null = null
let pending: Promise<unknown> = Promise.resolve()

function onMuteShortcut() {
  // A key typed into a Voxpery text field stays text, as in the browser.
  if (document.hasFocus() && isEditableShortcutTarget(document.activeElement)) return
  dispatchGlobalMuteShortcut()
}

function listenForBindingEvents(): Promise<void> {
  eventListeners ??= import('@tauri-apps/api/event')
    .then(async ({ listen }) => {
      await listen<string>(PUSH_TO_TALK_EVENT, (event) => {
        if (event.payload === 'Pressed' || event.payload === 'Released') dispatchGlobalPushToTalk(event.payload)
      })
      await listen(MUTE_SHORTCUT_EVENT, onMuteShortcut)
    })
    .catch((error: unknown) => {
      eventListeners = null
      throw error
    })
  return eventListeners
}

async function apply(bindings: DesktopInputBindings): Promise<DesktopInputListenerStatus | null> {
  const key = JSON.stringify([bindings.pushToTalk, bindings.muteShortcut])
  if (key === appliedBindings) return listenerStatus
  const active = Boolean(bindings.pushToTalk || bindings.muteShortcut)
  if (active) await listenForBindingEvents()
  const { invoke } = await import('@tauri-apps/api/core')
  const status = await invoke<DesktopInputListenerStatus>('desktop_set_input_bindings', {
    pushToTalk: bindings.pushToTalk,
    muteShortcut: bindings.muteShortcut,
  })
  appliedBindings = key
  listenerStatus = active ? status : null
  return listenerStatus
}

/** Sets the bindings the desktop shell listens for; both null stops listening. Calls run in
 * order. Resolves to the listener's status, or null when it is off or this is not the desktop app. */
export function setDesktopInputBindings(bindings: DesktopInputBindings): Promise<DesktopInputListenerStatus | null> {
  if (!isTauri()) return Promise.resolve(null)
  const result = pending.then(() => apply(bindings))
  pending = result.catch(() => undefined)
  return result
}

/** Whether the focused page must handle the bindings itself: the listener is on but cannot see
 * keys outside Voxpery. */
export function desktopBindingsNeedFocusedHandling(): boolean {
  return Boolean(listenerStatus && !listenerStatus.systemWide)
}

export function resetDesktopInputListenerForTests(): void {
  eventListeners = null
  appliedBindings = null
  listenerStatus = null
  pending = Promise.resolve()
}
