import type { Channel } from '../types'
import type { QuickSwitcherItem } from './QuickSwitcher'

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
