/**
 * Desktop (Tauri) update check. Only runs when running inside Tauri (v1 or v2).
 * In browser, checkForUpdates is a no-op.
 */
import { t } from './i18n'
import type { DownloadEvent } from '@tauri-apps/plugin-updater'
import { isTauri } from './secureStorage'
import { getDesktopUpdateChannel, prepareDesktopForUpdateInstall } from './desktopSettings'
import { detectDesktopPlatform } from './desktopPlatform'
import { leaveVoiceBeforeExit } from './voiceExit'
import {
  useDesktopUpdateStore,
  type ExternalUpdateChannel,
  type UpdateProgress,
  type UpdateResult,
} from './stores/desktopUpdate'

export type { UpdateProgress, UpdateResult }

type DesktopUpdate = {
  version: string
  body?: string | null
  date?: string | null
  download: (onEvent?: (event: DownloadEvent) => void) => Promise<void>
  install: (options?: { restartAfterInstall?: boolean }) => Promise<void>
  /** Frees what the app holds of this update. */
  close?: () => Promise<void>
}

type DesktopUpdaterRuntime = {
  isDesktop: () => boolean
  externalUpdateChannel?: () => Promise<ExternalUpdateChannel | null>
  check: () => Promise<DesktopUpdate | null>
  prepareForInstall: () => Promise<void>
  /** Leaves the voice channel before the installer closes the app. */
  leaveVoice?: () => Promise<void>
  relaunch: () => Promise<void>
  /**
   * Whether updates are downloaded before the user asks. Not on Linux: its packages are far larger
   * (they carry the browser engine) and installing one can ask for the administrator password.
   */
  downloadsInBackground?: () => boolean
  /** Asks the shell, which is quitting, whether an update may be installed on the way out. */
  mayInstallOnQuit?: () => Promise<boolean>
}

function logUpdaterError(scope: string, error: unknown) {
  if (!import.meta.env.DEV) return
  console.error(`[desktop-updater] ${scope}`, error)
}

function recordResult(result: UpdateResult): UpdateResult {
  useDesktopUpdateStore.setState((state) => (
    !result.available && result.error && state.result?.available ? state : { result }
  ))
  return result
}

/** The update that is being downloaded, or is downloaded and not installed yet. */
type UpdatePackage = {
  update: DesktopUpdate
  downloaded: Promise<void>
  progress: UpdateProgress
}
let currentPackage: UpdatePackage | null = null

function dropPackage() {
  const dropped = currentPackage
  if (!dropped) return
  currentPackage = null
  useDesktopUpdateStore.setState({ readyVersion: null })
  const close = () => { void dropped.update.close?.().catch(() => undefined) }
  dropped.downloaded.then(close, close)
}

/** Downloads `update`, or joins the download of the same version. */
function downloadPackage(update: DesktopUpdate): UpdatePackage {
  if (currentPackage?.update.version === update.version) {
    if (currentPackage.update !== update) void update.close?.().catch(() => undefined)
    return currentPackage
  }
  dropPackage()
  const item: UpdatePackage = {
    update,
    downloaded: Promise.resolve(),
    progress: { phase: 'downloading', percent: null },
  }
  currentPackage = item
  item.downloaded = update.download(downloadProgressReporter((progress) => {
    item.progress = progress
    if (currentPackage === item && useDesktopUpdateStore.getState().installing) {
      useDesktopUpdateStore.setState({ progress })
    }
  })).then(() => {
    if (currentPackage === item) useDesktopUpdateStore.setState({ readyVersion: update.version })
  }, (error) => {
    // The next check, or the next click, downloads it again.
    if (currentPackage === item) currentPackage = null
    throw error
  })
  return item
}

/**
 * Flatpak installs report the `flatpak` channel and update by installing a newer .flatpak file;
 * the AUR package reports `pacman` and updates through the system package manager.
 */
function externalUpdateChannel(): Promise<ExternalUpdateChannel | null> {
  return getDesktopUpdateChannel().then((channel) => (channel === 'flatpak' || channel === 'pacman' ? channel : null))
}

async function defaultRuntime(): Promise<DesktopUpdaterRuntime> {
  const { check } = await import('@tauri-apps/plugin-updater')
  const { relaunch } = await import('@tauri-apps/plugin-process')
  return {
    isDesktop: isTauri,
    externalUpdateChannel,
    check,
    prepareForInstall: prepareDesktopForUpdateInstall,
    leaveVoice: () => leaveVoiceBeforeExit(),
    relaunch,
    downloadsInBackground: () => detectDesktopPlatform() !== 'linux',
    mayInstallOnQuit: async () => {
      const { invoke } = await import('@tauri-apps/api/core')
      return invoke<boolean>('desktop_install_update_on_quit')
    },
  }
}

/**
 * Looks for an update. With `mayDownload` a found update is also downloaded in the background,
 * if it allows that at that moment; the returned result does not wait for the download.
 */
