import { t } from './i18n'
import { isTauri } from './secureStorage'

export type MediaPermissionKind = 'microphone' | 'camera' | 'screen'

function currentDesktopPlatform(): 'windows' | 'macos' | 'linux' | 'unknown' {
  if (typeof navigator === 'undefined') return 'unknown'
  const value = `${navigator.userAgent} ${navigator.platform}`.toLowerCase()
  if (value.includes('windows') || value.includes('win32') || value.includes('win64')) return 'windows'
  if (value.includes('macintosh') || value.includes('mac os') || value.includes('darwin')) return 'macos'
  if (value.includes('linux')) return 'linux'
  return 'unknown'
}

function mediaLabel(kind: MediaPermissionKind): string {
  if (kind === 'camera') return 'camera'
  if (kind === 'screen') return 'screen recording'
  return 'microphone'
}

export function isMediaPermissionDeniedError(err: unknown, kind: MediaPermissionKind): boolean {
  const errName = err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name) : ''
  const errMessage = err && typeof err === 'object' && 'message' in err
    ? String((err as { message?: unknown }).message).toLowerCase()
    : ''
  const label = mediaLabel(kind)

  return (
    errName === 'NotAllowedError'
    || errName === 'SecurityError'
    || errMessage.includes('permission denied')
    || errMessage.includes('notallowederror')
    || errMessage.includes(`${label} permission denied`)
    || ((kind === 'camera' || kind === 'screen') && errMessage.includes('securityerror'))
  )
}

export function desktopMediaPermissionRecoveryMessage(kind: MediaPermissionKind): string {
  const label = kind === 'camera' ? t('camera') : kind === 'screen' ? t('screen recording') : t('microphone')
  if (!isTauri()) {
    return t('Permission was blocked. Allow {{label}} access in your browser or system settings and try again.', { label })
  }

  const platform = currentDesktopPlatform()
  if (platform === 'windows') {
    return t('Permission was blocked. Open Windows Privacy & security settings, allow {{label}} access for desktop apps, then return to Voxpery and retry.', { label })
  }
  if (platform === 'macos') {
    return t('Permission was blocked. Open macOS Privacy & Security settings, allow Voxpery to use {{label}}, then restart Voxpery and retry.', { label })
  }
  if (platform === 'linux') {
    if (kind === 'microphone') {
      return t('Microphone capture was denied or failed. Allow the Voxpery permission prompt and retry. If it still fails, check the WebKitGTK and PipeWire logs.')
    }
    return t('Permission was blocked. Ensure xdg-desktop-portal, a portal backend, and PipeWire are installed/running, then restart Voxpery and retry {{label}} access.', { label })
  }

  return t('Permission was blocked. Allow {{label}} access in system settings, restart Voxpery if needed, and try again.', { label })
}

export function canOpenDesktopMediaPermissionSettings(): boolean {
  if (!isTauri()) return false
  const platform = currentDesktopPlatform()
  return platform === 'windows' || platform === 'macos'
}

export async function openDesktopMediaPermissionSettings(kind: MediaPermissionKind): Promise<boolean> {
  if (!canOpenDesktopMediaPermissionSettings()) return false
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('desktop_open_media_permission_settings', { kind })
    return true
  } catch {
    return false
  }
}
