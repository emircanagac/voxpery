import { useCallback, useEffect, useState } from 'react'
import { isTauri } from '../secureStorage'
import { setDesktopInputBindings, type DesktopInputListenerStatus } from '../desktopInputListener'
import { t } from '../i18n'
import { useToastStore } from '../stores/toast'
import {
  formatVoiceShortcut,
  getStoredVoiceShortcut,
  setVoiceShortcutCaptureActive,
  shortcutFromKeyboardEvent,
  storeVoiceShortcut,
  VOICE_TOGGLES,
  type VoiceToggle,
} from '../voiceShortcuts'

type PerToggle<T> = Record<VoiceToggle, T>
const NONE: PerToggle<null> = { mute: null, deafen: null }

/** Why a key that already belongs to one of these cannot be given to something else. */
export function takenByVoiceToggle(toggle: VoiceToggle): string {
  return toggle === 'mute'
    ? t('This key already toggles microphone mute. Choose another key.')
    : t('This key already turns the sound off and on. Choose another key.')
}

/**
 * The mute and deafen shortcuts on this device: what is assigned, choosing a new key, and handing
 * the keys to the desktop shell while in a voice channel.
 */
export function useVoiceShortcuts({ inVoice, pushToTalkKey }: { inVoice: boolean; pushToTalkKey: string | null }) {
  const pushToast = useToastStore((s) => s.pushToast)
  const [assigned, setAssigned] = useState<PerToggle<string | null>>(() => ({
    mute: getStoredVoiceShortcut('mute'),
    deafen: getStoredVoiceShortcut('deafen'),
  }))
  const [errors, setErrors] = useState<PerToggle<string | null>>(NONE)
  const [capturing, setCapturing] = useState<VoiceToggle | null>(null)
  const [desktopStatus, setDesktopStatus] = useState<DesktopInputListenerStatus | null>(null)
  const { mute, deafen } = assigned

  const capture = useCallback((toggle: VoiceToggle | null) => {
    setErrors(NONE)
    setCapturing(toggle)
  }, [])

  const save = useCallback((toggle: VoiceToggle, shortcut: string | null) => {
    const other = VOICE_TOGGLES.find((entry) => entry !== toggle && assigned[entry] === shortcut)
    const taken = !shortcut ? null
      : shortcut === pushToTalkKey ? t('This key is also assigned to push-to-talk. Choose another shortcut.')
        : other ? takenByVoiceToggle(other) : null
    if (taken) {
      setErrors({ ...NONE, [toggle]: taken })
      return
    }
    storeVoiceShortcut(toggle, shortcut)
    setAssigned((current) => ({ ...current, [toggle]: shortcut }))
    capture(null)
    const text = toggle === 'mute'
      ? {
          updated: t('Mute shortcut updated'),
          cleared: t('Mute shortcut cleared'),
          ready: t('{{value}} is ready to toggle your microphone.', { value: formatVoiceShortcut(shortcut) }),
          gone: isTauri()
            ? t('The global microphone shortcut is no longer assigned.')
            : t('The microphone shortcut for this tab is no longer assigned.'),
        }
      : {
          updated: t('Deafen shortcut updated'),
          cleared: t('Deafen shortcut cleared'),
          ready: t('{{value}} is ready to turn your sound off and on.', { value: formatVoiceShortcut(shortcut) }),
          gone: t('No key turns your sound off any more.'),
        }
    pushToast({
      level: 'info',
      title: shortcut ? text.updated : text.cleared,
      message: shortcut ? text.ready : text.gone,
    })
  }, [assigned, capture, pushToTalkKey, pushToast])

  useEffect(() => {
    if (!capturing) return
    setVoiceShortcutCaptureActive(true)
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.repeat) return
      if (event.key === 'Escape') {
        capture(null)
        return
      }
      const shortcut = shortcutFromKeyboardEvent(event)
      if (shortcut) save(capturing, shortcut)
      else setErrors({ ...NONE, [capturing]: t('Choose a letter, number, function key, or a shortcut with modifiers.') })
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      setVoiceShortcutCaptureActive(false)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [capture, capturing, save])

  // Desktop: the shell watches the bindings in other applications only while the user is in a
  // voice channel; it never takes the keys away from them.
  useEffect(() => {
    if (!isTauri()) return
    // Push-to-talk wins over an older shortcut on the same key.
    const free = (shortcut: string | null) => (shortcut === pushToTalkKey ? null : shortcut)
    void setDesktopInputBindings({
      pushToTalk: inVoice ? pushToTalkKey : null,
      muteShortcut: inVoice ? free(mute) : null,
      deafenShortcut: inVoice ? free(deafen) : null,
    })
      .then((status) => {
        if (status) setDesktopStatus(status)
      })
      .catch(() => {
        const unavailable = t('This shortcut is unavailable. Choose another combination.')
        setErrors({ mute: mute && unavailable, deafen: deafen && unavailable })
      })
  }, [deafen, inVoice, mute, pushToTalkKey])

  useEffect(() => () => {
    void setDesktopInputBindings({ pushToTalk: null, muteShortcut: null, deafenShortcut: null })
  }, [])

  const error = (toggle: VoiceToggle) => errors[toggle]
    ?? (assigned[toggle] && assigned[toggle] === pushToTalkKey
      ? t('This key is also assigned to push-to-talk. Choose another shortcut.')
      : null)

  return { assigned, error, capturing, capture, save, desktopStatus }
}

export type VoiceShortcuts = ReturnType<typeof useVoiceShortcuts>
