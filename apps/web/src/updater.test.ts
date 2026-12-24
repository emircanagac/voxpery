import type { DownloadEvent } from '@tauri-apps/plugin-updater'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useDesktopUpdateStore } from './stores/desktopUpdate'
import {
  checkForUpdatesWithRuntime,
  downloadAndInstallUpdateWithRuntime,
  installUpdateOnQuitWithRuntime,
  updateProgressLabel,
  type UpdateProgress,
  type UpdateResult,
} from './updater'

function createRuntime(options?: {
  isDesktop?: boolean
  update?: {
    version?: string
    body?: string | null
    date?: string | null
    download?: (onEvent?: (event: DownloadEvent) => void) => Promise<void>
    install?: (options?: { restartAfterInstall?: boolean }) => Promise<void>
    close?: () => Promise<void>
  } | null
  checkRejects?: boolean
}) {
  const download = vi.fn(options?.update?.download ?? (() => Promise.resolve()))
  const install = vi.fn(options?.update?.install ?? (() => Promise.resolve()))
  const update =
    options?.update === undefined
      ? null
      : options.update && {
          version: options.update.version ?? '0.2.0',
          body: options.update.body,
          date: options.update.date,
          download,
          install,
          close: options.update.close,
        }
  const check = options?.checkRejects
    ? vi.fn<() => Promise<typeof update>>(() => Promise.reject(new Error('updater failed')))
    : vi.fn<() => Promise<typeof update>>(() => Promise.resolve(update))
  return {
    runtime: {
      isDesktop: () => options?.isDesktop ?? true,
      check,
      prepareForInstall: vi.fn(() => Promise.resolve()),
      leaveVoice: vi.fn(() => Promise.resolve()),
      relaunch: vi.fn(() => Promise.resolve()),
      downloadsInBackground: () => true,
      mayInstallOnQuit: vi.fn(() => Promise.resolve(true)),
    },
    check,
    download,
    install,
  }
}

/** Every value the store takes, in order. */
function follow<T>(select: (state: ReturnType<typeof useDesktopUpdateStore.getState>) => T | null) {
  const events: T[] = []
  const stop = useDesktopUpdateStore.subscribe((state, previous) => {
    const value = select(state)
    if (value !== null && value !== select(previous)) events.push(value)
  })
  return { events, stop }
}
const listenForUpdateStatus = () => follow<UpdateResult>((state) => state.result)

afterEach(async () => {
  vi.restoreAllMocks()
  // A check that finds nothing also drops what an earlier test downloaded.
  useDesktopUpdateStore.setState({ installing: false })
  await checkForUpdatesWithRuntime(createRuntime({ update: null }).runtime)
  useDesktopUpdateStore.setState(useDesktopUpdateStore.getInitialState(), true)
})

