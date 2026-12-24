import { create } from 'zustand'

export type ExternalUpdateChannel = 'flatpak' | 'pacman'

export type UpdateResult =
  // `managedExternally`: this install is updated outside the app; `managedBy` says how
  // (a newer .flatpak file, or the system package manager for the AUR package).
  | { available: false; error?: boolean; managedExternally?: boolean; managedBy?: ExternalUpdateChannel }
  | { available: true; version: string; body?: string; date?: string }

export type UpdateProgress =
  // `percent` is null when the server does not report the download size.
  | { phase: 'downloading'; percent: number | null }
  | { phase: 'installing' }

interface DesktopUpdateState {
  /** The last check; one that failed keeps an update that was already found. */
  result: UpdateResult | null
  /** The version that is downloaded and waits for a restart. */
  readyVersion: string | null
  /** The user started the install; `progress` says how far it got. */
  installing: boolean
  progress: UpdateProgress | null
}

/** The desktop app's update, shared by the corner button, the settings and the sign-in page. */
export const useDesktopUpdateStore = create<DesktopUpdateState>(() => ({
  result: null,
  readyVersion: null,
  installing: false,
  progress: null,
}))
