import type { Channel } from './api'
import { dmApi } from './api/dm'
import { notificationApi } from './api/notifications'
import { conversationLink } from './conversationPaths'
import { t } from './i18n'
import { releaseChannelUnread } from './notificationSync'
import { useAppStore } from './stores/app'
import { useAuthStore } from './stores/auth'
import { useToastStore } from './stores/toast'

/** Copies text and says so in a notice. */
export function copyToClipboard(text: string, title: string) {
    const { pushToast } = useToastStore.getState()
    const write = navigator.clipboard?.writeText(text) ?? Promise.reject(new Error('Clipboard unavailable'))
    void write.then(
        () => pushToast({ level: 'info', title, message: '' }),
        () => pushToast({ level: 'error', title: t('Could not copy'), message: t('The clipboard is not available here.') }),
    )
}

/** Only members who may see the channel can open the link. */
export function copyChannelLink(channel: Pick<Channel, 'id' | 'server_id'>) {
    copyToClipboard(conversationLink({ serverId: channel.server_id, channelId: channel.id }), t('Channel link copied'))
}

/** Clears the unread count of a channel here and on the person's other devices. */
async function markAsRead(channelIds: string[], request: Promise<unknown>) {
    const store = useAppStore.getState()
    for (const channelId of channelIds) {
        releaseChannelUnread(channelId)
        store.clearServerUnread(channelId)
        store.clearServerMention(channelId)
    }
    try {
        await request
    } catch {
        useToastStore.getState().pushToast({ level: 'error', title: t('Could not mark as read'), message: t('Try again.') })
    }
}

export function markChannelAsRead(channelId: string) {
    return markAsRead([channelId], notificationApi.markChannelRead(channelId, undefined, useAuthStore.getState().token))
}

export function markServerAsRead(serverId: string) {
    const channels = useAppStore.getState().channelsByServerId[serverId] ?? []
    return markAsRead(channels.map((channel) => channel.id), notificationApi.markServerRead(serverId, useAuthStore.getState().token))
}

export function markConversationAsRead(channelId: string) {
    useAppStore.getState().clearDmUnread(channelId)
    return markAsRead([], dmApi.markRead(channelId, useAuthStore.getState().token))
}