describe('desktop updater', () => {
  it('leaves Flatpak installs to their .flatpak file without checking or installing', async () => {
    const { runtime, check, download, install } = createRuntime({ update: { version: '0.5.0' } })
    const flatpakRuntime = { ...runtime, externalUpdateChannel: () => Promise.resolve('flatpak' as const) }
    const status = listenForUpdateStatus()

    await expect(checkForUpdatesWithRuntime(flatpakRuntime)).resolves.toEqual({ available: false, managedExternally: true, managedBy: 'flatpak' })
    await expect(downloadAndInstallUpdateWithRuntime(flatpakRuntime)).resolves.toBe(false)

    expect(check).not.toHaveBeenCalled()
    expect(download).not.toHaveBeenCalled()
    expect(install).not.toHaveBeenCalled()
    expect(flatpakRuntime.relaunch).not.toHaveBeenCalled()
    expect(status.events).toEqual([{ available: false, managedExternally: true, managedBy: 'flatpak' }])
    status.stop()
  })

  it('leaves the AUR package to the system package manager', async () => {
    const { runtime, check, download } = createRuntime({ update: { version: '0.5.0' } })
    const pacmanRuntime = { ...runtime, externalUpdateChannel: () => Promise.resolve('pacman' as const) }

    await expect(checkForUpdatesWithRuntime(pacmanRuntime)).resolves.toEqual({ available: false, managedExternally: true, managedBy: 'pacman' })
    await expect(downloadAndInstallUpdateWithRuntime(pacmanRuntime)).resolves.toBe(false)

    expect(check).not.toHaveBeenCalled()
    expect(download).not.toHaveBeenCalled()
  })

  it('does not check for updates outside desktop runtime', async () => {
    const { runtime, check } = createRuntime({ isDesktop: false })

    await expect(checkForUpdatesWithRuntime(runtime)).resolves.toEqual({ available: false })
    expect(check).not.toHaveBeenCalled()
  })

  it('emits unavailable status when no update exists', async () => {
    const { runtime } = createRuntime({ update: null })
    const status = listenForUpdateStatus()

    await expect(checkForUpdatesWithRuntime(runtime)).resolves.toEqual({ available: false })

    expect(status.events).toEqual([{ available: false }])
    status.stop()
  })

  it('emits update metadata when an update is available', async () => {
    const { runtime } = createRuntime({
      update: { version: '0.2.0', body: 'Release notes', date: '2026-04-26' },
    })
    const status = listenForUpdateStatus()

    await expect(checkForUpdatesWithRuntime(runtime)).resolves.toEqual({
      available: true,
      version: '0.2.0',
      body: 'Release notes',
      date: '2026-04-26',
    })

    expect(status.events).toEqual([
      {
        available: true,
        version: '0.2.0',
        body: 'Release notes',
        date: '2026-04-26',
      },
    ])
    status.stop()
  })

  it('leaves voice and prepares the desktop runtime after the download, before installing and relaunching', async () => {
    const calls: string[] = []
    const { runtime, download, install } = createRuntime({
      update: {
        download: async () => {
          calls.push('download')
        },
        install: async () => {
          calls.push('install')
        },
      },
    })
    runtime.leaveVoice = vi.fn(async () => {
      calls.push('leave voice')
    })
    runtime.prepareForInstall = vi.fn(async () => {
      calls.push('prepare')
    })
    runtime.relaunch = vi.fn(async () => {
      calls.push('relaunch')
    })

    await expect(downloadAndInstallUpdateWithRuntime(runtime)).resolves.toBe(true)

    expect(download).toHaveBeenCalledTimes(1)
    expect(install).toHaveBeenCalledTimes(1)
    expect(calls).toEqual(['download', 'leave voice', 'prepare', 'install', 'relaunch'])
  })

  it('keeps the window behavior when the download fails', async () => {
    const { runtime, install } = createRuntime({
      update: { download: () => Promise.reject(new Error('network failed')) },
    })

    await expect(downloadAndInstallUpdateWithRuntime(runtime)).resolves.toBe(false)

    // The call goes on until the update is ready to install.
    expect(runtime.leaveVoice).not.toHaveBeenCalled()
    expect(runtime.prepareForInstall).not.toHaveBeenCalled()
    expect(install).not.toHaveBeenCalled()
    expect(runtime.relaunch).not.toHaveBeenCalled()
  })

  it('reports each new percentage of the download, then the install', async () => {
    const { runtime } = createRuntime({
      update: {
        download: async (onEvent) => {
          onEvent?.({ event: 'Started', data: { contentLength: 1000 } })
          onEvent?.({ event: 'Progress', data: { chunkLength: 400 } })
          onEvent?.({ event: 'Progress', data: { chunkLength: 1 } })
          onEvent?.({ event: 'Progress', data: { chunkLength: 599 } })
          onEvent?.({ event: 'Finished' })
        },
      },
    })
    const { events: progress, stop } = follow<UpdateProgress>((state) => state.progress)

    await downloadAndInstallUpdateWithRuntime(runtime)
    stop()

    expect(progress).toEqual([
      { phase: 'downloading', percent: 0 },
      { phase: 'downloading', percent: 40 },
      { phase: 'downloading', percent: 100 },
      { phase: 'installing' },
    ])
  })

  it('reports no percentage when the download size is unknown', async () => {
    const { runtime } = createRuntime({
      update: {
        download: async (onEvent) => {
          onEvent?.({ event: 'Started', data: {} })
          onEvent?.({ event: 'Progress', data: { chunkLength: 400 } })
        },
      },
    })
    const { events: progress, stop } = follow<UpdateProgress>((state) => state.progress)

    await downloadAndInstallUpdateWithRuntime(runtime)
    stop()

    expect(progress[0]).toEqual({ phase: 'downloading', percent: null })
    expect(updateProgressLabel(progress[0])).toBe('Downloading…')
    expect(updateProgressLabel({ phase: 'downloading', percent: 42 })).toBe('Downloading 42%')
    expect(updateProgressLabel({ phase: 'installing' })).toBe('Installing…')
  })

  it('returns false without install side effects when no update exists', async () => {
    const { runtime, download, install } = createRuntime({ update: null })

    await expect(downloadAndInstallUpdateWithRuntime(runtime)).resolves.toBe(false)

    expect(runtime.prepareForInstall).not.toHaveBeenCalled()
    expect(download).not.toHaveBeenCalled()
    expect(install).not.toHaveBeenCalled()
    expect(runtime.relaunch).not.toHaveBeenCalled()
  })

  it('handles updater errors without throwing', async () => {
    const { runtime } = createRuntime({ checkRejects: true })

    await expect(checkForUpdatesWithRuntime(runtime)).resolves.toEqual({ available: false, error: true })
    await expect(downloadAndInstallUpdateWithRuntime(runtime)).resolves.toBe(false)
  })

  it('downloads a found update in the background, once, and installs it without downloading again', async () => {
    const { runtime, download, install, check } = createRuntime({ update: { version: '0.3.0' } })

    await checkForUpdatesWithRuntime(runtime, () => true)
    await checkForUpdatesWithRuntime(runtime, () => true)
    await vi.waitFor(() => expect(useDesktopUpdateStore.getState().readyVersion).toBe('0.3.0'))
    expect(download).toHaveBeenCalledTimes(1)
    expect(install).not.toHaveBeenCalled()
    expect(runtime.prepareForInstall).not.toHaveBeenCalled()

    check.mockClear()
    await expect(downloadAndInstallUpdateWithRuntime(runtime)).resolves.toBe(true)
    // It installs what is there, also without a connection.
    expect(check).not.toHaveBeenCalled()
    expect(download).toHaveBeenCalledTimes(1)
    expect(install).toHaveBeenCalledWith()
  })

  it('does not download during a call or on Linux', async () => {
    const { runtime, download } = createRuntime({ update: { version: '0.3.0' } })
    await checkForUpdatesWithRuntime(runtime, () => false)
    await checkForUpdatesWithRuntime(runtime)
    await checkForUpdatesWithRuntime({ ...runtime, downloadsInBackground: () => false }, () => true)
    expect(download).not.toHaveBeenCalled()
    expect(useDesktopUpdateStore.getState()).toMatchObject({ result: { available: true, version: '0.3.0' }, readyVersion: null })
  })

  it('tries a failed background download again at the next check', async () => {
    let attempts = 0
    const { runtime, download } = createRuntime({
      update: { download: async () => { attempts += 1; if (attempts === 1) throw new Error('offline') } },
    })
    await checkForUpdatesWithRuntime(runtime, () => true)
    await vi.waitFor(() => expect(download).toHaveBeenCalledTimes(1))
    await new Promise((resolve) => setTimeout(resolve))
    expect(useDesktopUpdateStore.getState().readyVersion).toBeNull()

    await checkForUpdatesWithRuntime(runtime, () => true)
    await vi.waitFor(() => expect(useDesktopUpdateStore.getState().readyVersion).toBe('0.2.0'))
  })

  it('replaces a downloaded update with a newer one, and drops one that was withdrawn', async () => {
    const closed: string[] = []
    const older = createRuntime({ update: { version: '0.3.0', close: async () => { closed.push('0.3.0') } } })
    const newer = createRuntime({ update: { version: '0.4.0', close: async () => { closed.push('0.4.0') } } })
    await checkForUpdatesWithRuntime(older.runtime, () => true)
    await vi.waitFor(() => expect(useDesktopUpdateStore.getState().readyVersion).toBe('0.3.0'))
    await checkForUpdatesWithRuntime(newer.runtime, () => true)
    await vi.waitFor(() => expect(useDesktopUpdateStore.getState().readyVersion).toBe('0.4.0'))
    expect(closed).toEqual(['0.3.0'])

    // A failed check keeps it; a check that finds no release does not.
    await checkForUpdatesWithRuntime(createRuntime({ checkRejects: true }).runtime, () => true)
    expect(useDesktopUpdateStore.getState()).toMatchObject({ readyVersion: '0.4.0', result: { available: true } })
    await checkForUpdatesWithRuntime(createRuntime({ update: null }).runtime, () => true)
    expect(useDesktopUpdateStore.getState()).toMatchObject({ readyVersion: null, result: { available: false } })
    await vi.waitFor(() => expect(closed).toEqual(['0.3.0', '0.4.0']))
  })

  it('installs a downloaded update on quit without starting the app again', async () => {
    const { runtime, install } = createRuntime({ update: {} })
    await installUpdateOnQuitWithRuntime(runtime)
    expect(runtime.mayInstallOnQuit).not.toHaveBeenCalled()

    await checkForUpdatesWithRuntime(runtime, () => true)
    await vi.waitFor(() => expect(useDesktopUpdateStore.getState().readyVersion).toBe('0.2.0'))
    // The shell refuses while the computer shuts down, and on Linux.
    await installUpdateOnQuitWithRuntime({ ...runtime, mayInstallOnQuit: () => Promise.resolve(false) })
    expect(install).not.toHaveBeenCalled()

    await installUpdateOnQuitWithRuntime(runtime)
    expect(install).toHaveBeenCalledWith({ restartAfterInstall: false })
    expect(runtime.relaunch).not.toHaveBeenCalled()
  })

  it('does not start a second install while one runs', async () => {
    let finish = () => {}
    const { runtime, install } = createRuntime({ update: { install: () => new Promise<void>((resolve) => { finish = resolve }) } })
    const first = downloadAndInstallUpdateWithRuntime(runtime)
    await vi.waitFor(() => expect(install).toHaveBeenCalledTimes(1))
    await expect(downloadAndInstallUpdateWithRuntime(runtime)).resolves.toBe(false)
    finish()
    await expect(first).resolves.toBe(true)
    expect(install).toHaveBeenCalledTimes(1)
  })
})
