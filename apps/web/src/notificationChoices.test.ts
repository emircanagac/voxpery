import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { notificationApi, type NotificationChoices } from './api/notifications'
import { applyNotificationChoices, chooseServerNotifications, mute, notificationPreferenceForServer, unmute, watchMutes } from './notificationChoices'
import { setServerNotificationPreference } from './notificationPreferences'
import { useAppStore } from './stores/app'
import { useToastStore } from './stores/toast'

vi.mock('./api/notifications', () => ({
  notificationApi: { setMutes: vi.fn(), setServerLevel: vi.fn() },
}))

const none: NotificationChoices = {
  muted_server_ids: [], muted_channel_ids: [], muted_dm_channel_ids: [], mute_seconds_left: {}, server_levels: {},
}

describe('notificationChoices', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
    vi.mocked(notificationApi.setMutes).mockReset().mockResolvedValue(none)
    vi.mocked(notificationApi.setServerLevel).mockReset().mockResolvedValue(none)
    useToastStore.setState({ toasts: [] })
    useAppStore.setState({
      mutedServerIds: [], mutedChannelIds: [], mutedDmChannelIds: [], muteEndsAt: {}, serverNotificationLevels: {},
      serverUnreadByChannel: {}, serverMentionsByChannel: {}, channelsByServerId: {},
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('mutes at once for the chosen time and sends the choice to the server', async () => {
    useAppStore.setState({ serverUnreadByChannel: { c1: 4, c2: 1 }, serverMentionsByChannel: { c1: 1 } })
    vi.mocked(notificationApi.setMutes).mockResolvedValue({ ...none, muted_channel_ids: ['c1'], mute_seconds_left: { c1: 3600 } })

    const done = mute('channel', 'c1', 60)
    expect(useAppStore.getState().mutedChannelIds).toEqual(['c1'])
    expect(useAppStore.getState().serverUnreadByChannel).toEqual({ c2: 1 })
    expect(useAppStore.getState().serverMentionsByChannel).toEqual({})
    await done
    expect(notificationApi.setMutes).toHaveBeenCalledWith(
      { server_ids: [], channel_ids: ['c1'], dm_channel_ids: [] }, true, null, 60)
    expect(useAppStore.getState().muteEndsAt).toEqual({ c1: Date.now() + 3_600_000 })
  })

  it('takes a change back when the server refuses it', async () => {
    useAppStore.setState({ mutedServerIds: ['s1'] })
    vi.mocked(notificationApi.setMutes).mockRejectedValue(new Error('offline'))
    const done = unmute('server', 's1')
    expect(useAppStore.getState().mutedServerIds).toEqual([])
    await done
    expect(useAppStore.getState().mutedServerIds).toEqual(['s1'])
    expect(useToastStore.getState().toasts).toHaveLength(1)
  })

  it('lifts mutes when their time ends and asks for the unread messages again', () => {
    const onUnmuted = vi.fn()
    const stop = watchMutes(onUnmuted)
    // From another device: one hour, eight hours and without an end.
    applyNotificationChoices({
      ...none, muted_server_ids: ['s1', 'forever'], muted_dm_channel_ids: ['dm1'], mute_seconds_left: { s1: 3600, dm1: 28_800 },
    })
    vi.advanceTimersByTime(3_599_000)
    expect(useAppStore.getState().mutedServerIds).toEqual(['s1', 'forever'])
    vi.advanceTimersByTime(1000)
    expect(useAppStore.getState().mutedServerIds).toEqual(['forever'])
    expect(onUnmuted).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(7 * 3_600_000)
    expect(useAppStore.getState().mutedDmChannelIds).toEqual([])
    expect(useAppStore.getState().mutedServerIds).toEqual(['forever'])
    // The unread count of a conversation goes on while it is muted.
    expect(onUnmuted).toHaveBeenCalledTimes(1)
    stop()
    applyNotificationChoices(none)
    expect(onUnmuted).toHaveBeenCalledTimes(1)
  })

  it('uses the choice of the server before the setting of the device', async () => {
    setServerNotificationPreference('mentions')
    vi.mocked(notificationApi.setServerLevel).mockResolvedValue({ ...none, server_levels: { s1: 'all', s2: 'none' } })
    await chooseServerNotifications('s2', 'none')
    expect([
      notificationPreferenceForServer('s1'), notificationPreferenceForServer('s2'), notificationPreferenceForServer('s3'),
    ]).toEqual(['all', 'none', 'mentions'])
  })
})
