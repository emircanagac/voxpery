import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ProductDemo from './ProductDemo'

const film = () => screen.queryByLabelText(/^Voxpery demo/) as HTMLVideoElement | null
const picture = () => screen.queryByRole('img', { name: 'Voxpery voice channel interface' })

describe('ProductDemo', () => {
  const matchMedia = window.matchMedia
  afterEach(() => {
    vi.restoreAllMocks()
    window.matchMedia = matchMedia
  })

  it('plays silently in a loop and can be paused', () => {
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
    render(<ProductDemo />)
    const video = film()!
    expect(video.autoplay && video.loop && video.muted).toBe(true)

    const paused = vi.spyOn(video, 'paused', 'get').mockReturnValue(false)
    fireEvent.click(screen.getByRole('button', { name: 'Pause the demo' }))
    expect(pause).toHaveBeenCalledTimes(1)
    paused.mockReturnValue(true)
    fireEvent.pause(video)
    fireEvent.click(screen.getByRole('button', { name: 'Play the demo' }))
    expect(play).toHaveBeenCalledTimes(1)
  })

  it('shows the still picture when the system asks for less motion', () => {
    window.matchMedia = (query) => ({
      matches: query.includes('reduce'), media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(),
      addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
    })
    render(<ProductDemo />)
    expect(picture()).toBeInTheDocument()
    expect(film()).toBeNull()
  })

  it('shows the still picture when the video cannot play', () => {
    render(<ProductDemo />)
    fireEvent.error(film()!)
    expect(picture()).toBeInTheDocument()
    expect(film()).toBeNull()
  })
})
