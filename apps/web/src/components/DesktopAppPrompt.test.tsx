import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { releaseApi } from '../api/releases'
import { isTauri } from '../secureStorage'
import DesktopAppPrompt from './DesktopAppPrompt'

vi.mock('../api/releases', () => ({ releaseApi: { getLatest: vi.fn() } }))
vi.mock('../secureStorage', () => ({ isTauri: vi.fn(() => false) }))

const RELEASES = 'https://github.com/emircanagac/voxpery/releases/latest'
const INSTALLER = 'https://github.com/emircanagac/voxpery/releases/download/v1.0.0/Voxpery_1.0.0_x64-setup.exe'
const WINDOWS = { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/150.0.0.0', platform: 'Win32', maxTouchPoints: 0 }

function stubMedia(matching: string | null) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: !!matching && query.includes(matching), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }))
}
const link = () => screen.queryByRole('link', { name: 'Download desktop app' })

describe('DesktopAppPrompt', () => {
  beforeEach(() => {
    stubMedia(null)
    vi.stubGlobal('navigator', WINDOWS)
    vi.mocked(isTauri).mockReturnValue(false)
    vi.mocked(releaseApi.getLatest).mockReset().mockResolvedValue({ tag: 'v1.0.0', html_url: RELEASES, downloads: { windows: INSTALLER } })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('asks for the installer only when the pointer reaches it, and opens it in a new tab', async () => {
    render(<DesktopAppPrompt />)
    expect(link()).toHaveAttribute('href', RELEASES)
    expect(link()).toHaveAttribute('target', '_blank')
    expect(releaseApi.getLatest).not.toHaveBeenCalled()

    fireEvent.pointerEnter(link()!)
    fireEvent.focus(link()!)
    await waitFor(() => expect(link()).toHaveAttribute('href', INSTALLER))
    expect(releaseApi.getLatest).toHaveBeenCalledTimes(1)
  })

  it('keeps the release page when the installer cannot be found', async () => {
    vi.mocked(releaseApi.getLatest).mockRejectedValue(new Error('offline'))
    render(<DesktopAppPrompt />)
    fireEvent.pointerEnter(link()!)
    await waitFor(() => expect(releaseApi.getLatest).toHaveBeenCalled())
    expect(link()).toHaveAttribute('href', RELEASES)
  })

  it('is not shown on phones, in narrow windows, in the desktop app or in an installed web app', () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 14)', platform: 'Linux armv8l', maxTouchPoints: 5 })
    const { unmount } = render(<DesktopAppPrompt />)
    expect(link()).toBeNull()
    unmount()

    vi.stubGlobal('navigator', WINDOWS)
    for (const media of ['max-width', 'standalone']) {
      stubMedia(media)
      const view = render(<DesktopAppPrompt />)
      expect(link()).toBeNull()
      view.unmount()
    }

    stubMedia(null)
    vi.mocked(isTauri).mockReturnValue(true)
    render(<DesktopAppPrompt />)
    expect(link()).toBeNull()
  })
})
