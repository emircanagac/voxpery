import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TOPBAR_EVENTS, topbarEventDates, topbarEventOn, topbarEventStorageKey, useTopbarEvent, type TopbarEvent } from './topbarEvents'

const drawings = Object.keys(import.meta.glob('../public/topbar-events/*'))
const day = (year: number, month: number, date: number, hour = 12) => new Date(year, month - 1, date, hour)
const idOn = (...at: Parameters<typeof day>) => topbarEventOn(day(...at))?.id ?? null

describe('top bar events', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.useRealTimers()
  })

  it('shows New Year from December 1 to January 15 of every year, both days included', () => {
    for (const year of [2026, 2027, 2031]) {
      expect(idOn(year, 11, 30, 23)).toBeNull()
      expect(idOn(year, 12, 1, 0)).toBe('new-year')
      expect(idOn(year, 12, 31, 23)).toBe('new-year')
      expect(idOn(year + 1, 1, 1, 0)).toBe('new-year')
      expect(idOn(year + 1, 1, 15, 23)).toBe('new-year')
      expect(idOn(year + 1, 1, 16, 0)).toBeNull()
      expect(idOn(year + 1, 7, 1)).toBeNull()
    }
  })

  it('takes an event that starts and ends in one year', () => {
    const spring: TopbarEvent = { ...TOPBAR_EVENTS[0], id: 'spring', from: [3, 28], to: [4, 2] }
    const on = (month: number, date: number) => topbarEventOn(day(2027, month, date), [spring])?.id ?? null
    expect([on(3, 27), on(3, 28), on(4, 2), on(4, 3), on(12, 31)]).toEqual([null, 'spring', 'spring', null, null])
  })

  it('names the days and has every drawing', () => {
    expect(topbarEventDates(TOPBAR_EVENTS[0])).toBe('December 1 to January 15')
    for (const path of TOPBAR_EVENTS.flatMap((event) => Object.values(event.art))) {
      expect(drawings).toContain(`../public${path}`)
    }
  })

  it('comes and goes with the date, and stays off next year once turned off', () => {
    vi.useFakeTimers()
    const { refresh } = useTopbarEvent.getState()
    const lookOn = (...at: Parameters<typeof day>) => {
      vi.setSystemTime(day(...at))
      refresh()
      const { event, shown } = useTopbarEvent.getState()
      return event ? shown : null
    }
    expect(lookOn(2026, 11, 30)).toBeNull()
    expect(lookOn(2026, 12, 1)).toBe(true)
    useTopbarEvent.getState().setShown(false)
    expect(localStorage.getItem(topbarEventStorageKey('new-year'))).toBe('0')
    expect(lookOn(2026, 12, 21)).toBe(false)
    expect(lookOn(2027, 1, 16)).toBeNull()
    expect(lookOn(2027, 12, 1)).toBe(false)
    useTopbarEvent.getState().setShown(true)
    expect(localStorage.getItem(topbarEventStorageKey('new-year'))).toBeNull()
    expect(lookOn(2028, 1, 16)).toBeNull()
  })
})
