import type { DmChannel, Friend } from '../api'
import { compareFriendsForList, normalizePresence } from '../friendsList'
import { t } from '../i18n'
import type { Channel, Server } from '../types'
import type { QuickSwitcherItem } from './QuickSwitcher'

function presenceText(status?: string | null): string {
    const presence = normalizePresence(status)
    if (presence === 'online') return t('Online')
    return presence === 'dnd' ? t('Do Not Disturb') : t('Offline')
}

/** Every open conversation, then the friends who do not have one; nobody is listed twice. */
export function peopleSwitcherItems(dmChannels: DmChannel[], friends: Friend[]): QuickSwitcherItem[] {
    const peerIds = new Set(dmChannels.filter((channel) => !channel.is_group).map((channel) => channel.peer_id))
    return [
        ...dmChannels.map((channel): QuickSwitcherItem => ({
            id: `dm:${channel.id}`,
            kind: 'dm',
            label: channel.peer_username,
            subtitle: channel.is_group
                ? t('{{count}} members', { count: channel.members?.length ?? 0 })
                : presenceText(channel.peer_status),
            searchText: `${channel.peer_username} direct message dm`,
            person: channel.is_group ? undefined : { avatarUrl: channel.peer_avatar_url, status: channel.peer_status },
        })),
        ...friends.filter((friend) => !peerIds.has(friend.id)).sort(compareFriendsForList).map((friend): QuickSwitcherItem => ({
            id: `friend:${friend.id}`,
            kind: 'friend',
            label: friend.username,
            subtitle: t('{{status}} · no open chat', { status: presenceText(friend.status) }),
            searchText: friend.username,
            person: { avatarUrl: friend.avatar_url, status: friend.status },
        })),
    ]
}

export function serverSwitcherItem(server: Pick<Server, 'id' | 'name' | 'icon_url' | 'invite_code'>): QuickSwitcherItem {
    return {
        id: `server:${server.id}`,
        kind: 'server',
        label: server.name,
        subtitle: t('Jump to server'),
        searchText: `${server.name} ${server.invite_code ?? ''}`,
        server,
    }
}

/**
 * A channel in the quick switcher. The row's icon already marks text (#) and voice channels, so
 * the label is the bare name; searching for "voice" still finds voice channels.
 */
export function channelSwitcherItem(
    channel: Pick<Channel, 'id' | 'name' | 'channel_type'>,
    serverName: string,
): QuickSwitcherItem {
    const voice = channel.channel_type === 'voice'
    return {
        id: `channel:${channel.id}`,
        kind: 'channel',
        channelType: channel.channel_type,
        label: channel.name,
        subtitle: serverName,
        searchText: `${channel.name} ${serverName}${voice ? ' voice' : ''}`,
    }
}
