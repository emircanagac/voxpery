import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { blockApi } from '../api/blocks'
import { clearLocalSessionData } from '../localSessionData'
import { getRemotePlaybackVolume, readRemotePlaybackVolumes, saveVoiceVolume, setVoiceMutedForMe } from '../webrtc/remotePlaybackVolume'
import { blockPerson, isBlocked, syncBlocks, unblockPerson, useBlocksStore } from './blocks'

const ben = { id: 'ben', username: 'ben', avatar_url: null, blocked_at: '2026-01-01T00:00:00Z' }
const volume = (userId = 'ben') => getRemotePlaybackVolume(readRemotePlaybackVolumes(), 'voice', userId)

beforeEach(() => {
  localStorage.clear()
  vi.spyOn(blockApi, 'block').mockResolvedValue(undefined)
  vi.spyOn(blockApi, 'unblock').mockResolvedValue(undefined)
})

afterEach(() => {
  clearLocalSessionData()
  vi.restoreAllMocks()
})

describe('blocked people', () => {
  it('are muted in voice until the user unmutes them, and keep their own level', async () => {
    saveVoiceVolume('ben', 140)
    await blockPerson(ben, null)
    expect(isBlocked('ben')).toBe(true)
    expect(volume()).toBe(0)
    expect(volume('ada')).toBe(100)

    setVoiceMutedForMe('ben', false)
    expect(volume()).toBe(140)
    setVoiceMutedForMe('ben', true)
    expect(volume()).toBe(0)
    setVoiceMutedForMe('ben', false)
    expect(volume()).toBe(140)

    // A new block mutes again, also after they were heard during the last one.
    await unblockPerson('ben', null)
    expect(volume()).toBe(140)
    await blockPerson(ben, null)
    expect(volume()).toBe(0)
    await unblockPerson('ben', null)
    expect(volume()).toBe(140)
  })

  it('come from the server, which tells of blocks made on another device', async () => {
    const list = vi.spyOn(blockApi, 'list').mockResolvedValue([ben])
    expect(await syncBlocks(null)).toBe(true)
    expect(await syncBlocks(null)).toBe(false)
    expect(isBlocked('ben')).toBe(true)
    list.mockResolvedValue([])
    expect(await syncBlocks(null)).toBe(true)
    expect(isBlocked('ben')).toBe(false)
  })

  it('are forgotten on sign-out', async () => {
    await blockPerson(ben, null)
    expect(JSON.stringify(localStorage)).toContain('ben')
    clearLocalSessionData()
    expect(useBlocksStore.getState().people).toEqual([])
    expect(JSON.stringify(localStorage)).not.toContain('ben')
  })
})
