import { t } from './i18n'

export const GLOBAL_PUSH_TO_TALK_EVENT = 'voxpery-global-push-to-talk'

export type GlobalPushToTalkState = 'Pressed' | 'Released'

let shortcutCaptureActive = false

const KEY_ALIASES: Record<string, string> = {
  ' ': 'Space',
  Space: 'Space',
  Spacebar: 'Space',
  ArrowDown: 'ArrowDown',
  ArrowLeft: 'ArrowLeft',
  ArrowRight: 'ArrowRight',
  ArrowUp: 'ArrowUp',
  Backspace: 'Backspace',
  Delete: 'Delete',
  End: 'End',
  Enter: 'Enter',
  Home: 'Home',
  Insert: 'Insert',
  PageDown: 'PageDown',
  PageUp: 'PageUp',
  Tab: 'Tab',
  '`': 'Backquote',
  '\\': 'Backslash',
  '[': 'BracketLeft',
  ']': 'BracketRight',
  ',': 'Comma',
  '=': 'Equal',
  '-': 'Minus',
  '.': 'Period',
  "'": 'Quote',
  ';': 'Semicolon',
  '/': 'Slash',
  Mouse4: 'Mouse4',
  Mouse5: 'Mouse5',
}

/** The side buttons of a mouse (`MouseEvent.button` 3 and 4) can hold push-to-talk. */
export function pushToTalkShortcutFromMouseButton(button: number): string | null {
  if (button === 3) return 'Mouse4'
  if (button === 4) return 'Mouse5'
  return null
}

export function formatPushToTalkKey(key: string): string {
  if (key === 'Mouse4') return t('Mouse button {{number}}', { number: 4 })
  if (key === 'Mouse5') return t('Mouse button {{number}}', { number: 5 })
  return key
}

export function pushToTalkShortcutFromKey(key: string | null): string | null {
  if (!key) return null
  const trimmed = key.trim()
  if (!trimmed && key !== ' ') return null
  if (/^[a-z0-9]$/i.test(trimmed)) return trimmed.toUpperCase()
  if (/^F([1-9]|1[0-9]|2[0-4])$/i.test(trimmed)) return trimmed.toUpperCase()
  if (['Alt', 'Control', 'Meta', 'Shift', 'Escape'].includes(trimmed)) return null
  return KEY_ALIASES[key] ?? KEY_ALIASES[trimmed] ?? null
}

export function dispatchGlobalPushToTalk(state: GlobalPushToTalkState): void {
  if (shortcutCaptureActive) return
  window.dispatchEvent(new CustomEvent<GlobalPushToTalkState>(GLOBAL_PUSH_TO_TALK_EVENT, {
    detail: state,
  }))
}

export function setGlobalPushToTalkCaptureActive(active: boolean): void {
  shortcutCaptureActive = active
}

export function resetGlobalPushToTalkForTests(): void {
  shortcutCaptureActive = false
}
