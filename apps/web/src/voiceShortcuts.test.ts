import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  dispatchVoiceShortcut,
  formatVoiceShortcut,
  getStoredVoiceShortcut,
  VOICE_SHORTCUT_EVENTS,
  keyboardEventMatchesShortcut,
  shortcutConflictsWithPushToTalk,
  resetVoiceShortcutsForTests,
  setVoiceShortcutCaptureActive,
  shortcutFromKeyboardEvent,
  storeVoiceShortcut,
} from './voiceShortcuts'

function keyEvent(code: string, options: KeyboardEventInit = {}) {
  return new KeyboardEvent('keydown', { code, ...options })
}

describe('voice shortcuts', () => {
  beforeEach(() => {
    localStorage.clear()
    resetVoiceShortcutsForTests()
  })

  it('accepts single keys and normalizes cross-platform control keys', () => {
    expect(shortcutFromKeyboardEvent(keyEvent('KeyM'))).toBe('M')
    expect(shortcutFromKeyboardEvent(keyEvent('KeyF'))).toBe('F')
    expect(shortcutFromKeyboardEvent(keyEvent('F5'))).toBe('F5')
    expect(shortcutFromKeyboardEvent(keyEvent('ArrowLeft'))).toBeNull()
    expect(shortcutFromKeyboardEvent(keyEvent('KeyM', { ctrlKey: true, shiftKey: true })))
      .toBe('CommandOrControl+Shift+M')
    expect(shortcutFromKeyboardEvent(keyEvent('KeyM', { metaKey: true, shiftKey: true })))
      .toBe('CommandOrControl+Shift+M')
  })

  it('formats and matches stored shortcuts without repeating', () => {
    const shortcut = 'CommandOrControl+Shift+M'
    expect(formatVoiceShortcut(shortcut)).toBe('Ctrl/Cmd+Shift+M')
    expect(keyboardEventMatchesShortcut(keyEvent('KeyM', { ctrlKey: true, shiftKey: true }), shortcut)).toBe(true)
    expect(keyboardEventMatchesShortcut(keyEvent('KeyM', { ctrlKey: true, shiftKey: true, repeat: true }), shortcut)).toBe(false)
    expect(keyboardEventMatchesShortcut(keyEvent('KeyF'), 'F')).toBe(true)
    expect(keyboardEventMatchesShortcut(keyEvent('KeyF', { ctrlKey: true }), 'F')).toBe(false)
  })

  it.each(['KeyA', 'KeyZ', 'Digit0', 'Digit9', 'F1', 'F24'])('captures the supported single key %s', (code) => {
    expect(shortcutFromKeyboardEvent(keyEvent(code))).toBe(code.replace(/^Key|^Digit/, ''))
  })

  it.each(['Space', 'ArrowUp', 'Slash', 'Backquote'])('captures %s with modifiers, not as a bare key', (code) => {
    expect(shortcutFromKeyboardEvent(keyEvent(code))).toBeNull()
    expect(shortcutFromKeyboardEvent(keyEvent(code, { ctrlKey: true }))).toBe(`CommandOrControl+${code}`)
  })

  it.each(['Escape', 'ShiftLeft', 'ControlLeft', 'Numpad1', 'Enter', 'Tab'])('does not silently assign unsupported %s', (code) => {
    expect(shortcutFromKeyboardEvent(keyEvent(code))).toBeNull()
  })

  it('detects single-key push-to-talk conflicts', () => {
    localStorage.setItem('voxpery-settings-voice-mode', 'push_to_talk')
    localStorage.setItem('voxpery-settings-ptt-key', 'V')
    expect(shortcutConflictsWithPushToTalk('V')).toBe(true)
    expect(shortcutConflictsWithPushToTalk('F')).toBe(false)
    expect(shortcutConflictsWithPushToTalk('Control+V')).toBe(false)
  })

  it('stores and clears the shortcut, and dispatches nothing while a new one is captured', () => {
    const listener = vi.fn()
    window.addEventListener(VOICE_SHORTCUT_EVENTS.mute, listener)
    try {
      storeVoiceShortcut('mute', 'F5')
      expect(getStoredVoiceShortcut('mute')).toBe('F5')
      setVoiceShortcutCaptureActive(true)
      dispatchVoiceShortcut('mute')
      expect(listener).not.toHaveBeenCalled()
      setVoiceShortcutCaptureActive(false)
      dispatchVoiceShortcut('mute')
      dispatchVoiceShortcut('deafen')
      expect(listener).toHaveBeenCalledOnce()
      expect(getStoredVoiceShortcut('deafen')).toBeNull()
      storeVoiceShortcut('mute', null)
      expect(getStoredVoiceShortcut('mute')).toBeNull()
    } finally {
      window.removeEventListener(VOICE_SHORTCUT_EVENTS.mute, listener)
    }
  })
})
