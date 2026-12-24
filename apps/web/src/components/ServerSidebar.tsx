import { t } from '../i18n'
import { tRich } from '../i18nRich'
import { useMemo, useRef, useState, useEffect, useCallback } from 'react'
import { PlusCircle, LogIn, LogOut, Settings, Volume2 } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useAuthStore } from '../stores/auth'
import { useRevealActiveItem } from '../hooks/useRevealActiveItem'
import { useAppStore } from '../stores/app'
import { resolveServerIconUrl, serverApi } from '../api'
import { formatBadgeCount } from '../formatUnreadBadgeCount'
import ModalSurface from './ModalSurface'
import { handleMenuKeyboardNavigation } from '../menuKeyboardNavigation'

interface ServerSidebarProps {
  onCreateServer: (trigger: HTMLElement) => void
  onJoinServer: (trigger: HTMLElement) => void
  onOpenServerSettings?: (
    serverId: string,
    initialTab?: 'overview' | 'roles' | 'audit' | 'reports' | 'automod' | 'bans' | 'safety' | 'danger',
  ) => void
  onSelectServer?: (serverId: string) => void
  displayActiveServerId?: string | null
}

type DragIntent = 'before' | 'after'

const PREFETCH_DELAY_MS = 120

export default function ServerSidebar({
    onCreateServer,
    onJoinServer,
  onOpenServerSettings,
  onSelectServer,
  displayActiveServerId,
}: ServerSidebarProps) {
    const { user, token } = useAuthStore()
    const {
        servers,
        serversLoading,
        activeServerId,
        setActiveServer,
        setServers,
        channelsByServerId,
        setChannelsForServer,
        setMembersForServer,
        serverUnreadByChannel,
        serverMentionsByChannel,
        clearServerUnread,
        mutedServerIds,
        mutedChannelIds,
        toggleMutedServer,
        voiceStates,
        voiceStateServerIds,
    } = useAppStore(
        useShallow((s) => ({
            servers: s.servers,
            serversLoading: s.serversLoading,
            activeServerId: s.activeServerId,
            setActiveServer: s.setActiveServer,
            setServers: s.setServers,
            channelsByServerId: s.channelsByServerId,
            setChannelsForServer: s.setChannelsForServer,
            setMembersForServer: s.setMembersForServer,
            serverUnreadByChannel: s.serverUnreadByChannel,
            serverMentionsByChannel: s.serverMentionsByChannel,
            clearServerUnread: s.clearServerUnread,
            mutedServerIds: s.mutedServerIds,
            mutedChannelIds: s.mutedChannelIds,
            toggleMutedServer: s.toggleMutedServer,
            voiceStates: s.voiceStates,
            voiceStateServerIds: s.voiceStateServerIds,
        })),
    )

    const serverVoiceCounts = useMemo(() => {
        const counts: Record<string, number> = {}
        for (const [userId, serverId] of Object.entries(voiceStateServerIds)) {
            if (!serverId || !voiceStates[userId]) continue
            counts[serverId] = (counts[serverId] ?? 0) + 1
        }
        return counts
    }, [voiceStateServerIds, voiceStates])
    const serverIdsWithActiveVoice = useMemo(
        () => new Set<string>(Object.keys(serverVoiceCounts)),
        [serverVoiceCounts],
    )
    const serverUnreadCounts = useMemo(() => {
        const counts: Record<string, number> = {}
        for (const server of servers) {
            if (mutedServerIds.includes(server.id)) continue
            const serverChannels = channelsByServerId[server.id] ?? []
            const total = serverChannels.reduce((sum, channel) => {
                if (mutedChannelIds.includes(channel.id)) {
                    return sum + (serverMentionsByChannel[channel.id] ?? 0)
                }
                return sum + (serverUnreadByChannel[channel.id] ?? 0)
            }, 0)
            if (total > 0) counts[server.id] = total
        }
        return counts
    }, [channelsByServerId, mutedChannelIds, mutedServerIds, serverMentionsByChannel, serverUnreadByChannel, servers])

    // Direct mentions are shown separately from ordinary unread, and also for muted servers.
    const serverMentionCounts = useMemo(() => {
        const counts: Record<string, number> = {}
        for (const server of servers) {
            const total = (channelsByServerId[server.id] ?? [])
                .reduce((sum, channel) => sum + (serverMentionsByChannel[channel.id] ?? 0), 0)
            if (total > 0) counts[server.id] = total
        }
        return counts
    }, [channelsByServerId, serverMentionsByChannel, servers])
    const effectiveActiveId = displayActiveServerId !== undefined ? displayActiveServerId : activeServerId

    const [contextMenu, setContextMenu] = useState<{ id: string; x: number; y: number } | null>(null)
    const contextMenuRef = useRef<HTMLDivElement>(null)
    const contextMenuTriggerRef = useRef<HTMLElement | null>(null)
    const [draggedServerId, setDraggedServerId] = useState<string | null>(null)
    const [dragOverState, setDragOverState] = useState<{ targetId: string; intent: DragIntent } | null>(null)
    const [orderedServerIds, setOrderedServerIds] = useState<string[]>([])
    const [leaveServerConfirmId, setLeaveServerConfirmId] = useState<string | null>(null)
    const [ownerLeaveGuardServerId, setOwnerLeaveGuardServerId] = useState<string | null>(null)

    const sidebarRef = useRef<HTMLDivElement>(null)
    const serverListRef = useRef<HTMLDivElement>(null)
    useRevealActiveItem(serverListRef, effectiveActiveId)
    const prefetchRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const dragPreviewCanvasRef = useRef<HTMLCanvasElement | null>(null)
    const dragPointerYRef = useRef<number | null>(null)

    const orderStorageKey = `voxpery-server-order:${user?.id ?? 'guest'}`

    const saveOrder = (next: string[]) => {
        setOrderedServerIds(next)
        localStorage.setItem(orderStorageKey, JSON.stringify(next))
    }

    const getCurrentOrder = () => (orderedServerIds.length > 0 ? [...orderedServerIds] : servers.map((s) => s.id))

    const clearDragUiState = () => {
        dragPointerYRef.current = null
        setDraggedServerId(null)
        setDragOverState(null)
    }

    const moveServerByOrder = (draggedId: string, targetId: string, intent: DragIntent) => {
        const current = getCurrentOrder().filter((id) => id !== draggedId)
        const targetIdx = current.indexOf(targetId)
        if (targetIdx < 0) return
        const insertIdx = intent === 'before' ? targetIdx : targetIdx + 1
        current.splice(insertIdx, 0, draggedId)
        saveOrder(current)
    }

    const getSidebarDropTarget = useCallback((sidebarEl: HTMLElement, clientY: number): { targetId: string; intent: DragIntent } | null => {
        const buttons = Array.from(
            sidebarEl.querySelectorAll<HTMLButtonElement>('.server-icon.is-draggable[data-drop-id]'),
        ).filter(button => button.dataset.dropId !== draggedServerId)
        if (buttons.length === 0) return null

        for (const button of buttons) {
            const dropId = button.dataset.dropId
            if (!dropId) continue
            const rect = button.getBoundingClientRect()
            const centerY = rect.top + rect.height / 2
            if (clientY <= centerY) {
                return { targetId: dropId, intent: 'before' }
            }
        }

        const last = buttons[buttons.length - 1]
        const lastId = last.dataset.dropId
        if (!lastId) return null
        return { targetId: lastId, intent: 'after' }
    }, [draggedServerId])

    const updateDragTarget = useCallback((sidebarEl: HTMLElement, clientY: number) => {
        const next = getSidebarDropTarget(sidebarEl, clientY)
        setDragOverState(previous => previous?.targetId === next?.targetId && previous?.intent === next?.intent ? previous : next)
    }, [getSidebarDropTarget])

    const getDropLineClass = (targetId: string) => {
        if (dragOverState?.targetId !== targetId) return ''
        return dragOverState.intent === 'before' ? 'drag-over-before' : 'drag-over-after'
    }

    const suppressDragPreview = (e: React.DragEvent<HTMLElement>) => {
        if (!dragPreviewCanvasRef.current) {
            const canvas = document.createElement('canvas')
            canvas.width = 16
            canvas.height = 16
            const ctx = canvas.getContext('2d')
            if (ctx) ctx.clearRect(0, 0, 16, 16)
            dragPreviewCanvasRef.current = canvas
        }
        e.dataTransfer.setDragImage(dragPreviewCanvasRef.current, 0, 0)
    }

    const getInitial = (name: string) => name.charAt(0).toUpperCase()

    useEffect(() => {
        const fromStorage = localStorage.getItem(orderStorageKey)
        let storedOrder: string[] = []
        try {
            storedOrder = fromStorage ? (JSON.parse(fromStorage) as string[]) : []
        } catch {
            storedOrder = []
        }
        const existingIds = servers.map((s) => s.id)
        if (existingIds.length === 0) {
            if (storedOrder.length > 0) queueMicrotask(() => setOrderedServerIds(storedOrder))
            return
        }
        const merged = [
            ...storedOrder.filter((id) => existingIds.includes(id)),
            ...existingIds.filter((id) => !storedOrder.includes(id)),
        ]
        queueMicrotask(() => setOrderedServerIds(merged))
        localStorage.setItem(orderStorageKey, JSON.stringify(merged))
    }, [orderStorageKey, servers])

    // Keyboard users land on the first action; the trigger gets focus back when the menu closes with Escape.
    useEffect(() => {
        if (contextMenu) contextMenuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
    }, [contextMenu])

    useEffect(() => {
        if (!contextMenu) return
        const close = () => setContextMenu(null)
        window.addEventListener('click', close)
        window.addEventListener('scroll', close, true)
        return () => {
            window.removeEventListener('click', close)
            window.removeEventListener('scroll', close, true)
        }
    }, [contextMenu])

    useEffect(() => {
        if (!draggedServerId) return
        let frame = 0
        const scrollAtEdge = () => {
            const sidebarEl = sidebarRef.current
            const list = sidebarEl?.querySelector<HTMLElement>('.server-sidebar-scroll')
            const y = dragPointerYRef.current
            if (sidebarEl && list && y !== null) {
                const rect = list.getBoundingClientRect()
                const delta = y < rect.top + 32 ? -8 : y > rect.bottom - 32 ? 8 : 0
                if (delta) {
                    const previous = list.scrollTop
                    list.scrollTop += delta
                    if (list.scrollTop !== previous) updateDragTarget(sidebarEl, y)
                }
            }
            frame = requestAnimationFrame(scrollAtEdge)
        }
        frame = requestAnimationFrame(scrollAtEdge)
        return () => cancelAnimationFrame(frame)
    }, [draggedServerId, updateDragTarget])

    useEffect(() => {
        if (!leaveServerConfirmId && !ownerLeaveGuardServerId) return
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key !== 'Escape') return
            e.preventDefault()
            setLeaveServerConfirmId(null)
            setOwnerLeaveGuardServerId(null)
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
    }, [leaveServerConfirmId, ownerLeaveGuardServerId])

    const orderedServers = (orderedServerIds.length > 0 ? orderedServerIds : servers.map((s) => s.id))
        .map((id) => servers.find((s) => s.id === id))
        .filter((s): s is NonNullable<typeof s> => !!s)

    const handleServerMouseEnter = (serverId: string) => {
        prefetchRef.current = window.setTimeout(() => {
            prefetchRef.current = null
            if (!user || channelsByServerId[serverId]?.length) return
            serverApi.channels(serverId, token).then((chs) => setChannelsForServer(serverId, chs)).catch(() => {})
            serverApi.get(serverId, token).then((d) => setMembersForServer(serverId, d.members)).catch(() => {})
        }, PREFETCH_DELAY_MS)
    }

    const handleServerMouseLeave = () => {
        if (prefetchRef.current) {
            window.clearTimeout(prefetchRef.current)
            prefetchRef.current = null
        }
    }

    const handleLeaveServer = async (serverId: string) => {
        setContextMenu(null)
        try {
            await serverApi.leave(serverId, token)
            const list = await serverApi.list(token)
            setServers(list)
            if (activeServerId === serverId) {
                const next = list.find((s) => s.id !== serverId)
                setActiveServer(next?.id ?? null)
            }
        } catch (e) {
            console.error('Leave server failed:', e)
        }
    }

    const handleToggleMuteServer = (serverId: string) => {
        const willMute = !mutedServerIds.includes(serverId)
        toggleMutedServer(serverId)
        if (willMute) {
            const serverChannels = channelsByServerId[serverId] ?? []
            serverChannels.forEach((channel) => clearServerUnread(channel.id))
        }
        setContextMenu(null)
    }

    const leaveServerConfirmTarget = leaveServerConfirmId
        ? servers.find((s) => s.id === leaveServerConfirmId) ?? null
        : null
    const ownerLeaveGuardTarget = ownerLeaveGuardServerId
        ? servers.find((s) => s.id === ownerLeaveGuardServerId) ?? null
        : null

    const isDraggingSidebar = !!draggedServerId

    const renderServerButton = (server: (typeof servers)[0]) => {
        const isVoiceActive = serverIdsWithActiveVoice.has(server.id)
        const voiceCount = serverVoiceCounts[server.id] ?? 0
        const unreadCount = serverUnreadCounts[server.id] ?? 0
        const mentionCount = serverMentionCounts[server.id] ?? 0
        const dropLineClass = getDropLineClass(server.id)
        const isMuted = mutedServerIds.includes(server.id)
        return (
            <div
                key={server.id}
                data-item-id={server.id}
                className={`server-icon-wrapper ${dropLineClass} ${draggedServerId === server.id ? 'is-drag-source' : ''} ${unreadCount > 0 ? 'has-unread' : ''}`}
            >
                <button
                    type="button"
                    className={`server-icon ${effectiveActiveId === server.id ? 'active' : ''} ${isMuted ? 'is-muted' : ''} is-draggable ${isVoiceActive ? 'has-active-voice' : ''}`}
                    onClick={() => (onSelectServer ? onSelectServer(server.id) : setActiveServer(server.id))}
                    onMouseEnter={() => handleServerMouseEnter(server.id)}
                    onMouseLeave={handleServerMouseLeave}
                    onContextMenu={(e) => {
                        e.preventDefault()
                        e.stopPropagation()
                        contextMenuTriggerRef.current = e.currentTarget
                        setContextMenu({ id: server.id, x: e.clientX, y: e.clientY })
                    }}
                    onKeyDown={(e) => {
                        if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return
                        e.preventDefault()
                        const rect = e.currentTarget.getBoundingClientRect()
                        contextMenuTriggerRef.current = e.currentTarget
                        setContextMenu({ id: server.id, x: rect.right, y: rect.top })
                    }}
                    draggable
                    data-server-id={server.id}
                    data-drop-id={server.id}
                    onDragStart={(e) => {
                        handleServerMouseLeave()
                        setContextMenu(null)
                        setDragOverState(null)
                        setDraggedServerId(server.id)
                        e.dataTransfer.effectAllowed = 'move'
                        e.dataTransfer.setData('text/plain', server.id)
                        suppressDragPreview(e)
                    }}
                    onDragEnd={clearDragUiState}
                    title={server.name}
                    aria-label={server.name}
                >
                    {server.icon_url ? <img src={resolveServerIconUrl(server.icon_url) ?? ''} alt={server.name} /> : getInitial(server.name)}
                    {isVoiceActive && (
                        <span
                            className="server-voice-indicator"
                            aria-label={(voiceCount === 1 ? t('{{count}} user in voice', { count: voiceCount }) : t('{{count}} users in voice', { count: voiceCount }))}
                            title={voiceCount === 1 ? t('1 user in voice') : t('{{voiceCount}} users in voice', { voiceCount })}
                        >
                            <Volume2 size={8} strokeWidth={2.4} aria-hidden />
                            <span className="server-voice-indicator-count">{formatBadgeCount(voiceCount)}</span>
                        </span>
                    )}
                    {isMuted && <span className="server-muted-indicator" aria-hidden="true" />}
                </button>
                {unreadCount > 0 && (
                    <span
                        className="server-unread-dot"
                        role="img"
                        aria-label={(unreadCount === 1 ? t('{{count}} unread message', { count: unreadCount }) : t('{{count}} unread messages', { count: unreadCount }))}
                        title={unreadCount === 1 ? t('1 unread message') : t('{{unreadCount}} unread messages', { unreadCount })}
                    />
                )}
                {mentionCount > 0 && (
                    <span
                        className="server-unread-badge server-mention-badge"
                        role="img"
                        aria-label={(mentionCount === 1 ? t('{{count}} mention', { count: mentionCount }) : t('{{count}} mentions', { count: mentionCount }))}
                        title={mentionCount === 1 ? t('1 mention') : t('{{mentionCount}} mentions', { mentionCount })}
                    >
                        {formatBadgeCount(mentionCount)}
                    </span>
                )}
            </div>
        )
    }

    return (
        <div
            ref={sidebarRef}
            className={`server-sidebar ${isDraggingSidebar ? 'is-dragging' : ''}`}
            onDragOver={(e) => {
                if (!draggedServerId) return
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                dragPointerYRef.current = e.clientY
                updateDragTarget(e.currentTarget, e.clientY)
            }}
            onDragLeave={(e) => {
                if (!draggedServerId) return
                const related = e.relatedTarget as Node | null
                if (!related || !e.currentTarget.contains(related)) {
                    dragPointerYRef.current = null
                    setDragOverState(null)
                }
            }}
            onDrop={(e) => {
                if (!draggedServerId) return
                e.preventDefault()
                const target = getSidebarDropTarget(e.currentTarget, e.clientY)
                if (target) moveServerByOrder(draggedServerId, target.targetId, target.intent)
                clearDragUiState()
            }}
        >
            <div className="server-sidebar-scroll" ref={serverListRef}>
                {serversLoading && orderedServers.length === 0 && (
                    <>
                        {Array.from({ length: 3 }).map((_, index) => (
                            <div key={`server-skeleton-${index}`} className="server-icon-wrapper">
                                <div className="server-icon server-icon-skeleton" aria-hidden="true" />
                            </div>
                        ))}
                    </>
                )}
                {orderedServers.map((server) => renderServerButton(server))}

            </div>

            <div className="server-sidebar-actions">
                <div className="server-separator" />

                <button
                    type="button"
                    className="server-icon server-add"
                    onClick={(e) => {
                        e.preventDefault()
                        e.stopPropagation()
                        onCreateServer(e.currentTarget)
                    }}
                    title={t('Create Server')}
                    aria-label={t('Create Server')}
                >
                    <PlusCircle size={20} />
                </button>
                <div className="server-action-label">{t('Create')}</div>

                <button
                    type="button"
                    className="server-icon server-add"
                    onClick={(e) => {
                        e.preventDefault()
                        e.stopPropagation()
                        onJoinServer(e.currentTarget)
                    }}
                    title={t('Join Server')}
                    aria-label={t('Join Server')}
                >
                    <LogIn size={18} />
                </button>
                <div className="server-action-label">{t('Join')}</div>
            </div>

            {contextMenu && (() => {
                const server = servers.find((s) => s.id === contextMenu.id)
                const isOwner = !!(server && user && server.owner_id === user.id)
                if (!server) return null
                return (
                    <div
                        ref={contextMenuRef}
                        className="server-context-menu"
                        role="menu"
                        aria-label={t('Actions for {{name}}', { name: server.name })}
                        style={{ left: contextMenu.x, top: contextMenu.y }}
                        onClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                                e.preventDefault()
                                setContextMenu(null)
                                contextMenuTriggerRef.current?.focus()
                                return
                            }
                            handleMenuKeyboardNavigation(e)
                        }}
                    >
                        {isOwner && onOpenServerSettings ? (
                            <button
                                type="button"
                                className="server-context-menu-item"
                                role="menuitem"
                                onClick={() => {
                                    setContextMenu(null)
                                    setActiveServer(contextMenu.id)
                                    onOpenServerSettings?.(contextMenu.id)
                                }}
                            >
                                <Settings size={14} />
                                {t('Server Settings')}
                            </button>
                        ) : null}
                        <button
                            type="button"
                            className="server-context-menu-item"
                            role="menuitem"
                            onClick={() => handleToggleMuteServer(contextMenu.id)}
                        >
                            <Volume2 size={14} />
                            {mutedServerIds.includes(contextMenu.id) ? t('Unmute Server') : t('Mute Server')}
                        </button>
                        {server.invite_code !== 'voxpery' && (
                            <button
                                type="button"
                                className="server-context-menu-item danger"
                                role="menuitem"
                                onClick={() => {
                                    setContextMenu(null)
                                    if (isOwner) {
                                        setOwnerLeaveGuardServerId(contextMenu.id)
                                        return
                                    }
                                    setLeaveServerConfirmId(contextMenu.id)
                                }}
                            >
                                <LogOut size={14} />
                                {t('Leave Server')}
                            </button>
                        )}
                    </div>
                )
            })()}

            {leaveServerConfirmTarget && (
                <div className="modal-overlay" onClick={() => setLeaveServerConfirmId(null)}>
                    <ModalSurface name={t('Leave server')} className="modal confirm-modal" onClick={(e) => e.stopPropagation()} onEscape={() => setLeaveServerConfirmId(null)}>
                        <h2>{t('Leave server')}</h2>
                        <p style={{ marginBottom: 16, color: 'var(--text-secondary)' }}>
                            {tRich('Are you sure you want to leave {{name}}?', { name: <strong>{leaveServerConfirmTarget.name}</strong> })}
                        </p>
                        <div className="modal-actions">
                            <button
                                type="button"
                                className="btn btn-secondary"
                                onClick={() => setLeaveServerConfirmId(null)}
                            >
                                {t('Cancel')}
                            </button>
                            <button
                                type="button"
                                className="btn btn-danger"
                                onClick={async () => {
                                    await handleLeaveServer(leaveServerConfirmTarget.id)
                                    setLeaveServerConfirmId(null)
                                }}
                            >
                                {t('Leave Server')}
                            </button>
                        </div>
                    </ModalSurface>
                </div>
            )}
            {ownerLeaveGuardTarget && (
                <div className="modal-overlay" onClick={() => setOwnerLeaveGuardServerId(null)}>
                    <ModalSurface name={t('Server owner action required')} className="modal confirm-modal" onClick={(e) => e.stopPropagation()} onEscape={() => setOwnerLeaveGuardServerId(null)}>
                        <h2>{t('Server owner action required')}</h2>
                        <p style={{ marginBottom: 10, color: 'var(--text-secondary)' }}>
                            {tRich('You are the owner of {{name}}. You cannot leave while you are the owner.', { name: <strong>{ownerLeaveGuardTarget.name}</strong> })}
                        </p>
                        <p style={{ marginBottom: 16, color: 'var(--text-muted)', fontSize: 13 }}>
                            {t('Instead of leaving, open Server Settings and delete the server from Danger Zone.')}
                        </p>
                        <div className="modal-actions">
                            <button
                                type="button"
                                className="btn btn-secondary"
                                onClick={() => setOwnerLeaveGuardServerId(null)}
                            >
                                {t('Cancel')}
                            </button>
                            <button
                                type="button"
                                className="btn btn-primary"
                                disabled={!onOpenServerSettings}
                                onClick={() => {
                                    const id = ownerLeaveGuardTarget.id
                                    setOwnerLeaveGuardServerId(null)
                                    setActiveServer(id)
                                    onOpenServerSettings?.(id, 'danger')
                                }}
                            >
                                {onOpenServerSettings ? t('Open Server Settings') : t('Settings unavailable')}
                            </button>
                        </div>
                    </ModalSurface>
                </div>
            )}
        </div>
    )
}
