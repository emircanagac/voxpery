import { describe, expect, it } from 'vitest'
import { timeLeft } from './timeLeft'

describe('timeLeft', () => {
  it('names the largest whole unit', () => {
    const now = Date.parse('2026-01-01T00:00:00Z')
    const after = (minutes: number) => timeLeft(new Date(now + minutes * 60_000).toISOString(), now)
    expect([-5, 1, 30, 60, 23 * 60, 24 * 60, 7 * 1440 - 1, 7 * 1440].map(after)).toEqual([
      '1 minute left', '1 minute left', '30 minutes left', '1 hour left', '23 hours left', '1 day left', '7 days left', '7 days left',
    ])
  })
})
