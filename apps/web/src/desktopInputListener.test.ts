import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  desktopBindingsNeedFocusedHandling,
  resetDesktopInputListenerForTests,
  setDesktopInputBindings,
} from './desktopInputListener'
import { VOICE_SHORTCUT_EVENTS } from './voiceShortcuts'
import { GLOBAL_PUSH_TO_TALK_EVENT } from './globalPushToTalk'

const tauri = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(),
  handlers: new Map<string, (event: { payload: unknown }) => void>(),
}))

vi.mock('@tauri-apps/api/core', () => ({ invoke: tauri.invoke }))
vi.mock('@tauri-apps/api/event', () => ({ listen: tauri.listen }))

const SYSTEM_WIDE = { systemWide: true, needsPermission: false }
const OFF = { pushToTalk: null, muteShortcut: null, deafenShortcut: null }

function setTauri(enabled: boolean) {
  const target = window as Window & { __TAURI_INTERNALS__?: unknown }
  if (enabled) target.__TAURI_INTERNALS__ = {}
  else delete target.__TAURI_INTERNALS__
}

describe('desktop input listener', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    tauri.handlers.clear()
    tauri.invoke.mockResolvedValue(SYSTEM_WIDE)
    tauri.listen.mockImplementation(async (name: string, handler: (event: { payload: unknown }) => void) => {
      tauri.handlers.set(name, handler)
      return () => tauri.handlers.delete(name)
    })
    resetDesktopInputListenerForTests()
    setTauri(true)
  })

  afterEach(() => {
    setTauri(false)
    document.body.replaceChildren()
  })

  it('does nothing in the browser', async () => {
    setTauri(false)
    await expect(setDesktopInputBindings({ pushToTalk: 'U', muteShortcut: null, deafenShortcut: null })).resolves.toBeNull()
    expect(tauri.invoke).not.toHaveBeenCalled()
  })

  it('hands the bindings to the shell once and turns the listener off', async () => {
    await expect(setDesktopInputBindings({ pushToTalk: 'U', muteShortcut: 'CommandOrControl+Shift+M', deafenShortcut: null }))
      .resolves.toEqual(SYSTEM_WIDE)
    await setDesktopInputBindings({ pushToTalk: 'U', muteShortcut: 'CommandOrControl+Shift+M', deafenShortcut: null })
    expect(tauri.invoke).toHaveBeenCalledOnce()
    expect(tauri.invoke).toHaveBeenCalledWith('desktop_set_input_bindings', {
      pushToTalk: 'U',
      muteShortcut: 'CommandOrControl+Shift+M',
      deafenShortcut: null,
    })
    expect([...tauri.handlers.keys()]).toEqual(['voxpery://push-to-talk', 'voxpery://mute-shortcut', 'voxpery://deafen-shortcut'])

    await expect(setDesktopInputBindings(OFF)).resolves.toBeNull()
    expect(tauri.invoke).toHaveBeenLastCalledWith('desktop_set_input_bindings', OFF)
  })

  it('applies changes in the order they were made', async () => {
    let finishFirst: (value: unknown) => void = () => {}
    tauri.invoke.mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve }))
    const first = setDesktopInputBindings({ pushToTalk: 'U', muteShortcut: null, deafenShortcut: null })
    const second = setDesktopInputBindings(OFF)
    await vi.waitFor(() => expect(tauri.invoke).toHaveBeenCalledOnce())
    finishFirst(SYSTEM_WIDE)
    await first
    await second
    expect(tauri.invoke.mock.calls.map((call) => call[1])).toEqual([{ pushToTalk: 'U', muteShortcut: null, deafenShortcut: null }, OFF])
  })

  it('forwards push-to-talk and the mute shortcut, but not a key typed into a text field', async () => {
    await setDesktopInputBindings({ pushToTalk: 'U', muteShortcut: 'M', deafenShortcut: null })
    const pushToTalk: string[] = []
    const onPushToTalk = (event: Event) => pushToTalk.push((event as CustomEvent<string>).detail)
    const onMute = vi.fn()
    const onDeafen = vi.fn()
    window.addEventListener(VOICE_SHORTCUT_EVENTS.deafen, onDeafen)
    window.addEventListener(GLOBAL_PUSH_TO_TALK_EVENT, onPushToTalk)
    window.addEventListener(VOICE_SHORTCUT_EVENTS.mute, onMute)
    const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    try {
      tauri.handlers.get('voxpery://push-to-talk')?.({ payload: 'Pressed' })
      tauri.handlers.get('voxpery://push-to-talk')?.({ payload: 'Bogus' })
      tauri.handlers.get('voxpery://push-to-talk')?.({ payload: 'Released' })
      expect(pushToTalk).toEqual(['Pressed', 'Released'])

      tauri.handlers.get('voxpery://mute-shortcut')?.({ payload: 'Pressed' })
      expect(onMute).toHaveBeenCalledOnce()

      const input = document.createElement('textarea')
      document.body.append(input)
      input.focus()
      tauri.handlers.get('voxpery://mute-shortcut')?.({ payload: 'Pressed' })
      expect(onMute).toHaveBeenCalledOnce()

      // Typing in another application, while Voxpery's text field keeps its focus inside.
      hasFocus.mockReturnValue(false)
      tauri.handlers.get('voxpery://mute-shortcut')?.({ payload: 'Pressed' })
      expect(onMute).toHaveBeenCalledTimes(2)

      tauri.handlers.get('voxpery://deafen-shortcut')?.({ payload: 'Pressed' })
      expect(onMute).toHaveBeenCalledTimes(2)
      expect(onDeafen).toHaveBeenCalledOnce()
    } finally {
      hasFocus.mockRestore()
      window.removeEventListener(VOICE_SHORTCUT_EVENTS.deafen, onDeafen)
      window.removeEventListener(GLOBAL_PUSH_TO_TALK_EVENT, onPushToTalk)
      window.removeEventListener(VOICE_SHORTCUT_EVENTS.mute, onMute)
    }
  })

  it('leaves the bindings to the focused page where the shell cannot see other apps', async () => {
    expect(desktopBindingsNeedFocusedHandling()).toBe(false)
    tauri.invoke.mockResolvedValueOnce({ systemWide: false, needsPermission: false })
    await setDesktopInputBindings({ pushToTalk: 'U', muteShortcut: 'F9', deafenShortcut: null })
    expect(desktopBindingsNeedFocusedHandling()).toBe(true)
    await setDesktopInputBindings(OFF)
    expect(desktopBindingsNeedFocusedHandling()).toBe(false)
  })

  it('keeps the previous bindings when the shell rejects new ones', async () => {
    await setDesktopInputBindings({ pushToTalk: 'U', muteShortcut: null, deafenShortcut: null })
    tauri.invoke.mockRejectedValueOnce('invalid push-to-talk key')
    await expect(setDesktopInputBindings({ pushToTalk: 'Escape', muteShortcut: null, deafenShortcut: null })).rejects.toBe('invalid push-to-talk key')
    await setDesktopInputBindings({ pushToTalk: 'U', muteShortcut: null, deafenShortcut: null })
    expect(tauri.invoke).toHaveBeenCalledTimes(2)
  })
})
