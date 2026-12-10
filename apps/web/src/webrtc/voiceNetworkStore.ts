import { create } from 'zustand'

/**
 * The voice ping the call bar shows, kept apart from the call state: the diagnostics sample it
 * every 0.7-2.5 s, and only the ping chip should redraw for it, not the call bar and the stage.
 * It changes only when the shown whole-millisecond value changes.
 */
interface VoiceNetworkState {
  pingMs: number | null
  setPingMs: (pingMs: number | null) => void
}

export const useVoiceNetworkStore = create<VoiceNetworkState>((set, get) => ({
  pingMs: null,
  setPingMs: (pingMs) => {
    const next = pingMs == null || !Number.isFinite(pingMs) ? null : Math.round(pingMs)
    if (get().pingMs !== next) set({ pingMs: next })
  },
}))
