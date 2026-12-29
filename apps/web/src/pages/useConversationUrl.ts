import { t } from '../i18n'
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { conversationPath, parseConversationPath, type ConversationTarget } from '../conversationPaths'
import { ROUTES } from '../routes'
import { useAppStore } from '../stores/app'
import { useToastStore } from '../stores/toast'
import { setStoredChannelId } from './appLayoutModel'

type Options = {
    /** The server view is the one on screen. */
    active: boolean
    activeServerId: string | null
    activeChannelId: string | null
    setActiveServer: (id: string | null) => void
    setActiveChannel: (id: string | null) => void
    /** Opens a message of the channel once it is the open one (scrolls to it and highlights it). */
    openMessage: (target: { channelId: string; messageId: string }) => void
}

/**
 * Keeps the address bar and the open server channel in step: `/servers/<server>/<channel>` and
 * `/servers/<server>/<channel>/<message>`. A new channel adds a history entry, so Back returns to
 * the previous one; an address of a server the user is not in, or of a channel they cannot see,
 * says so and goes back to the open channel (the server checks access either way).
 */
export function useConversationUrl({ active, activeServerId, activeChannelId, setActiveServer, setActiveChannel, openMessage }: Options) {
    const location = useLocation()
    const navigate = useNavigate()
    const pushToast = useToastStore((state) => state.pushToast)
    const servers = useAppStore((state) => state.servers)
    const channelsByServerId = useAppStore((state) => state.channelsByServerId)
    // The address being opened, until the state reaches it or it turns out unavailable.
    const pendingRef = useRef<ConversationTarget | null>(null)
    const lastPathRef = useRef<string | null>(null)
    // Back / Forward. The router applies address changes as transitions, so a Back pressed while
    // the address of a just-opened channel is still pending merges with it: the location React
    // commits is then the one it already had, and `location.pathname` never changes. Counting
    // history steps lets the effects below compare that location with the channel on screen.
    const [historyStep, setHistoryStep] = useState(0)
    useEffect(() => {
        if (!active) return
        const onPopState = () => setHistoryStep((step) => step + 1)
        window.addEventListener('popstate', onPopState)
        return () => window.removeEventListener('popstate', onPopState)
    }, [active])

    const refuse = (fallback: string) => {
        pendingRef.current = null
        pushToast({
            level: 'error',
            title: t('Channel not available'),
            message: t('You are not a member of that server, or you cannot see that channel. Your last channel is open instead.'),
        })
        lastPathRef.current = fallback
        navigate(fallback, { replace: true })
    }

    // Address -> state, for a typed or shared address, a reload, and Back / Forward.
    useEffect(() => {
        if (!active || location.pathname === lastPathRef.current) return
        lastPathRef.current = location.pathname
        const target = parseConversationPath(location.pathname)
        if (!target) return
        if (target.serverId === activeServerId && target.channelId === activeChannelId) {
            if (target.messageId) openMessage({ channelId: target.channelId, messageId: target.messageId })
            return
        }
        pendingRef.current = target
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [active, location.pathname, historyStep])

    // A pending address once its server's channels are known: open the channel or refuse it.
    useEffect(() => {
        const target = pendingRef.current
        if (!active || !target || servers.length === 0) return
        if (!servers.some((server) => server.id === target.serverId)) {
            refuse(activeServerId && activeChannelId ? conversationPath({ serverId: activeServerId, channelId: activeChannelId }) : ROUTES.servers)
            return
        }
        if (target.serverId !== activeServerId) {
            setStoredChannelId(target.serverId, target.channelId)
            setActiveServer(target.serverId)
            return
        }
        const channels = channelsByServerId[target.serverId]
        if (!channels) return
        const channel = channels.find((entry) => entry.id === target.channelId)
        if (!channel) {
            refuse(activeChannelId ? conversationPath({ serverId: target.serverId, channelId: activeChannelId }) : ROUTES.servers)
            return
        }
        if (activeChannelId !== target.channelId) {
            setActiveChannel(target.channelId)
            return
        }
        pendingRef.current = null
        if (target.messageId) openMessage({ channelId: target.channelId, messageId: target.messageId })
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [active, activeChannelId, activeServerId, channelsByServerId, servers, location.pathname, historyStep])

    // State -> address: a channel opened in the app gets its address and a history entry.
    useEffect(() => {
        if (!active || pendingRef.current || !activeServerId || !activeChannelId) return
        const current = parseConversationPath(location.pathname)
        if (current?.serverId === activeServerId && current.channelId === activeChannelId) return
        const next = conversationPath({ serverId: activeServerId, channelId: activeChannelId })
        lastPathRef.current = next
        // A bare /servers (opening the view) is replaced, not kept as a step of its own. The
        // window's address is asked too: right after such a step `location` still shows the old one.
        navigate(next, { replace: !current && !parseConversationPath(window.location.pathname) })
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [active, activeChannelId, activeServerId, location.pathname])
}
