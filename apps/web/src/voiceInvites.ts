import { dmApi } from './api'
import { conversationLink } from './conversationPaths'
import { t } from './i18n'
import { useAuthStore } from './stores/auth'
import type { Channel } from './types'

/** After this long without an answer, somebody can be asked again. */
const REPEAT_AFTER_MS = 10 * 60 * 1000

/** When a person was last asked into a channel. Leaving and coming back must not let somebody be asked again and again. */
const invitedAt = new Map<string, number>()

const inviteKey = (channelId: string, userId: string) => [useAuthStore.getState().user?.id, channelId, userId].join(':')

export function wasInvitedLately(channelId: string, userId: string): boolean {
  const at = invitedAt.get(inviteKey(channelId, userId))
  return at !== undefined && Date.now() - at < REPEAT_AFTER_MS
}

/** Asks a friend into a voice channel with a direct message, under the same rules and limits as one typed by hand. */
export async function sendVoiceInvite(channel: Pick<Channel, 'id' | 'name' | 'server_id'>, userId: string) {
  const { token } = useAuthStore.getState()
  const conversation = await dmApi.getOrCreateChannel(userId, token)
  const link = conversationLink({ serverId: channel.server_id, channelId: channel.id })
  await dmApi.sendMessage(conversation.id, t('Join me in {{channel}}: {{link}}', { channel: channel.name, link }), [], token)
  invitedAt.set(inviteKey(channel.id, userId), Date.now())
}
