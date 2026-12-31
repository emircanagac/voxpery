import { useEffect } from 'react'
import { create } from 'zustand'
import { getLocaleTag, t } from './i18n'

type DayOfYear = readonly [month: number, day: number]

/**
 * Decorations of the top bar for some days of every year. An event is one entry in TOPBAR_EVENTS
 * and its still drawings in `public/topbar-events`; the top bar and the settings read them from here.
 */
export interface TopbarEvent {
  /** Part of the storage key, so it never changes. */
  id: string
  /** First and last day, both included, by the date of the device. May run over the end of a year. */
  from: DayOfYear
  to: DayOfYear
  title: string
  description: string
  art: Partial<Record<TopbarPlace, string>>
}

/**
 * - `sides`: along the top edge on both sides of the search box; 384 x 26 px in four equal parts,
 *   repeated. Only whole parts are drawn, and nothing where fewer than two fit.
 * - `search`: along the top of the search box; 160 x 16 px, repeated.
 * - `logo`: over the logo; 52 x 52 px with the 32 px logo in the center.
 */
export type TopbarPlace = 'sides' | 'search' | 'logo'

export const TOPBAR_EVENTS: readonly TopbarEvent[] = [
  {
    id: 'new-year',
    from: [12, 1],
    to: [1, 15],
    title: t('New Year'),
    description: t('Lights, snow on the search box and a hat for the fox.'),
    art: {
      sides: '/topbar-events/new-year-lights.svg',
      search: '/topbar-events/new-year-snow.svg',
      logo: '/topbar-events/new-year-hat.svg',
    },
  },
]

const order = ([month, day]: DayOfYear) => month * 100 + day

/** The event of a day, whether its decorations are shown or not. */
export function topbarEventOn(date: Date, events = TOPBAR_EVENTS): TopbarEvent | null {
  const today = order([date.getMonth() + 1, date.getDate()])
  return events.find(({ from, to }) => (
    order(from) <= order(to)
      ? today >= order(from) && today <= order(to)
      : today >= order(from) || today <= order(to)
  )) ?? null
}

/** "December 1 to January 15" */
export function topbarEventDates({ from, to }: TopbarEvent): string {
  const format = new Intl.DateTimeFormat(getLocaleTag(), { month: 'long', day: 'numeric' })
  const name = ([month, day]: DayOfYear) => format.format(new Date(2024, month - 1, day))
  return t('{{from}} to {{to}}', { from: name(from), to: name(to) })
}

/** Set to "0" on a device where the event's decorations are off; it stays for the next years. */
export const topbarEventStorageKey = (id: string) => `voxpery-settings-topbar-event-${id}`

function readShown(event: TopbarEvent | null): boolean {
  try {
    return event !== null && localStorage.getItem(topbarEventStorageKey(event.id)) !== '0'
  } catch {
    return true
  }
}

interface TopbarEventState {
  event: TopbarEvent | null
  shown: boolean
  setShown: (shown: boolean) => void
  /** Looks at the date again. */
  refresh: () => void
}

export const useTopbarEvent = create<TopbarEventState>((set, get) => {
  const now = () => {
    const event = topbarEventOn(new Date())
    return { event, shown: readShown(event) }
  }
  return {
    ...now(),
    setShown: (shown) => {
      const { event } = get()
      if (!event) return
      try {
        if (shown) localStorage.removeItem(topbarEventStorageKey(event.id))
        else localStorage.setItem(topbarEventStorageKey(event.id), '0')
      } catch { /* Storage may be unavailable; the choice then holds for this visit only. */ }
      set({ shown })
    },
    refresh: () => {
      if (topbarEventOn(new Date()) !== get().event) set(now())
    },
  }
})

/** An app left open for days follows the calendar: it looks at the date after midnight and when it is seen again. */
export function useTopbarEventDates() {
  const refresh = useTopbarEvent((s) => s.refresh)
  useEffect(() => {
    let timer = 0
    const look = () => {
      refresh()
      window.clearTimeout(timer)
      const now = new Date()
      timer = window.setTimeout(look, new Date(now).setHours(24, 0, 1, 0) - now.getTime())
    }
    look()
    document.addEventListener('visibilitychange', look)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', look)
    }
  }, [refresh])
}
