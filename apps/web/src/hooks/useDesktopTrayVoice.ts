import { useEffect, useMemo, useRef } from 'react'
import { t } from '../i18n'
import { isTauri } from '../secureStorage'
import { useAppStore } from '../stores/app'

const ACTION_EVENT = 'voxpery://tray-voice-action'

export type TrayVoiceState = {
  channelName: string
  muted: boolean
  deafened: boolean
  /** A moderator switched it off, or there is no microphone to switch. */
  muteLocked: boolean
  deafenLocked: boolean
}

type TrayVoiceActions = { mute: () => void; deafen: () => void; leave: () => void }

/** What the desktop app shows for a call (`TrayVoice` in `apps/desktop/src-tauri/src/tray.rs`). */
export function trayVoicePayload({ channelName, muted, deafened, muteLocked, deafenLocked }: TrayVoiceState, speaking: boolean) {
  return {
    icon: deafened ? 'deafened' : muted ? 'muted' : speaking ? 'speaking' : 'voice',
    tooltip: `Voxpery: ${deafened
      ? t('{{channelName}}, deafened', { channelName })
      : muted ? t('{{channelName}}, microphone off', { channelName }) : channelName}`,
    menu: {
      channel: channelName,
      mute: { text: t('Mute microphone'), checked: muted, enabled: !muteLocked },
      deafen: { text: t('Deafen'), checked: deafened, enabled: !deafenLocked },
      leave: t('Leave voice'),
    },
  }
}

/** One call at a time, so a late "speaking" cannot overtake the end of the call. */
let lastCall: Promise<unknown> = Promise.resolve()

function updateTray(voice: ReturnType<typeof trayVoicePayload> | null) {
  lastCall = lastCall
    .then(() => import('@tauri-apps/api/core'))
    .then(({ invoke }) => invoke('desktop_update_tray_voice', { voice }))
    .catch(() => undefined)
}

/** Desktop app: shows the call in the tray icon, its tooltip and its menu. `voice` is null while not in voice. */
export function useDesktopTrayVoice(voice: TrayVoiceState | null, actions: TrayVoiceActions) {
  const desktop = useMemo(() => isTauri(), [])
  const actionsRef = useRef(actions)
  useEffect(() => { actionsRef.current = actions })

  useEffect(() => {
    if (!desktop) return
    let stopped = false
    let unlisten: (() => void) | null = null
    void import('@tauri-apps/api/event')
      .then(({ listen }) => listen<keyof TrayVoiceActions>(ACTION_EVENT, ({ payload }) => actionsRef.current[payload]?.()))
      .then((stop) => {
        if (stopped) stop()
        else unlisten = stop
      })
      .catch(() => undefined)
    return () => {
      stopped = true
      unlisten?.()
    }
  }, [desktop])

  const speaks = (state: { voiceLocalSpeaking: boolean; voiceMediaLost: boolean }) => state.voiceLocalSpeaking && !state.voiceMediaLost
  // The object is new on every render; its content decides whether the tray changes.
  const key = voice && JSON.stringify(voice)
  useEffect(() => {
    if (!desktop) return
    // Also clears what a page that was reloaded during a call left behind.
    if (!key) {
      updateTray(null)
      return
    }
    const current = JSON.parse(key) as TrayVoiceState
    updateTray(trayVoicePayload(current, speaks(useAppStore.getState())))
    return useAppStore.subscribe((state, previous) => {
      if (speaks(state) !== speaks(previous)) updateTray(trayVoicePayload(current, speaks(state)))
    })
  }, [desktop, key])
  useEffect(() => (desktop ? () => updateTray(null) : undefined), [desktop])
}
