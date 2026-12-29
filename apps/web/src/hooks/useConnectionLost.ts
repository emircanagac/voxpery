import { useEffect, useState } from 'react'
import { useSocketStore } from '../stores/socket'

/** A drop shorter than this heals without the user having to know about it. */
const SHOW_AFTER_MS = 3000

/** Whether the realtime connection has been down for long enough to say so. */
export function useConnectionLost(): boolean {
  const disconnectedSince = useSocketStore((s) => s.disconnectedSince)
  // The outage that was last long enough; a new outage waits out the delay again.
  const [lostSince, setLostSince] = useState<number | null>(null)

  useEffect(() => {
    if (disconnectedSince === null) return
    const remaining = Math.max(0, SHOW_AFTER_MS - (Date.now() - disconnectedSince))
    const timer = window.setTimeout(() => setLostSince(disconnectedSince), remaining)
    return () => window.clearTimeout(timer)
  }, [disconnectedSince])

  return disconnectedSince !== null && lostSince === disconnectedSince
}
