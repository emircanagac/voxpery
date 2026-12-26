import { useCallback, useEffect, useRef, useState } from 'react'
import { t } from '../i18n'
import { useToastStore } from '../stores/toast'
import { openStreamWindow, streamWindowSupported, type StreamWindow } from '../webrtc/streamWindow'

/**
 * The one watched stream that is shown in a window outside Voxpery. `keepVideoOf` hears whose
 * stream that is: its picture has to go on while the page itself is hidden.
 */
export function useStreamWindow(watchedPeerIds: ReadonlySet<string>, keepVideoOf: (peerId: string | null) => void) {
  const [shown, setShown] = useState<{ peerId: string; opened: StreamWindow } | null>(null)
  const shownRef = useRef(shown)
  const openingRef = useRef(false)

  const show = useCallback((next: { peerId: string; opened: StreamWindow } | null) => {
    shownRef.current = next
    setShown(next)
    keepVideoOf(next?.peerId ?? null)
  }, [keepVideoOf])

  const close = useCallback((returnToApp = false) => {
    shownRef.current?.opened.close(returnToApp)
    show(null)
  }, [show])

  const open = useCallback(async (peerId: string, title: string) => {
    if (openingRef.current) return
    openingRef.current = true
    try {
      // A browser has one such window at a time; asking for it again would close the first.
      if (shownRef.current) close()
      const opened = await openStreamWindow(title, () => show(null))
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined)
      show({ peerId, opened })
    } catch {
      useToastStore.getState().pushToast({ level: 'error', title: t('Could not open the window'), message: t('The stream stays in Voxpery. Try again.') })
    } finally {
      openingRef.current = false
    }
  }, [close, show])

  // The share ended, the user stopped watching it or left the call.
  useEffect(() => {
    if (shown && !watchedPeerIds.has(shown.peerId)) close()
  }, [close, shown, watchedPeerIds])
  useEffect(() => () => shownRef.current?.opened.close(), [])

  return { supported: streamWindowSupported(), shown, open, close }
}
