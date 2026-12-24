import { useEffect, useRef } from 'react'
import { detectDesktopPlatform } from '../desktopPlatform'
import { t } from '../i18n'
import { isTauri } from '../secureStorage'
import { useDesktopUpdateStore } from '../stores/desktopUpdate'
import { useToastStore } from '../stores/toast'
import { checkForUpdates } from '../updater'

const CHECK_INTERVAL_MS = 60 * 60 * 1000
/** After a check that failed, for example because the network is not back yet after sleep. */
const RETRY_INTERVAL_MS = 5 * 60 * 1000
const TICK_MS = 60 * 1000
/** A hidden window runs its timers about once a minute; a longer silence means the computer slept. */
const SLEEP_GAP_MS = 5 * 60 * 1000

/**
 * Desktop app: looks for updates at start, every hour and after sleep, and downloads one in the
 * background unless the user is in a voice call; then the download starts when the call ends.
 */
export function useBackgroundDesktopUpdate(inCall: boolean) {
  const pushToast = useToastStore((s) => s.pushToast)
  const inCallRef = useRef(inCall)
  const checkRef = useRef<() => void>(() => {})

  useEffect(() => {
    if (!isTauri()) return
    let nextCheckAt = 0
    let lastTickAt = Date.now()
    const check = () => {
      nextCheckAt = Date.now() + CHECK_INTERVAL_MS
      void checkForUpdates(() => !inCallRef.current).then((result) => {
        if (!result.available && result.error) nextCheckAt = Date.now() + RETRY_INTERVAL_MS
      })
    }
    checkRef.current = check
    check()
    const intervalId = window.setInterval(() => {
      const now = Date.now()
      const slept = now - lastTickAt > SLEEP_GAP_MS
      lastTickAt = now
      if (slept || now >= nextCheckAt) check()
    }, TICK_MS)
    return () => {
      window.clearInterval(intervalId)
      checkRef.current = () => {}
    }
  }, [])

  useEffect(() => {
    const callEnded = inCallRef.current && !inCall
    inCallRef.current = inCall
    const { result, readyVersion } = useDesktopUpdateStore.getState()
    if (callEnded && result?.available && readyVersion !== result.version) checkRef.current()
  }, [inCall])

  const readyVersion = useDesktopUpdateStore((s) => s.readyVersion)
  useEffect(() => {
    // Not for a download the user is already waiting for.
    if (!readyVersion || useDesktopUpdateStore.getState().installing) return
    pushToast({
      level: 'info',
      title: t('Update ready'),
      message: t('Restart to use Voxpery {{version}}, or it is installed when you quit.', { version: readyVersion }),
    })
  }, [pushToast, readyVersion])

  // On Linux the download starts with a click.
  const foundVersion = useDesktopUpdateStore((s) => s.result?.available ? s.result.version : null)
  useEffect(() => {
    if (!foundVersion || detectDesktopPlatform() !== 'linux') return
    pushToast({
      level: 'info',
      title: t('Update available'),
      message: t('Voxpery {{version}} can be installed when you are ready.', { version: foundVersion }),
    })
  }, [foundVersion, pushToast])
}
