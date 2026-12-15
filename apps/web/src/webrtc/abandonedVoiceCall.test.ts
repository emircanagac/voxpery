import { afterEach, describe, expect, it } from 'vitest'
import { forgetVoiceCall, rememberVoiceCall, takeAbandonedVoiceCall } from './abandonedVoiceCall'

describe('abandoned voice call', () => {
  afterEach(() => localStorage.clear())

  it('gives back a recent call of the same user once', () => {
    rememberVoiceCall('user-1', 'channel-1', 1_000)
    expect(takeAbandonedVoiceCall('user-1', 1_000 + 170_000)).toBe('channel-1')
    expect(takeAbandonedVoiceCall('user-1', 1_000 + 170_000)).toBeNull()
  })

  it('leaves an old call, another account and a broken value alone, and forgets them', () => {
    rememberVoiceCall('user-1', 'channel-1', 1_000)
    expect(takeAbandonedVoiceCall('user-1', 1_000 + 190_000)).toBeNull()
    rememberVoiceCall('user-1', 'channel-1', 1_000)
    expect(takeAbandonedVoiceCall('user-2', 2_000)).toBeNull()
    expect(localStorage.getItem('voxpery-voice-call')).toBeNull()
    localStorage.setItem('voxpery-voice-call', '{"userId":"user-1"}')
    expect(takeAbandonedVoiceCall('user-1')).toBeNull()
  })

  it('has nothing to give back after the call was left', () => {
    rememberVoiceCall('user-1', 'channel-1')
    forgetVoiceCall()
    expect(takeAbandonedVoiceCall('user-1')).toBeNull()
  })
})
