import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isTauri } from '../secureStorage'
import { useAppStore } from '../stores/app'
import { useDesktopTrayVoice, type TrayVoiceState } from './useDesktopTrayVoice'

const desktop = vi.hoisted(() => ({
  shown: [] as Array<{ icon: string; tooltip: string; menu: { mute: { checked: boolean; enabled: boolean } } } | null>,
  choose: (() => {}) as (action: string) => void,
}))

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (_command: string, { voice }) => { desktop.shown.push(voice) }),
}))
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (_event: string, handler: (event: { payload: string }) => void) => {
    desktop.choose = (payload) => handler({ payload })
    return () => { desktop.choose = () => {} }
  }),
}))
vi.mock('../secureStorage', () => ({ isTauri: vi.fn() }))

const call: TrayVoiceState = { channelName: 'General', muted: false, deafened: false, muteLocked: false, deafenLocked: false }
const actions = { mute: vi.fn(), deafen: vi.fn(), leave: vi.fn() }
const render = (voice: TrayVoiceState | null) => renderHook(
  (props: { voice: TrayVoiceState | null }) => useDesktopTrayVoice(props.voice, actions),
  { initialProps: { voice } },
)
const last = () => desktop.shown.at(-1)

describe('useDesktopTrayVoice', () => {
  beforeEach(() => {
    desktop.shown.length = 0
    vi.clearAllMocks()
    vi.mocked(isTauri).mockReturnValue(true)
    useAppStore.setState({ voiceLocalSpeaking: false })
  })
  afterEach(cleanup)

  it('follows the call: speaking, microphone off, deafened, left', async () => {
    const { rerender } = render(null)
    await waitFor(() => expect(desktop.shown).toEqual([null]))

    rerender({ voice: call })
    await waitFor(() => expect(last()).toMatchObject({ icon: 'voice', tooltip: 'Voxpery: General' }))
    act(() => useAppStore.setState({ voiceLocalSpeaking: true }))
    await waitFor(() => expect(last()?.icon).toBe('speaking'))

    rerender({ voice: { ...call, muted: true, muteLocked: true } })
    await waitFor(() => expect(last()).toMatchObject({
      icon: 'muted',
      tooltip: 'Voxpery: General, microphone off',
      menu: { mute: { checked: true, enabled: false } },
    }))
    rerender({ voice: { ...call, muted: true, deafened: true } })
    await waitFor(() => expect(last()).toMatchObject({ icon: 'deafened', tooltip: 'Voxpery: General, deafened' }))

    rerender({ voice: null })
    await waitFor(() => expect(last()).toBeNull())
    const count = desktop.shown.length
    act(() => useAppStore.setState({ voiceLocalSpeaking: false }))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(desktop.shown).toHaveLength(count)
  })

  it('sends nothing for a render without a change and clears the tray on sign-out', async () => {
    const { rerender, unmount } = render(call)
    await waitFor(() => expect(desktop.shown).toHaveLength(1))
    rerender({ voice: { ...call } })
    unmount()
    await waitFor(() => expect(desktop.shown).toHaveLength(2))
    expect(last()).toBeNull()
  })

  it('does what is chosen in the tray menu', async () => {
    render(call)
    await waitFor(() => { desktop.choose('mute'); expect(actions.mute).toHaveBeenCalled() })
    desktop.choose('leave')
    expect(actions.leave).toHaveBeenCalledTimes(1)
    expect(actions.deafen).not.toHaveBeenCalled()
  })

  it('stays out of the browser', async () => {
    vi.mocked(isTauri).mockReturnValue(false)
    render(call)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(desktop.shown).toEqual([])
  })
})
