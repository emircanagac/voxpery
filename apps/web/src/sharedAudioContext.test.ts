import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getSharedAudioContext,
  holdSharedAudioContext,
  holdSharedAudioContextFor,
  resetSharedAudioContextForTests,
} from './sharedAudioContext'

class FakeAudioContext {
  static created = 0
  state: AudioContextState = 'running'
  readonly options?: AudioContextOptions
  resume = vi.fn(async () => { this.state = 'running' })
  suspend = vi.fn(async () => { this.state = 'suspended' })

  constructor(options?: AudioContextOptions) {
    FakeAudioContext.created += 1
    this.options = options
  }
}

describe('shared AudioContext', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    FakeAudioContext.created = 0
    resetSharedAudioContextForTests()
    vi.stubGlobal('AudioContext', FakeAudioContext)
  })

  afterEach(() => {
    resetSharedAudioContextForTests()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('creates one 48 kHz context and suspends it shortly after creation when nobody holds it', async () => {
    const ctx = getSharedAudioContext() as unknown as FakeAudioContext
    expect(getSharedAudioContext()).toBe(ctx as unknown as AudioContext)
    expect(FakeAudioContext.created).toBe(1)
    expect(ctx.options).toEqual({ sampleRate: 48_000 })

    await vi.advanceTimersByTimeAsync(1500)
    expect(ctx.suspend).toHaveBeenCalledOnce()
    expect(ctx.state).toBe('suspended')
  })

  it('runs while held and suspends only after the last hold ends', async () => {
    const ctx = getSharedAudioContext() as unknown as FakeAudioContext
    await vi.advanceTimersByTimeAsync(1500)
    expect(ctx.state).toBe('suspended')

    const call = holdSharedAudioContext()
    const detector = holdSharedAudioContext()
    expect(ctx.resume).toHaveBeenCalled()
    expect(ctx.state).toBe('running')

    call.release()
    call.release()
    await vi.advanceTimersByTimeAsync(5000)
    expect(ctx.state).toBe('running')

    detector.release()
    await vi.advanceTimersByTimeAsync(1499)
    expect(ctx.state).toBe('running')
    await vi.advanceTimersByTimeAsync(1)
    expect(ctx.state).toBe('suspended')
  })

  it('keeps the context running for a short sound and a moment after it', async () => {
    const ctx = getSharedAudioContext() as unknown as FakeAudioContext
    await vi.advanceTimersByTimeAsync(1500)

    expect(holdSharedAudioContextFor(0.3)).toBe(ctx as unknown as AudioContext)
    expect(ctx.state).toBe('running')
    await vi.advanceTimersByTimeAsync(550 + 1499)
    expect(ctx.state).toBe('running')
    await vi.advanceTimersByTimeAsync(1)
    expect(ctx.state).toBe('suspended')

    // A new hold before the suspension cancels it.
    holdSharedAudioContextFor(0.1)
    await vi.advanceTimersByTimeAsync(350 + 1000)
    const call = holdSharedAudioContext()
    await vi.advanceTimersByTimeAsync(5000)
    expect(ctx.state).toBe('running')
    call.release()
  })

  it('replaces a closed context', () => {
    const first = getSharedAudioContext() as unknown as FakeAudioContext
    first.state = 'closed'
    expect(getSharedAudioContext()).not.toBe(first as unknown as AudioContext)
    expect(FakeAudioContext.created).toBe(2)
  })
})
