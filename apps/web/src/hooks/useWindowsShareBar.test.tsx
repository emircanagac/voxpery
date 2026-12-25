import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { detectDesktopPlatform } from '../desktopPlatform'
import { isTauri } from '../secureStorage'
import { useWindowsShareBar } from './useWindowsShareBar'

const desktop = vi.hoisted(() => ({
  calls: [] as unknown[][],
  listeners: new Map<string, () => void>(),
  showing: null as Promise<void> | null,
}))

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (command: string, args?: unknown) => {
    desktop.calls.push(args ? [command, args] : [command])
    if (command === 'desktop_show_share_bar') await desktop.showing
  }),
}))
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (event: string, handler: () => void) => {
    desktop.listeners.set(event, handler)
    return () => desktop.listeners.delete(event)
  }),
}))
vi.mock('../secureStorage', () => ({ isTauri: vi.fn() }))
vi.mock('../desktopPlatform', () => ({ detectDesktopPlatform: vi.fn() }))
vi.mock('../webrtc/voiceDiagnostics', () => ({
  getVoiceDiagnosticsSnapshot: () => ({ screenShare: { audioPublished: true } }),
}))

function screenTrack(id: string, displaySurface?: string) {
  return { id, getSettings: () => ({ displaySurface }) } as unknown as MediaStreamTrack
}

const render = (initial?: MediaStreamTrack, stop = () => {}) => renderHook(
  ({ track }: { track: MediaStreamTrack | undefined }) => useWindowsShareBar(track, stop),
  { initialProps: { track: initial } },
)

describe('useWindowsShareBar', () => {
  beforeEach(() => {
    desktop.calls.length = 0
    desktop.listeners.clear()
    desktop.showing = null
    vi.mocked(isTauri).mockReturnValue(true)
    vi.mocked(detectDesktopPlatform).mockReturnValue('windows')
  })
  afterEach(cleanup)

  it('opens the bar with the share and closes it when the share ends', async () => {
    const { rerender } = render()
    await waitFor(() => expect(desktop.calls).toEqual([['desktop_close_share_bar']]))

    rerender({ track: screenTrack('a', 'monitor') })
    await waitFor(() => expect(desktop.calls.slice(1)).toEqual([
      ['desktop_show_share_bar', { entireScreen: true, audio: true }],
    ]))

    // The same capture in a new MediaStream is not a new share.
    rerender({ track: screenTrack('a', 'monitor') })
    rerender({ track: undefined })
    await waitFor(() => expect(desktop.calls.at(-1)).toEqual(['desktop_close_share_bar']))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(desktop.calls.map(([command]) => command)).toEqual([
      'desktop_close_share_bar', 'desktop_show_share_bar', 'desktop_close_share_bar',
    ])
  })

  it('says when only a window is shared', async () => {
    render(screenTrack('a', 'window'))
    await waitFor(() => expect(desktop.calls).toEqual([
      ['desktop_show_share_bar', { entireScreen: false, audio: true }],
    ]))
  })

  it('closes a bar only after it has opened', async () => {
    let opened = () => {}
    desktop.showing = new Promise((resolve) => { opened = resolve })
    const { unmount } = render(screenTrack('a'))
    await waitFor(() => expect(desktop.calls).toHaveLength(1))
    unmount()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(desktop.calls).toHaveLength(1)
    opened()
    await waitFor(() => expect(desktop.calls.at(-1)).toEqual(['desktop_close_share_bar']))
  })

  it('ends the share from the bar', async () => {
    const stop = vi.fn()
    render(screenTrack('a'), stop)
    await waitFor(() => expect(desktop.listeners.size).toBe(1))
    desktop.listeners.get('voxpery://stop-screen-share')!()
    expect(stop).toHaveBeenCalledOnce()
  })

  it.each([[true, 'macos'], [true, 'linux'], [false, 'windows']] as const)(
    'leaves the system bar alone elsewhere (desktop app: %s, %s)',
    async (tauri, platform) => {
      vi.mocked(isTauri).mockReturnValue(tauri)
      vi.mocked(detectDesktopPlatform).mockReturnValue(platform)
      render(screenTrack('a'))
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(desktop.calls).toEqual([])
      expect(desktop.listeners.size).toBe(0)
    },
  )
})
