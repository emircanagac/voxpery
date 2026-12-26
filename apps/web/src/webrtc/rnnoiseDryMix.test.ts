import { describe, expect, it } from 'vitest'
import { DryMix, IDLE_DRY_GAIN, SPEECH_DRY_GAIN } from './rnnoiseDryMix'

describe('DryMix', () => {
  it('keeps some of the original while someone speaks and shortly after', () => {
    const mix = new DryMix()
    expect(mix.next(0.1)).toBe(IDLE_DRY_GAIN)
    expect(mix.next(0.9)).toBe(SPEECH_DRY_GAIN)
    const after = Array.from({ length: 25 }, () => mix.next(0))
    expect(after.filter((gain) => gain === SPEECH_DRY_GAIN)).toHaveLength(19)
    expect(after.at(-1)).toBe(IDLE_DRY_GAIN)
  })
})
