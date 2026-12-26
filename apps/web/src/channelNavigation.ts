import type { Channel } from './types'

/** Channels of one server in the order the channel list shows them: categories, then text before voice by position. */
export function orderChannelsForSidebar(channels: Channel[], categories: string[]): Array<[string, Channel[]]> {
    const byCategory: Record<string, Channel[]> = {}
    for (const category of categories) {
        const trimmed = category.trim()
        if (trimmed) byCategory[trimmed] = byCategory[trimmed] ?? []
    }
    for (const channel of channels) {
        const category = channel.category || 'Channels'
        if (!byCategory[category]) byCategory[category] = []
        byCategory[category].push(channel)
    }
    const typeOrder = (type: Channel['channel_type']) => (type === 'text' ? 0 : 1)
    for (const list of Object.values(byCategory)) {
        list.sort((a, b) => typeOrder(a.channel_type) - typeOrder(b.channel_type) || a.position - b.position)
    }
    const knownOrder = new Map(categories.map((name, index) => [name, index]))
    return Object.entries(byCategory).sort(([aName, aChannels], [bName, bChannels]) => {
        const aKnown = knownOrder.get(aName)
        const bKnown = knownOrder.get(bName)
        if (aKnown !== undefined || bKnown !== undefined) {
            if (aKnown === undefined) return 1
            if (bKnown === undefined) return -1
            if (aKnown !== bKnown) return aKnown - bKnown
        }
        const aMin = aChannels[0]?.position ?? 0
        const bMin = bChannels[0]?.position ?? 0
        return aMin - bMin || aName.localeCompare(bName)
    })
}

/** The channels of a server, top to bottom as listed. */
export function sidebarChannelIds(channels: Channel[], categories: string[]): string[] {
    return orderChannelsForSidebar(channels, categories).flatMap(([, list]) => list).map((channel) => channel.id)
}

/** The text channels of a server, top to bottom as listed. */
export function sidebarTextChannelIds(channels: Channel[], categories: string[]): string[] {
    return sidebarChannelIds(channels.filter((channel) => channel.channel_type === 'text'), categories)
}

/**
 * The next id after `current` in `ids` (or before it for `step` -1) that `accept` takes, going
 * round the end. With `current` missing it starts from the edge.
 */
export function adjacentId(ids: string[], current: string | null, step: 1 | -1, accept: (id: string) => boolean = () => true): string | null {
    if (ids.length === 0) return null
    const start = current ? ids.indexOf(current) : -1
    for (let offset = 1; offset <= ids.length; offset += 1) {
        const index = start < 0
            ? (step === 1 ? offset - 1 : ids.length - offset)
            : (start + step * offset + ids.length * ids.length) % ids.length
        const id = ids[index]
        if (id !== current && accept(id)) return id
    }
    return null
}
