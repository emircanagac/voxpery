import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import StreamPictureNotice, { PausedStreamPreview } from './StreamPictureNotice'

function renderTile(own: boolean, frame: { width: number; height: number; frames?: number }, isWindow = true) {
  const result = render(<div><video data-testid="video" /><StreamPictureNotice own={own} isWindow={isWindow} /></div>)
  const video = screen.getByTestId('video')
  Object.defineProperty(video, 'videoWidth', { configurable: true, get: () => frame.width })
  Object.defineProperty(video, 'videoHeight', { configurable: true, get: () => frame.height })
  Object.defineProperty(video, 'getVideoPlaybackQuality', { configurable: true, value: () => ({ totalVideoFrames: frame.frames }) })
  return result
}

function pass(frame: { frames: number }, seconds: number, perHalfSecond: (half: number) => number) {
  for (let half = 0; half < seconds * 2; half += 1) {
    frame.frames += perHalfSecond(half)
    act(() => { vi.advanceTimersByTime(500) })
  }
}
const playGame = (frame: { frames: number }, seconds = 15) => pass(frame, seconds, () => 30)
/** Windows repeats the last picture of a minimized window once a second. */
const minimize = (frame: { frames: number }) => pass(frame, 8, (half) => half % 2)

describe('StreamPictureNotice', () => {
  afterEach(() => vi.useRealTimers())

  it('tells the sharer why viewers see no picture when no frame arrives', () => {
    vi.useFakeTimers()
    renderTile(true, { width: 0, height: 0 })
    expect(screen.queryByText('Viewers see no picture')).not.toBeInTheDocument()
    act(() => { vi.advanceTimersByTime(3500) })
    expect(screen.getByRole('status')).toHaveTextContent('Viewers see no picture')
    expect(screen.getByRole('status')).toHaveTextContent('entire screen')
  })

  it('tells viewers at once when the frames are placeholders of a minimized window', () => {
    vi.useFakeTimers()
    renderTile(false, { width: 1, height: 1 })
    act(() => { vi.advanceTimersByTime(600) })
    expect(screen.getByRole('status')).toHaveTextContent('The shared window is minimized or not visible.')
  })

  it('stays hidden while a picture arrives', () => {
    vi.useFakeTimers()
    renderTile(false, { width: 1920, height: 1080 })
    act(() => { vi.advanceTimersByTime(10_000) })
    expect(screen.queryByText('No picture')).not.toBeInTheDocument()
  })

  it.each([
    { own: true, isWindow: true, text: 'Viewers see a still picture' },
    { own: false, isWindow: true, text: 'The picture is standing still' },
    { own: true, isWindow: false, text: null },
    { own: false, isWindow: false, text: null },
  ])('tells about a minimized game window, but not about a still entire screen ($own, $isWindow)', ({ own, isWindow, text }) => {
    vi.useFakeTimers()
    const frame = { width: 1920, height: 1080, frames: 0 }
    renderTile(own, frame, isWindow)
    playGame(frame)
    expect(screen.queryByText(/still/)).not.toBeInTheDocument()
    minimize(frame)
    if (text) expect(screen.getByRole('status')).toHaveTextContent(text)
    else expect(screen.queryByText(/still/)).not.toBeInTheDocument()
    playGame(frame, 2)
    expect(screen.queryByText(/still/)).not.toBeInTheDocument()
  })
})

describe('PausedStreamPreview', () => {
  afterEach(() => vi.useRealTimers())

  it('warns the sharer while the capture gives placeholder frames, although nothing is drawn', () => {
    vi.useFakeTimers()
    let size: MediaTrackSettings = { width: 1920, height: 1080 }
    const onShow = vi.fn()
    const track = { getSettings: () => size } as MediaStreamTrack
    const { container } = render(<PausedStreamPreview track={track} byUser={false} onShow={onShow} />)
    expect(container.querySelector('video')).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent('Your stream is still running')

    size = { width: 1, height: 1 }
    act(() => { vi.advanceTimersByTime(600) })
    expect(screen.getByRole('status')).toHaveTextContent('Viewers see no picture')

    size = { width: 1920, height: 1080 }
    act(() => { vi.advanceTimersByTime(600) })
    expect(screen.getByRole('status')).toHaveTextContent('Your stream is still running')
    fireEvent.click(screen.getByRole('button', { name: 'Show preview' }))
    expect(onShow).toHaveBeenCalledTimes(1)
  })

  it('warns the sharer when the shared game window is minimized', () => {
    vi.useFakeTimers()
    const stats = { deliveredFrames: 0 }
    const frame = { get frames() { return stats.deliveredFrames }, set frames(value) { stats.deliveredFrames = value } }
    const track = { stats, getSettings: () => ({ width: 1920, height: 1080, displaySurface: 'window' }) } as unknown as MediaStreamTrack
    render(<PausedStreamPreview track={track} byUser={false} onShow={() => {}} />)
    playGame(frame)
    expect(screen.getByRole('status')).toHaveTextContent('Your stream is still running')
    minimize(frame)
    expect(screen.getByRole('status')).toHaveTextContent('Viewers see a still picture')
    expect(screen.getByText('If you minimized the shared window, bring it back.')).toBeInTheDocument()
    playGame(frame, 2)
    expect(screen.getByRole('status')).toHaveTextContent('Your stream is still running')
  })

  it('claims nothing while the browser does not say the frame size', () => {
    vi.useFakeTimers()
    render(<PausedStreamPreview track={{ getSettings: () => ({}) } as unknown as MediaStreamTrack} byUser onShow={() => {}} />)
    act(() => { vi.advanceTimersByTime(10_000) })
    expect(screen.getByRole('status')).toHaveTextContent('Your stream is still running')
    expect(screen.getByRole('button', { name: 'Resume preview' })).toBeInTheDocument()
  })
})
