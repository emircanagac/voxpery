/** At most one refresh of a kind starts in this time. */
export const REFRESH_BURST_MS = 1000

const bursts = new Map<string, { next: (() => void) | null }>()

/**
 * Runs `refresh` at once, and folds further calls with the same key into one that runs when the
 * burst time is over. Somebody changing a server or a group many times in a row must not make
 * every other member's app load its data once per change.
 */
export function refreshOncePerBurst(key: string, refresh: () => void): void {
  const burst = bursts.get(key)
  if (burst) {
    burst.next = refresh
    return
  }
  const started = { next: null as (() => void) | null }
  bursts.set(key, started)
  setTimeout(() => {
    bursts.delete(key)
    if (started.next) refreshOncePerBurst(key, started.next)
  }, REFRESH_BURST_MS)
  refresh()
}

/** Forgets running bursts; for tests. */
export function resetRefreshBursts(): void {
  bursts.clear()
}
