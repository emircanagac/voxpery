import { notificationApi, type MuteTargets, type NotificationChoices, type NotificationState } from './api/notifications'
import type { ServerNotificationPreference } from './notificationPreferences'
import { getServerNotificationPreference } from './notificationPreferences'
import { useAppStore } from './stores/app'
import { useAuthStore } from './stores/auth'
import { useToastStore } from './stores/toast'
import { t } from './i18n'

/**
 * What the account muted and which notification level it chose per server. The server owns both;
 * a change shows at once here and on the other devices as soon as the server has it.
 */

export type MuteKind = 'server' | 'channel' | 'dm'

/** The lengths a mute can have, in minutes; null lasts until it is turned back on. */
export const MUTE_LENGTHS = [
    { minutes: 60, label: t('For 1 hour') },
    { minutes: 8 * 60, label: t('For 8 hours') },
    { minutes: 24 * 60, label: t('For 24 hours') },
    { minutes: null, label: t('Until I turn it back on') },
] as const

const targets = (kind: MuteKind, id: string): MuteTargets => ({
    server_ids: kind === 'server' ? [id] : [],
    channel_ids: kind === 'channel' ? [id] : [],
    dm_channel_ids: kind === 'dm' ? [id] : [],
})

/** The choices in the form of the store. A server that is not updated yet sends mutes only. */
export function choicesForStore(choices: NotificationChoices | NotificationState) {
    const now = Date.now()
    return {
        mutedServerIds: choices.muted_server_ids,
        mutedChannelIds: choices.muted_channel_ids,
        mutedDmChannelIds: choices.muted_dm_channel_ids ?? [],
        muteEndsAt: Object.fromEntries(
            Object.entries(choices.mute_seconds_left ?? {}).map(([id, seconds]) => [id, now + seconds * 1000]),
        ),
        serverNotificationLevels: choices.server_levels ?? {},
        voiceJoinChannelIds: choices.voice_join_channel_ids ?? [],
    }
}

export function applyNotificationChoices(choices: NotificationChoices) {
    useAppStore.getState().setNotificationChoices(choicesForStore(choices))
}

/** Shows the change now, then takes the server's answer; a failed change is taken back. */
async function change(show: () => void, request: Promise<NotificationChoices>) {
    const { mutedServerIds, mutedChannelIds, mutedDmChannelIds, muteEndsAt, serverNotificationLevels, voiceJoinChannelIds, setNotificationChoices } = useAppStore.getState()
    show()
    try {
        applyNotificationChoices(await request)
    } catch {
        setNotificationChoices({ mutedServerIds, mutedChannelIds, mutedDmChannelIds, muteEndsAt, serverNotificationLevels, voiceJoinChannelIds })
        useToastStore.getState().pushToast({ level: 'error', title: t('Could not save your choice'), message: t('Try again.') })
    }
}

const FIELDS = { server: 'mutedServerIds', channel: 'mutedChannelIds', dm: 'mutedDmChannelIds' } as const

export function mute(kind: MuteKind, id: string, minutes: number | null) {
    const store = useAppStore.getState()
    const field = FIELDS[kind]
    const muteEndsAt = { ...store.muteEndsAt }
    if (minutes === null) delete muteEndsAt[id]
    else muteEndsAt[id] = Date.now() + minutes * 60_000
    return change(
        () => store.setNotificationChoices({ [field]: [...store[field].filter((other) => other !== id), id], muteEndsAt }),
        notificationApi.setMutes(targets(kind, id), true, useAuthStore.getState().token, minutes),
    )
}

export function unmute(kind: MuteKind, id: string) {
    const store = useAppStore.getState()
    const field = FIELDS[kind]
    const muteEndsAt = { ...store.muteEndsAt }
    delete muteEndsAt[id]
    return change(
        () => store.setNotificationChoices({ [field]: store[field].filter((other) => other !== id), muteEndsAt }),
        notificationApi.setMutes(targets(kind, id), false, useAuthStore.getState().token),
    )
}

/** null: the same as the user's own setting. */
export function chooseServerNotifications(serverId: string, level: ServerNotificationPreference | null) {
    const store = useAppStore.getState()
    const serverNotificationLevels = { ...store.serverNotificationLevels }
    if (level) serverNotificationLevels[serverId] = level
    else delete serverNotificationLevels[serverId]
    return change(
        () => store.setNotificationChoices({ serverNotificationLevels }),
        notificationApi.setServerLevel(serverId, level, useAuthStore.getState().token),
    )
}

/** Whether to tell the user when someone joins the voice channel. */
export function chooseVoiceJoins(channelId: string, notify: boolean) {
    const store = useAppStore.getState()
    const others = store.voiceJoinChannelIds.filter((id) => id !== channelId)
    return change(
        () => store.setNotificationChoices({ voiceJoinChannelIds: notify ? [...others, channelId] : others }),
        notificationApi.setVoiceJoins(channelId, notify, useAuthStore.getState().token),
    )
}

/** What the messages of this server may alert about, on this device. */
export function notificationPreferenceForServer(serverId: string): ServerNotificationPreference {
    return useAppStore.getState().serverNotificationLevels[serverId] ?? getServerNotificationPreference()
}

const isMuteOver = (endsAt: number | undefined) => endsAt !== undefined && endsAt <= Date.now()

/**
 * Lifts timed mutes in this window when their time ends. `onUnmuted` runs when a server or channel
 * stopped being muted, by time or by choice: its unread messages were not counted here.
 */
export function watchMutes(onUnmuted: () => void): () => void {
    let timer = 0
    const liftEnded = () => {
        const store = useAppStore.getState()
        const stillMuted = (id: string) => !isMuteOver(store.muteEndsAt[id])
        store.setNotificationChoices({
            mutedServerIds: store.mutedServerIds.filter(stillMuted),
            mutedChannelIds: store.mutedChannelIds.filter(stillMuted),
            mutedDmChannelIds: store.mutedDmChannelIds.filter(stillMuted),
            muteEndsAt: Object.fromEntries(Object.entries(store.muteEndsAt).filter(([id]) => stillMuted(id))),
        })
    }
    const schedule = () => {
        window.clearTimeout(timer)
        const ends = Object.values(useAppStore.getState().muteEndsAt)
        if (ends.length) timer = window.setTimeout(liftEnded, Math.max(0, Math.min(...ends) - Date.now()))
    }
    schedule()
    const unsubscribe = useAppStore.subscribe((state, previous) => {
        if (state.muteEndsAt !== previous.muteEndsAt) schedule()
        const lifted = (now: string[], before: string[]) => now !== before && before.some((id) => !now.includes(id))
        // A load from the server brings its own counts, and tells of them at the same time.
        if (state.serverUnreadByChannel !== previous.serverUnreadByChannel) return
        if (lifted(state.mutedServerIds, previous.mutedServerIds) || lifted(state.mutedChannelIds, previous.mutedChannelIds)) onUnmuted()
    })
    return () => {
        window.clearTimeout(timer)
        unsubscribe()
    }
}
