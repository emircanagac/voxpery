import { describe, expect, it } from 'vitest'
import { createStreamFreezeDetector } from './streamFreeze'

/** Feeds frames per second to the detector twice a second and returns its answer after each second. */
function run(rates: number[], isFrozen = createStreamFreezeDetector()) {
  let now = 0
  let frames = 0
  return rates.map((rate) => {
    let answer = false
    for (let half = 0; half < 2; half += 1) {
      now += 500
      frames += half === 0 ? Math.ceil(rate / 2) : Math.floor(rate / 2)
      answer = isFrozen(now, frames)
    }
    return answer
  })
}
const seconds = (count: number, rate: number) => Array<number>(count).fill(rate)

describe('createStreamFreezeDetector', () => {
  it('reports a moving window that was minimized and stops when it is back', () => {
    // Measured in Chromium on Windows with a small animated window that was minimized for 10 seconds.
    const measured = [54, 55, 57, 56, 57, 58, 57, 55, 55, 57, 56, 24, 1, 1, 1, 1, 1, 1, 1, 1, 1, 39, 57, 58]
    const answers = run(measured)
    const from = answers.indexOf(true)
    expect(from).toBeGreaterThan(11)
    expect(from).toBeLessThanOrEqual(17)
    expect(answers.slice(from, 21)).toEqual(seconds(21 - from, 1).map(() => true))
    expect(answers.slice(21)).toEqual([false, false, false])
  })

  it('says nothing about a window that stands still, or that only scrolled for a moment', () => {
    expect(run(seconds(60, 1))).not.toContain(true)
    expect(run([...seconds(20, 1), ...seconds(4, 60), ...seconds(30, 1)])).not.toContain(true)
  })

  it('leaves connection problems and slow streams to their own messages', () => {
    expect(run([...seconds(20, 60), ...seconds(30, 0)])).not.toContain(true)
    expect(run([...seconds(20, 60), ...seconds(30, 3)])).not.toContain(true)
    // The game slowed down first; a still picture a while later is no sign of a minimized window.
    expect(run([...seconds(20, 60), ...seconds(12, 6), ...seconds(20, 1)])).not.toContain(true)
  })

  it('starts over when the frame counter is unknown or begins again', () => {
    const isFrozen = createStreamFreezeDetector()
    run([...seconds(20, 60), ...seconds(8, 1)], isFrozen)
    expect(isFrozen(60_000, null)).toBe(false)
    expect(run(seconds(20, 1), isFrozen)).not.toContain(true)
  })
})