export async function checkForUpdatesWithRuntime(
  runtime: DesktopUpdaterRuntime,
  mayDownload?: () => boolean,
): Promise<UpdateResult> {
  if (!runtime.isDesktop()) {
    return { available: false }
  }
  const managedBy = await runtime.externalUpdateChannel?.()
  if (managedBy) {
    return recordResult({ available: false, managedExternally: true, managedBy })
  }
  try {
    const update = await runtime.check()
    if (!update) {
      // Also when a release was withdrawn after it was downloaded.
      if (!useDesktopUpdateStore.getState().installing) dropPackage()
      return recordResult({ available: false })
    }
    const result = recordResult({
      available: true,
      version: update.version,
      body: update.body ?? undefined,
      date: update.date ?? undefined,
    })
    const { installing } = useDesktopUpdateStore.getState()
    if (!installing && runtime.downloadsInBackground?.() && mayDownload?.()) {
      downloadPackage(update).downloaded.catch((error) => logUpdaterError('background download failed', error))
    } else {
      void update.close?.().catch(() => undefined)
    }
    return result
  } catch (error) {
    logUpdaterError('check failed', error)
    return recordResult({ available: false, error: true })
  }
}

export function updateProgressLabel(progress: UpdateProgress | null): string {
  if (progress?.phase === 'installing') return t('Installing…')
  if (progress?.percent != null) return t('Downloading {{percent}}%', { percent: progress.percent })
  return t('Downloading…')
}

function downloadProgressReporter(onProgress?: (progress: UpdateProgress) => void) {
  let total = 0
  let received = 0
  let lastPercent: number | null = null
  return (event: DownloadEvent) => {
    if (event.event === 'Started') {
      total = event.data.contentLength ?? 0
      onProgress?.({ phase: 'downloading', percent: total ? 0 : null })
    } else if (event.event === 'Progress' && total) {
      received += event.data.chunkLength
      const percent = Math.min(100, Math.floor((received * 100) / total))
      if (percent !== lastPercent) {
        lastPercent = percent
        onProgress?.({ phase: 'downloading', percent })
      }
    }
  }
}

/** Installs the downloaded update, or downloads it first, and restarts the app. */
export async function downloadAndInstallUpdateWithRuntime(runtime: DesktopUpdaterRuntime): Promise<boolean> {
  if (!runtime.isDesktop() || useDesktopUpdateStore.getState().installing) return false
  useDesktopUpdateStore.setState({ installing: true, progress: null })
  try {
    if (await runtime.externalUpdateChannel?.()) return false
    let item = currentPackage
    if (!item) {
      const update = await runtime.check()
      if (!update) return false
      item = downloadPackage(update)
    }
    if (item.update.version !== useDesktopUpdateStore.getState().readyVersion) {
      useDesktopUpdateStore.setState({ progress: item.progress })
    }
    // Preparing lets the window close for the installer, so it waits for a finished download:
    // after a failed one, closing the window must still keep Voxpery in the tray.
    await item.downloaded
    useDesktopUpdateStore.setState({ progress: { phase: 'installing' } })
    await runtime.leaveVoice?.()
    await runtime.prepareForInstall()
    await item.update.install()
    await runtime.relaunch()
    return true
  } catch (error) {
    logUpdaterError('install failed', error)
    return false
  } finally {
    useDesktopUpdateStore.setState({ installing: false, progress: null })
  }
}

/** The app is quitting: installs an update that is already downloaded, without opening the app again. */
export async function installUpdateOnQuitWithRuntime(runtime: DesktopUpdaterRuntime): Promise<void> {
  const item = currentPackage
  const { installing, readyVersion } = useDesktopUpdateStore.getState()
  if (!item || installing || readyVersion !== item.update.version) return
  try {
    if (!await runtime.mayInstallOnQuit?.()) return
    await item.update.install({ restartAfterInstall: false })
  } catch (error) {
    logUpdaterError('install on quit failed', error)
  }
}

export async function checkForUpdates(mayDownload?: () => boolean): Promise<UpdateResult> {
  if (!isTauri()) {
    return { available: false }
  }
  return checkForUpdatesWithRuntime(await defaultRuntime(), mayDownload)
}

export async function downloadAndInstallUpdate(): Promise<boolean> {
  if (!isTauri()) {
    return false
  }
  return downloadAndInstallUpdateWithRuntime(await defaultRuntime())
}

export async function installUpdateOnQuit(): Promise<void> {
  if (!currentPackage) return
  await installUpdateOnQuitWithRuntime(await defaultRuntime())
}

export async function getDesktopAppVersion(): Promise<string | null> {
  if (!isTauri()) {
    return null
  }
  try {
    const { getVersion } = await import('@tauri-apps/api/app')
    return await getVersion()
  } catch {
    return null
  }
}

export { isTauri } from './secureStorage'
