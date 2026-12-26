import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useToastStore } from '../stores/toast'
import { keepStreamWindowVideoFlowing, watchStreamWindowDocument } from '../webrtc/streamWindow'
import { useStreamWindow } from './useStreamWindow'

const platform = vi.hoisted(() => ({ tauri: false, system: 'linux' }))
const desktop = vi.hoisted(() => ({ invoke: vi.fn(async () => undefined), closed: [] as Array<() => void> }))
vi.mock('../secureStorage', () => ({ isTauri: () => platform.tauri }))
vi.mock('../desktopPlatform', () => ({ detectDesktopPlatform: () => platform.system }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: desktop.invoke }))
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (_name: string, handler: () => void) => {
    desktop.closed.push(handler)
    return () => { desktop.closed = desktop.closed.filter((other) => other !== handler) }
  },
}))

/** A window of its own: a document and the events that the code listens to. */
function fakeWindow() {
  const events = new EventTarget()
  return Object.assign(events, {
    document: document.implementation.createHTMLDocument(),
    closed: false,
    innerWidth: 480,
    innerHeight: 270,
    close: vi.fn(),
  }) as unknown as Window & { close: ReturnType<typeof vi.fn>; innerWidth: number; document: Document }
}

describe('useStreamWindow', () => {
  beforeEach(() => {
    platform.tauri = false
    platform.system = 'linux'
    desktop.invoke.mockClear()
    desktop.closed = []
    localStorage.clear()
    useToastStore.setState({ toasts: [] })
  })

  afterEach(() => {
    Reflect.deleteProperty(window, 'documentPictureInPicture')
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  const pictureInPicture = (requestWindow: () => Promise<Window>) => {
    Object.defineProperty(window, 'documentPictureInPicture', { configurable: true, value: { requestWindow } })
  }

  it('is not offered where no window can stay on top', () => {
    const keepVideoOf = vi.fn()
    expect(renderHook(() => useStreamWindow(new Set(), keepVideoOf)).result.current.supported).toBe(false)
    platform.tauri = true
    pictureInPicture(async () => fakeWindow())
    expect(renderHook(() => useStreamWindow(new Set(), keepVideoOf)).result.current.supported).toBe(false)
    platform.system = 'windows'
    expect(renderHook(() => useStreamWindow(new Set(), keepVideoOf)).result.current.supported).toBe(true)
  })

  it('keeps the video while the window is open and closes with the stream', async () => {
    const opened = fakeWindow()
    pictureInPicture(async () => opened)
    const keepVideoOf = vi.fn()
    const { result, rerender } = renderHook(({ watched }) => useStreamWindow(watched, keepVideoOf), {
      initialProps: { watched: new Set(['kai']) },
    })
    await act(() => result.current.open('kai', 'kai · Lounge'))
    expect(result.current.shown?.peerId).toBe('kai')
    expect(result.current.shown?.opened.canUnpin).toBe(false)
    expect(keepVideoOf).toHaveBeenLastCalledWith('kai')

    rerender({ watched: new Set<string>() })
    await waitFor(() => expect(result.current.shown).toBeNull())
    expect(opened.close).toHaveBeenCalled()
    expect(keepVideoOf).toHaveBeenLastCalledWith(null)
  })

  it('brings the stream back when the user closes the window', async () => {
    const opened = fakeWindow()
    pictureInPicture(async () => opened)
    const { result } = renderHook(() => useStreamWindow(new Set(['kai']), vi.fn()))
    await act(() => result.current.open('kai', 'kai'))
    act(() => { opened.dispatchEvent(new Event('pagehide')) })
    expect(result.current.shown).toBeNull()
  })

  it('says so when the window cannot be opened', async () => {
    pictureInPicture(async () => { throw new Error('refused') })
    const { result } = renderHook(() => useStreamWindow(new Set(['kai']), vi.fn()))
    await act(() => result.current.open('kai', 'kai'))
    expect(result.current.shown).toBeNull()
    expect(useToastStore.getState().toasts).toHaveLength(1)
  })

  it('uses the same window again in the desktop app and remembers the pin', async () => {
    platform.tauri = true
    platform.system = 'windows'
    const openWindow = vi.spyOn(window, 'open').mockReturnValue(fakeWindow())
    const { result } = renderHook(() => useStreamWindow(new Set(['kai']), vi.fn()))
    await act(() => result.current.open('kai', 'kai · Lounge'))
    expect(desktop.invoke).toHaveBeenLastCalledWith('desktop_show_stream_window', { title: 'kai · Lounge', pinned: true })
    act(() => result.current.shown!.opened.setPinned(false))
    await waitFor(() => expect(desktop.invoke).toHaveBeenLastCalledWith('desktop_pin_stream_window', { pinned: false }))
    act(() => desktop.closed.forEach((closed) => closed()))
    expect(result.current.shown).toBeNull()

    await act(() => result.current.open('kai', 'kai · Lounge'))
    expect(openWindow).toHaveBeenCalledTimes(1)
    expect(desktop.invoke).toHaveBeenLastCalledWith('desktop_show_stream_window', { title: 'kai · Lounge', pinned: false })
    act(() => result.current.close(true))
    await waitFor(() => expect(desktop.invoke).toHaveBeenLastCalledWith('desktop_hide_stream_window', { focusApp: true }))
  })
})

describe('the stream window', () => {
  it('follows the document when the system exchanges it', () => {
    vi.useFakeTimers()
    const opened = fakeWindow()
    const documents: Document[] = []
    const stop = watchStreamWindowDocument(opened, (next) => documents.push(next))
    const first = opened.document
    vi.advanceTimersByTime(1000)
    const second = document.implementation.createHTMLDocument()
    Object.assign(opened, { document: second })
    vi.advanceTimersByTime(1000)
    expect(documents).toEqual([first, second])
    stop()
    vi.useRealTimers()
  })

  it('is on screen for LiveKit, at the size of the window', () => {
    const opened = fakeWindow()
    const observeElementInfo = vi.fn((place) => place.observe())
    const stopObservingElementInfo = vi.fn((place) => place.stopObserving())
    const track = { __voxpery_livekitVideoTrack: { observeElementInfo, stopObservingElementInfo } } as unknown as MediaStreamTrack
    const release = keepStreamWindowVideoFlowing(track, opened)
    const place = observeElementInfo.mock.calls[0]![0]
    expect([place.width(), place.height(), place.visible, place.pictureInPicture]).toEqual([480, 270, true, true])
    place.handleResize = vi.fn()
    opened.innerWidth = 960
    opened.dispatchEvent(new Event('resize'))
    expect(place.handleResize).toHaveBeenCalledTimes(1)
    expect(place.width()).toBe(960)
    release()
    opened.dispatchEvent(new Event('resize'))
    expect(stopObservingElementInfo).toHaveBeenCalledWith(place)
    expect(place.handleResize).toHaveBeenCalledTimes(1)
  })
})
