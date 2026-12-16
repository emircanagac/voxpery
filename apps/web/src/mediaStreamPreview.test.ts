import { afterEach, describe, expect, it, vi } from 'vitest'
import { attachMediaStreamPreview, attachScreenSharePreview } from './mediaStreamPreview'

function createVideoElement() {
  const video = document.createElement('video')
  Object.defineProperty(video, 'srcObject', {
    configurable: true,
    writable: true,
    value: null,
  })
  Object.defineProperty(video, 'play', {
    configurable: true,
    value: vi.fn().mockResolvedValue(undefined),
  })
  return video
}

describe('attachMediaStreamPreview', () => {
  it('attaches the stream, retries playback, and clears the preview on cleanup', () => {
    vi.useFakeTimers()
    const video = createVideoElement()
    const stream = new MediaStream()

    const cleanup = attachMediaStreamPreview(video, stream)

    expect(video.srcObject).not.toBe(stream)
    expect((video.srcObject as MediaStream).getTracks()).toEqual([])
    vi.advanceTimersByTime(150)
    expect(video.play).toHaveBeenCalled()

    cleanup()

    expect(video.srcObject).toBeNull()
    vi.useRealTimers()
  })

  it('can attach the same live stream to a newly mounted video element', () => {
    vi.useFakeTimers()
    const stream = new MediaStream()
    const firstVideo = createVideoElement()
    const firstCleanup = attachMediaStreamPreview(firstVideo, stream)
    firstCleanup()

    const nextVideo = createVideoElement()
    const nextCleanup = attachMediaStreamPreview(nextVideo, stream)

    expect(nextVideo.srcObject).not.toBe(stream)
    expect((nextVideo.srcObject as MediaStream).getTracks()).toEqual([])
    vi.advanceTimersByTime(150)
    expect(nextVideo.play).toHaveBeenCalled()

    nextCleanup()
    vi.useRealTimers()
  })
})

describe('attachScreenSharePreview', () => {
  const size = { width: { max: 1920 }, height: { max: 1080 } }

  function createCapture() {
    const copy = { kind: 'video', applyConstraints: vi.fn().mockResolvedValue(undefined), stop: vi.fn() }
    const captured = {
      kind: 'video',
      clone: vi.fn(() => copy),
      getConstraints: () => ({ ...size, frameRate: { ideal: 75, max: 75 } }),
      applyConstraints: vi.fn(),
      stop: vi.fn(),
    }
    const stream = { getTracks: () => [captured], getVideoTracks: () => [captured] } as unknown as MediaStream
    return { captured, copy, stream }
  }

  const useBrowser = (userAgent: string) => vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent)

  afterEach(() => { vi.restoreAllMocks() })

  it('draws a copy at 30 fps, at 15 while another program is in front, and never touches the capture', () => {
    useBrowser('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36')
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    const { captured, copy, stream } = createCapture()

    const cleanup = attachScreenSharePreview(createVideoElement(), stream)
    expect(copy.applyConstraints).toHaveBeenLastCalledWith({ ...size, frameRate: { ideal: 30, max: 30 } })
    focus.mockReturnValue(false)
    window.dispatchEvent(new Event('blur'))
    expect(copy.applyConstraints).toHaveBeenLastCalledWith({ ...size, frameRate: { ideal: 15, max: 15 } })
    focus.mockReturnValue(true)
    window.dispatchEvent(new Event('focus'))
    expect(copy.applyConstraints).toHaveBeenLastCalledWith({ ...size, frameRate: { ideal: 30, max: 30 } })

    cleanup()
    window.dispatchEvent(new Event('blur'))
    expect(copy.applyConstraints).toHaveBeenCalledTimes(3)
    expect(copy.stop).toHaveBeenCalledTimes(1)
    expect(captured.applyConstraints).not.toHaveBeenCalled()
    expect(captured.stop).not.toHaveBeenCalled()
  })

  it('shows the capture itself in browsers other than Chromium', () => {
    useBrowser('Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:150.0) Gecko/20100101 Firefox/150.0')
    const { captured, stream } = createCapture()
    attachScreenSharePreview(createVideoElement(), stream)()
    expect(captured.clone).not.toHaveBeenCalled()
    expect(captured.stop).not.toHaveBeenCalled()
  })
})
