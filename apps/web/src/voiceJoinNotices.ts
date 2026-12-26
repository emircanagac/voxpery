import { t } from './i18n'
import { joinVoiceChannelInPlace } from './components/voiceChannelNavigation'
import { playMessageNotificationSound, shouldPlayNotificationSound } from './notificationSound'
import { shouldShowPushNotification, showPushNotification } from './pushNotifications'
import { useAppStore } from './stores/app'
import { useToastStore } from './stores/toast'
import type { WsEventDataMap } from './types'

/** Joins that follow each other this quickly are one notice: its text changes, nothing sounds again. */
export const JOIN_GROUP_MS = 60_000
const CARD_TTL_MS = 12_000

type VoiceChannelJoined = WsEventDataMap['VoiceChannelJoined']

const lastAlertAt = new Map<string, number>()

export function voiceJoinText({ people, channel_name: channel }: VoiceChannelJoined): string {
  const [name, second] = people.map((person) => person.username)
  if (people.length <= 1) return t('{{name}} is in {{channel}}', { name, channel })
  if (people.length === 2) return t('{{name}} and {{other}} are in {{channel}}', { name, other: second, channel })
  return t('{{name}} and {{count}} others are in {{channel}}', { name, count: people.length - 1, channel })
}

/**
 * Tells that someone joined a voice channel this user chose. The server leaves out everyone who
 * should not hear of it (Do Not Disturb, muted, already in voice, no access).
 */
export function showVoiceJoinNotice(event: VoiceChannelJoined, myStatus: string | undefined): void {
  const newcomer = event.people[0]
  if (!newcomer || useAppStore.getState().joinedVoiceChannelId) return

  const key = `voice-join:${event.channel_id}`
  const { toasts, pushToast, dismissToast } = useToastStore.getState()
  const now = Date.now()
  const isGrouped = now - (lastAlertAt.get(event.channel_id) ?? -Infinity) < JOIN_GROUP_MS
  // A card the user closed does not come back for the next one of the same group.
  if (isGrouped && !toasts.some((toast) => toast.key === key)) return

  const title = voiceJoinText(event)
  pushToast({
    key,
    level: 'info',
    title,
    message: event.server_name,
    person: { username: newcomer.username, avatarUrl: newcomer.avatar_url },
    action: {
      label: t('Join'),
      onSelect: () => {
        dismissToast(key)
        void joinVoiceChannelInPlace(event.channel_id)
      },
    },
  }, CARD_TTL_MS)
  if (isGrouped) return

  lastAlertAt.set(event.channel_id, now)
  if (shouldPlayNotificationSound(myStatus)) playMessageNotificationSound()
  if (shouldShowPushNotification(myStatus)) {
    showPushNotification({
      title,
      body: event.server_name,
      tag: key,
      target: { kind: 'voice_channel', serverId: event.server_id, channelId: event.channel_id },
    })
  }
}
