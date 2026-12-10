import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  dispatchGlobalMuteShortcut,
  formatGlobalMuteShortcut,
  getStoredGlobalMuteShortcut,
  GLOBAL_MUTE_SHORTCUT_EVENT,
  keyboardEventMatchesShortcut,
  muteShortcutConflictsWithPushToTalk,
  resetGlobalMuteShortcutForTests,
  setGlobalMuteShortcutCaptureActive,
  shortcutFromKeyboardEvent,
  storeGlobalMuteShortcut,
} from './globalMuteShortcut'

function keyEvent(code: string, options: KeyboardEventInit = {}) {
  return new KeyboardEvent('keydown', { code, ...options })
}

describe('global mute shortcut', () => {
  beforeEach(() => {
    localStorage.clear()
    resetGlobalMuteShortcutForTests()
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
    expect(formatGlobalMuteShortcut(shortcut)).toBe('Ctrl/Cmd+Shift+M')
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
    expect(muteShortcutConflictsWithPushToTalk('V')).toBe(true)
    expect(muteShortcutConflictsWithPushToTalk('F')).toBe(false)
    expect(muteShortcutConflictsWithPushToTalk('Control+V')).toBe(false)
  })

  it('stores and clears the shortcut, and dispatches nothing while a new one is captured', () => {
    const listener = vi.fn()
    window.addEventListener(GLOBAL_MUTE_SHORTCUT_EVENT, listener)
    try {
      storeGlobalMuteShortcut('F5')
      expect(getStoredGlobalMuteShortcut()).toBe('F5')
      setGlobalMuteShortcutCaptureActive(true)
      dispatchGlobalMuteShortcut()
      expect(listener).not.toHaveBeenCalled()
      setGlobalMuteShortcutCaptureActive(false)
      dispatchGlobalMuteShortcut()
      expect(listener).toHaveBeenCalledOnce()
      storeGlobalMuteShortcut(null)
      expect(getStoredGlobalMuteShortcut()).toBeNull()
    } finally {
      window.removeEventListener(GLOBAL_MUTE_SHORTCUT_EVENT, listener)
    }
  })
})
