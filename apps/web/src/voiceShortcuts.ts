import { t } from './i18n'
import { pushToTalkShortcutFromKey } from './globalPushToTalk'
import { getStoredVoiceMode } from './webrtc/voiceInputProfile'

/** What a key can toggle while in a voice channel. */
export type VoiceToggle = 'mute' | 'deafen'
export const VOICE_TOGGLES: readonly VoiceToggle[] = ['mute', 'deafen']

export const VOICE_SHORTCUT_STORAGE_KEYS: Record<VoiceToggle, string> = {
  mute: 'voxpery-settings-global-mute-shortcut',
  deafen: 'voxpery-settings-global-deafen-shortcut',
}
export const VOICE_SHORTCUT_EVENTS: Record<VoiceToggle, string> = {
  mute: 'voxpery-global-mute-shortcut',
  deafen: 'voxpery-global-deafen-shortcut',
}

let shortcutCaptureActive = false

const KEY_ALIASES: Record<string, string> = {
  ArrowDown: 'ArrowDown',
  ArrowLeft: 'ArrowLeft',
  ArrowRight: 'ArrowRight',
  ArrowUp: 'ArrowUp',
  Backquote: 'Backquote',
  Backslash: 'Backslash',
  BracketLeft: 'BracketLeft',
  BracketRight: 'BracketRight',
  Comma: 'Comma',
  Equal: 'Equal',
  Minus: 'Minus',
  Period: 'Period',
  Quote: 'Quote',
  Semicolon: 'Semicolon',
  Slash: 'Slash',
  Space: 'Space',
}

function shortcutKeyFromEvent(event: KeyboardEvent): string | null {
  if (/^Key[A-Z]$/.test(event.code)) return event.code.slice(3)
  if (/^Digit[0-9]$/.test(event.code)) return event.code.slice(5)
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(event.code)) return event.code
  return KEY_ALIASES[event.code] ?? null
}

export function shortcutFromKeyboardEvent(event: KeyboardEvent): string | null {
  const key = shortcutKeyFromEvent(event)
  if (!key) return null

  const modifiers: string[] = []
  if (event.ctrlKey || event.metaKey) modifiers.push('CommandOrControl')
  if (event.altKey) modifiers.push('Alt')
  if (event.shiftKey) modifiers.push('Shift')
  if (modifiers.length === 0 && !/^[A-Z0-9]$|^F([1-9]|1[0-9]|2[0-4])$/.test(key)) return null

  return [...modifiers, key].join('+')
}

export function formatVoiceShortcut(shortcut: string | null): string {
  if (!shortcut) return t('Not assigned')
  return shortcut
    .replace('CommandOrControl', 'Ctrl/Cmd')
    .replace('ArrowUp', 'Up')
    .replace('ArrowDown', 'Down')
    .replace('ArrowLeft', 'Left')
    .replace('ArrowRight', 'Right')
}

export function keyboardEventMatchesShortcut(event: KeyboardEvent, shortcut: string | null): boolean {
  if (!shortcut || event.repeat) return false
  return shortcutFromKeyboardEvent(event) === shortcut
}

export function shortcutConflictsWithPushToTalk(shortcut: string | null): boolean {
  if (!shortcut || shortcut.includes('+')) return false
  try {
    return getStoredVoiceMode() === 'push_to_talk'
      && shortcut === pushToTalkShortcutFromKey(localStorage.getItem('voxpery-settings-ptt-key') ?? 'V')
  } catch {
    return false
  }
}

export function isEditableShortcutTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable
    || target instanceof HTMLInputElement
    || target instanceof HTMLTextAreaElement
    || target instanceof HTMLSelectElement
}

export function getStoredVoiceShortcut(toggle: VoiceToggle): string | null {
  try {
    return localStorage.getItem(VOICE_SHORTCUT_STORAGE_KEYS[toggle])
  } catch {
    return null
  }
}

export function storeVoiceShortcut(toggle: VoiceToggle, shortcut: string | null): void {
  try {
    if (shortcut) {
      localStorage.setItem(VOICE_SHORTCUT_STORAGE_KEYS[toggle], shortcut)
    } else {
      localStorage.removeItem(VOICE_SHORTCUT_STORAGE_KEYS[toggle])
    }
  } catch {
    // The shortcut still works for this session.
  }
}

export function dispatchVoiceShortcut(toggle: VoiceToggle): void {
  if (shortcutCaptureActive) return
  window.dispatchEvent(new Event(VOICE_SHORTCUT_EVENTS[toggle]))
}

export function setVoiceShortcutCaptureActive(active: boolean): void {
  shortcutCaptureActive = active
}

export function resetVoiceShortcutsForTests(): void {
  shortcutCaptureActive = false
}
