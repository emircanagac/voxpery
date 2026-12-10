import { beforeEach, describe, expect, it } from 'vitest'
import {
  dispatchGlobalPushToTalk,
  formatPushToTalkKey,
  GLOBAL_PUSH_TO_TALK_EVENT,
  pushToTalkShortcutFromKey,
  pushToTalkShortcutFromMouseButton,
  resetGlobalPushToTalkForTests,
  setGlobalPushToTalkCaptureActive,
} from './globalPushToTalk'

describe('global push-to-talk', () => {
  beforeEach(() => {
    resetGlobalPushToTalkForTests()
  })

  it('normalizes legacy key values into binding names', () => {
    expect(pushToTalkShortcutFromKey('v')).toBe('V')
    expect(pushToTalkShortcutFromKey(' ')).toBe('Space')
    expect(pushToTalkShortcutFromKey('Space')).toBe('Space')
    expect(pushToTalkShortcutFromKey('F12')).toBe('F12')
    expect(pushToTalkShortcutFromKey('Mouse4')).toBe('Mouse4')
    expect(pushToTalkShortcutFromKey('Control')).toBeNull()
  })

  it('accepts only the mouse side buttons', () => {
    expect(pushToTalkShortcutFromMouseButton(3)).toBe('Mouse4')
    expect(pushToTalkShortcutFromMouseButton(4)).toBe('Mouse5')
    for (const button of [0, 1, 2, 5]) expect(pushToTalkShortcutFromMouseButton(button)).toBeNull()
    expect(formatPushToTalkKey('Mouse5')).toBe('Mouse button 5')
    expect(formatPushToTalkKey('U')).toBe('U')
  })

  it('forwards press and release, but not while a new key is captured', () => {
    const states: string[] = []
    const listener = (event: Event) => {
      states.push((event as CustomEvent<string>).detail)
    }
    window.addEventListener(GLOBAL_PUSH_TO_TALK_EVENT, listener)
    try {
      dispatchGlobalPushToTalk('Pressed')
      dispatchGlobalPushToTalk('Released')
      setGlobalPushToTalkCaptureActive(true)
      dispatchGlobalPushToTalk('Pressed')
      expect(states).toEqual(['Pressed', 'Released'])
    } finally {
      window.removeEventListener(GLOBAL_PUSH_TO_TALK_EVENT, listener)
    }
  })
})
