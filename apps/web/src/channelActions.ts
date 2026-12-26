import type { Channel } from './api'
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
export async function markChannelAsRead(channelId: string) {
    const store = useAppStore.getState()
    releaseChannelUnread(channelId)
    store.clearServerUnread(channelId)
    store.clearServerMention(channelId)
    try {
        await notificationApi.markChannelRead(channelId, undefined, useAuthStore.getState().token)
    } catch {
        useToastStore.getState().pushToast({ level: 'error', title: t('Could not mark as read'), message: t('Try again.') })
    }
}
