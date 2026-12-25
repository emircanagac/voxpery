import { useEffect, useRef } from 'react'
import { detectDesktopPlatform } from '../desktopPlatform'
import { isTauri } from '../secureStorage'
import { getVoiceDiagnosticsSnapshot } from '../webrtc/voiceDiagnostics'

const STOP_REQUESTED_EVENT = 'voxpery://stop-screen-share'

/** One call at a time, so a share that ends at once cannot close its bar before it opens. */
let lastCall: Promise<unknown> = Promise.resolve()

function callDesktop(command: string, args?: Record<string, unknown>) {
  lastCall = lastCall
    .then(() => import('@tauri-apps/api/core'))
    .then(({ invoke }) => invoke(command, args))
    // Without Voxpery's bar the browser's own stays, so the share can still be stopped there.
    .catch(() => undefined)
}

/**
 * Windows desktop app: shows Voxpery's own bar above the taskbar while `screenTrack` is shared, in
 * place of WebView2's "tauri.localhost is sharing your screen". Other apps keep the system's bar.
 */
export function useWindowsShareBar(screenTrack: MediaStreamTrack | undefined, stopSharing: () => void) {
  const stopSharingRef = useRef(stopSharing)
  useEffect(() => { stopSharingRef.current = stopSharing })

  const enabled = isTauri() && detectDesktopPlatform() === 'windows'
  useEffect(() => {
    if (!enabled) return
    let stopped = false
    let unlisten: (() => void) | null = null
    void import('@tauri-apps/api/event')
      .then(({ listen }) => listen(STOP_REQUESTED_EVENT, () => stopSharingRef.current()))
      .then((stop) => {
        if (stopped) stop()
        else unlisten = stop
      })
      .catch(() => undefined)
    return () => {
      stopped = true
      unlisten?.()
    }
  }, [enabled])

  const trackRef = useRef(screenTrack)
  useEffect(() => { trackRef.current = screenTrack })
  // A page that was reloaded during a share left its bar behind.
  useEffect(() => {
    if (enabled && !trackRef.current) callDesktop('desktop_close_share_bar')
  }, [enabled])

  const trackId = screenTrack?.id
  useEffect(() => {
    if (!enabled) return
    if (!trackId) return
    const surface = trackRef.current?.getSettings().displaySurface
    callDesktop('desktop_show_share_bar', {
      entireScreen: surface !== 'window' && surface !== 'browser',
      audio: getVoiceDiagnosticsSnapshot()?.screenShare?.audioPublished === true,
    })
    return () => callDesktop('desktop_close_share_bar')
  }, [enabled, trackId])
}
