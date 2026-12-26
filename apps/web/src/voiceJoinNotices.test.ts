import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { JOIN_GROUP_MS, showVoiceJoinNotice } from './voiceJoinNotices'
import { useAppStore } from './stores/app'
import { useToastStore } from './stores/toast'

const sound = vi.hoisted(() => ({ playMessageNotificationSound: vi.fn(), shouldPlayNotificationSound: vi.fn(() => true) }))
const push = vi.hoisted(() => ({ showPushNotification: vi.fn(), shouldShowPushNotification: vi.fn(() => true) }))
const voice = vi.hoisted(() => ({ joinVoiceChannelInPlace: vi.fn() }))
vi.mock('./notificationSound', () => sound)
vi.mock('./pushNotifications', () => push)
vi.mock('./components/voiceChannelNavigation', () => voice)

let channels = 0
let channelId = ''
const joined = (...names: string[]) => ({
  server_id: 's1',
  server_name: 'Campfire Crew',
  channel_id: channelId,
  channel_name: 'Gaming',
  people: names.map((username) => ({ user_id: username, username, avatar_url: null })),
})
const cards = () => useToastStore.getState().toasts

describe('voice join notices', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    channelId = `voice-${++channels}`
    useToastStore.setState({ toasts: [] })
    useAppStore.setState({ joinedVoiceChannelId: null })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows who joined, with a button that joins the channel', () => {
    showVoiceJoinNotice(joined('luna'), 'online')

    expect(cards()).toHaveLength(1)
    expect(cards()[0]).toMatchObject({ title: 'luna is in Gaming', message: 'Campfire Crew', person: { username: 'luna' } })
    expect(push.showPushNotification).toHaveBeenCalledWith(expect.objectContaining({
      target: { kind: 'voice_channel', serverId: 's1', channelId },
    }))
    cards()[0].action?.onSelect()
    expect(voice.joinVoiceChannelInPlace).toHaveBeenCalledWith(channelId)
    expect(cards()).toHaveLength(0)
  })

  it('makes one notice of joins that follow each other quickly', () => {
    showVoiceJoinNotice(joined('luna'), 'online')
    showVoiceJoinNotice(joined('nova', 'luna'), 'online')
    showVoiceJoinNotice(joined('mira', 'luna', 'nova'), 'online')

    expect(cards().map((card) => card.title)).toEqual(['mira and 2 others are in Gaming'])
    expect(sound.playMessageNotificationSound).toHaveBeenCalledTimes(1)
    expect(push.showPushNotification).toHaveBeenCalledTimes(1)

    // A closed card stays closed until the group is over.
    useToastStore.getState().dismissToast(cards()[0].id)
    showVoiceJoinNotice(joined('kai', 'luna'), 'online')
    expect(cards()).toHaveLength(0)
    vi.advanceTimersByTime(JOIN_GROUP_MS)
    showVoiceJoinNotice(joined('juno', 'luna'), 'online')
    expect(cards().map((card) => card.title)).toEqual(['juno and luna are in Gaming'])
    expect(sound.playMessageNotificationSound).toHaveBeenCalledTimes(2)
  })

  it('stays quiet while the user is in voice', () => {
    useAppStore.setState({ joinedVoiceChannelId: 'other' })
    showVoiceJoinNotice(joined('luna'), 'online')
    expect(cards()).toHaveLength(0)
    expect(sound.playMessageNotificationSound).not.toHaveBeenCalled()
  })
})
