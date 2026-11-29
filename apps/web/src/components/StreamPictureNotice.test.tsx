import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import StreamPictureNotice from './StreamPictureNotice'

function renderTile(own: boolean, frame: { width: number; height: number }) {
  const result = render(<div><video data-testid="video" /><StreamPictureNotice own={own} /></div>)
  const video = screen.getByTestId('video')
  Object.defineProperty(video, 'videoWidth', { configurable: true, get: () => frame.width })
  Object.defineProperty(video, 'videoHeight', { configurable: true, get: () => frame.height })
  return result
}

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
})
