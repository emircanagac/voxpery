import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '../stores/app'
import { VoiceStageParticipantTile } from './VoiceSpeaking'

const played = vi.hoisted(() => [] as boolean[])
vi.mock('./AvatarImage', () => ({
  default: ({ playing }: { playing?: boolean }) => {
    played.push(!!playing)
    return null
  },
}))

describe('VoiceStageParticipantTile', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    played.length = 0
  })
  afterEach(() => vi.useRealTimers())

  it('turns the ring off at once and lets a moving photo play on for a second', () => {
    const speak = (speaking: boolean) => act(() => useAppStore.getState().setVoiceSpeaking(speaking ? ['kai'] : [], false))
    const { container } = render(
      <VoiceStageParticipantTile userId="kai" isLocal={false} quiet={false} avatarUrl="/kai.gif" initial="K" name="kai" statusLine={null} />,
    )
    const ring = () => container.querySelector('.voice-stage-avatar.is-speaking')
    expect(played.at(-1)).toBe(false)
    speak(true)
    expect(ring()).not.toBeNull()
    expect(played.at(-1)).toBe(true)

    const beforePause = played.length
    speak(false)
    expect(ring()).toBeNull()
    act(() => vi.advanceTimersByTime(500))
    speak(true)
    expect(played.slice(beforePause)).not.toContain(false)

    speak(false)
    act(() => vi.advanceTimersByTime(1100))
    expect(played.at(-1)).toBe(false)
  })
})
