import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { REFRESH_BURST_MS, refreshOncePerBurst, resetRefreshBursts } from './refreshBurst'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => {
  resetRefreshBursts()
  vi.useRealTimers()
})

it('runs the first refresh at once and folds a burst into one more', () => {
  const refresh = vi.fn()
  for (let i = 0; i < 50; i += 1) refreshOncePerBurst('server', () => refresh(i))
  expect(refresh).toHaveBeenCalledExactlyOnceWith(0)
  vi.advanceTimersByTime(REFRESH_BURST_MS)
  expect(refresh).toHaveBeenCalledTimes(2)
  expect(refresh).toHaveBeenLastCalledWith(49)
  vi.advanceTimersByTime(REFRESH_BURST_MS * 5)
  expect(refresh).toHaveBeenCalledTimes(2)
  refreshOncePerBurst('server', () => refresh('later'))
  expect(refresh).toHaveBeenLastCalledWith('later')
})

it('keeps different refreshes apart', () => {
  const [one, two] = [vi.fn(), vi.fn()]
  refreshOncePerBurst('one', one)
  refreshOncePerBurst('two', two)
  expect(one).toHaveBeenCalledOnce()
  expect(two).toHaveBeenCalledOnce()
})
