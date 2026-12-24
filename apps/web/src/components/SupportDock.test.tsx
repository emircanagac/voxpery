import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { detectDesktopPlatform } from '../desktopPlatform'
import { openExternalUrl } from '../openExternalUrl'
import { isTauri } from '../secureStorage'
import { useDesktopUpdateStore } from '../stores/desktopUpdate'
import { useToastStore } from '../stores/toast'
import { downloadAndInstallUpdate } from '../updater'
import SupportDock from './SupportDock'

vi.mock('../openExternalUrl', () => ({ openExternalUrl: vi.fn() }))
vi.mock('../secureStorage', () => ({ isTauri: vi.fn() }))
vi.mock('../desktopPlatform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../desktopPlatform')>()), detectDesktopPlatform: vi.fn(),
}))
vi.mock('../updater', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../updater')>()), downloadAndInstallUpdate: vi.fn(),
}))

const update = { available: true, version: '1.0.1' } as const

describe('SupportDock', () => {
  beforeEach(() => {
    vi.mocked(openExternalUrl).mockReset().mockResolvedValue(undefined)
    vi.mocked(downloadAndInstallUpdate).mockReset().mockResolvedValue(true)
    vi.mocked(isTauri).mockReturnValue(true)
    vi.mocked(detectDesktopPlatform).mockReturnValue('windows')
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
    useDesktopUpdateStore.setState(useDesktopUpdateStore.getInitialState(), true)
    useToastStore.setState({ toasts: [] })
  })

  it('offers the desktop app above the support link in a browser', () => {
    vi.mocked(isTauri).mockReturnValue(false)
    render(<SupportDock />)
    expect(screen.getAllByRole('link').map((link) => link.textContent)).toEqual(['Download desktop app', 'Support Voxpery'])
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('shows only the support link in the desktop app without an update', () => {
    render(<SupportDock />)
    expect(screen.queryByRole('button')).toBeNull()
    fireEvent.click(screen.getByRole('link', { name: 'Support Voxpery' }))
    expect(openExternalUrl).toHaveBeenCalledWith('https://github.com/sponsors/emircanagac')
  })

  it('offers a restart once the update is downloaded, and says how far the install got', async () => {
    useDesktopUpdateStore.setState({ result: update })
    const { unmount } = render(<SupportDock />)
    expect(screen.queryByRole('button')).toBeNull()
    unmount()

    useDesktopUpdateStore.setState({ readyVersion: '1.0.1' })
    const view = render(<SupportDock />)
    fireEvent.click(screen.getByRole('button', { name: 'Restart to update' }))
    expect(downloadAndInstallUpdate).toHaveBeenCalledOnce()
    await waitFor(() => expect(useToastStore.getState().toasts).toHaveLength(1))
    view.unmount()

    useDesktopUpdateStore.setState({ installing: true, progress: { phase: 'installing' } })
    render(<SupportDock />)
    expect(screen.getByRole('button', { name: 'Installing…' })).toBeDisabled()
  })

  it('offers the download itself on Linux', () => {
    vi.mocked(detectDesktopPlatform).mockReturnValue('linux')
    useDesktopUpdateStore.setState({ result: update })
    const { unmount } = render(<SupportDock />)
    expect(screen.getByRole('button', { name: 'Install 1.0.1' })).toBeEnabled()
    unmount()
    useDesktopUpdateStore.setState({ installing: true, progress: { phase: 'downloading', percent: 42 } })
    render(<SupportDock />)
    expect(screen.getByRole('button', { name: 'Downloading 42%' })).toBeDisabled()
  })

  it('reports a support page that could not be opened', async () => {
    vi.mocked(openExternalUrl).mockRejectedValueOnce(new Error('Opener unavailable'))
    render(<SupportDock />)
    fireEvent.click(screen.getByRole('link', { name: 'Support Voxpery' }))
    await waitFor(() => expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ level: 'error', title: 'Could not open Support Voxpery' }),
    ]))
  })
})
