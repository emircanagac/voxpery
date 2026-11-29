import { Hash, Volume2, ChevronDown, Plus, MicOff, VolumeX, HeadphoneOff, Radio, Video, Shield, Lock, PhoneOff, MessageCircle, UserRound, MoveRight } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react'
import { createPortal } from 'react-dom'
import useViewportMenu from '../useViewportMenu'
import { handleMenuKeyboardNavigation } from '../menuKeyboardNavigation'
import { useShallow } from 'zustand/react/shallow'
import { useAuthStore } from '../stores/auth'
import { useAppStore } from '../stores/app'
import { useSocketStore } from '../stores/socket'
import { friendApi, resolveAvatarUrl, serverApi, type Channel } from '../api'
import { useToastStore } from '../stores/toast'
import { preloadRnnoiseWorklet } from '../webrtc/rnnoise'
import { prewarmVoiceConnection } from '../webrtc/voiceConnectionPrewarm'
import { formatBadgeCount } from '../formatUnreadBadgeCount'
import VoiceChannelDuration from './VoiceChannelDuration'
import ServerHeaderMenu from './ServerHeaderMenu'
import {
    getRemotePlaybackVolume,
    MAX_REMOTE_VOICE_PLAYBACK_VOLUME,
    normalizeRemoteVoicePlaybackVolume,
    readRemotePlaybackVolumes,
    remotePlaybackVolumeKey,
    REMOTE_PLAYBACK_VOLUME_CHANGED_EVENT,
    writeRemotePlaybackVolumes,
} from '../webrtc/remotePlaybackVolume'
import MemberProfileDialog, { type MemberProfileMember } from './MemberProfileDialog'
import { joinVoiceChannelFromNavigation } from './voiceChannelNavigation'

const PERM_CONNECT_VOICE = 1 << 10

interface ChannelSidebarProps {
    onOpenServerSettings?: () => void
    inviteLink?: string
    onOpenCreateChannel?: (category?: string) => void
    onOpenCreateCategory?: () => void
    onOpenCategoryPermissions?: (category: string) => void
    onRenameCategory?: (category: string) => void
    onDeleteCategory?: (category: string) => void
    onReorderCategories?: (draggedCategory: string, targetCategory: string, position: 'before' | 'after') => void
    onMoveChannelToCategory?: (channelId: string, targetCategory: string, placement?: 'start' | 'end') => void
    channelCategories?: string[]
    canManageChannels?: boolean
    canMuteMembers?: boolean
    canDeafenMembers?: boolean
    canMoveMembers?: boolean
    canDisconnectMembers?: boolean
    unreadByChannel?: Record<string, number>
    mentionByChannel?: Record<string, number>
    voiceControls?: Record<string, { muted: boolean; deafened: boolean; serverMuted?: boolean; serverDeafened?: boolean; screenSharing: boolean; cameraOn?: boolean }>
    onRenameChannel?: (channel: Channel) => void
    /** Owner-only: opens the channel permission overrides. */
    onOpenChannelPermissions?: (channel: Channel) => void
    onDeleteChannel?: (channel: Channel) => void
    onReorderChannels?: (draggedChannelId: string, targetChannelId: string, position: 'before' | 'after') => void
    onOpenDirectMessage?: (userId: string) => void
    loading?: boolean
}

export default function ChannelSidebar({
    onOpenServerSettings,
    inviteLink,
    onOpenCreateChannel,
    onOpenCreateCategory,
    onOpenCategoryPermissions,
    onRenameCategory,
    onDeleteCategory,
    onReorderCategories,
    onMoveChannelToCategory,
    channelCategories = [],
    canManageChannels,
    canMuteMembers = false,
    canDeafenMembers = false,
    canMoveMembers = false,
    canDisconnectMembers = false,
    unreadByChannel = {},
    mentionByChannel = {},
    voiceControls = {},
    onRenameChannel,
    onOpenChannelPermissions,
    onDeleteChannel,
    onReorderChannels,
    onOpenDirectMessage,
    loading = false,
}: ChannelSidebarProps) {
    const channelTypeOrder = (type: Channel['channel_type']) => (type === 'text' ? 0 : 1)
    const { user, token } = useAuthStore()
    const { servers, activeServerId, activeChannelId, channels, members, membersByServerId, friends, voiceStates, voiceStateServerIds, voiceChannelActiveSince, voiceSpeakingUserIds, voiceLocalSpeaking, mutedChannelIds, setActiveChannel, toggleMutedChannel, closeMobileSidebar, setFriends } = useAppStore(
        useShallow((s) => ({
            servers: s.servers,
            activeServerId: s.activeServerId,
            activeChannelId: s.activeChannelId,
            channels: s.channels,
            members: s.members,
            membersByServerId: s.membersByServerId,
            friends: s.friends,
            voiceStates: s.voiceStates,
            voiceStateServerIds: s.voiceStateServerIds,
            voiceChannelActiveSince: s.voiceChannelActiveSince,
            voiceSpeakingUserIds: s.voiceSpeakingUserIds,
            voiceLocalSpeaking: s.voiceLocalSpeaking,
            mutedChannelIds: s.mutedChannelIds,
            setActiveChannel: s.setActiveChannel,
            toggleMutedChannel: s.toggleMutedChannel,
            closeMobileSidebar: s.closeMobileSidebar,
            setFriends: s.setFriends,
        }))
    )
    const pushToast = useToastStore((s) => s.pushToast)
    const [draggedChannelId, setDraggedChannelId] = useState<string | null>(null)
    const [dragOverChannel, setDragOverChannel] = useState<{ id: string; position: 'before' | 'after' } | null>(null)
    const [draggedCategory, setDraggedCategory] = useState<string | null>(null)
    const [contextMenu, setContextMenu] = useState<{ channelId: string; x: number; y: number } | null>(null)
    const [categoryMenu, setCategoryMenu] = useState<{ category: string; x: number; y: number } | null>(null)
    const [createMenu, setCreateMenu] = useState<{ x: number; y: number } | null>(null)
    const [participantMenu, setParticipantMenu] = useState<{ userId: string; username: string; channelId: string; x: number; y: number; trigger: HTMLElement; horizontalBoundary: HTMLElement | null; horizontalStart: HTMLElement } | null>(null)
    const [profileCard, setProfileCard] = useState<{ member: MemberProfileMember; isServerOwner: boolean } | null>(null)
    const [collapsedCategories, setCollapsedCategories] = useState<Record<string, boolean>>({})
    const [dragOverCategory, setDragOverCategory] = useState<{ name: string; position: 'before' | 'after' } | null>(null)
    const [dragOverCategoryForChannel, setDragOverCategoryForChannel] = useState<string | null>(null)
    const [peerVolumeByUserId, setPeerVolumeByUserId] = useState<Record<string, number>>(
        () => readRemotePlaybackVolumes(),
    )
    const menuRef = useRef<HTMLDivElement>(null)
    const menuTriggerRef = useRef<HTMLElement | null>(null)
    const menuKeyboardRef = useRef(false)
    const { ref: participantMenuRef, style: participantMenuStyle } = useViewportMenu(participantMenu)
    const participantMenuTriggerRef = useRef<HTMLDivElement | null>(null)
    const participantMenuKeyboardRef = useRef(false)
    const sidebarRef = useRef<HTMLElement>(null)
    const sendWs = useSocketStore((s) => s.send)
    const dragPreviewCanvasRef = useRef<HTMLCanvasElement | null>(null)
    const suppressDragPreview = (e: DragEvent<HTMLElement>) => {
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

    const clampMenuPosition = (x: number, y: number, width: number, height: number) => {
        const pad = 8
        const maxX = Math.max(pad, window.innerWidth - width - pad)
        const maxY = Math.max(pad, window.innerHeight - height - pad)
        return {
            x: Math.min(Math.max(x, pad), maxX),
            y: Math.min(Math.max(y, pad), maxY),
        }
    }

    const clampSidebarMenuPosition = (x: number, y: number, width: number, height: number) => {
        const sidebarRect = sidebarRef.current?.getBoundingClientRect()
        if (!sidebarRect) return clampMenuPosition(x, y, width, height)

        const pad = 6
        const minX = Math.max(pad, sidebarRect.left + pad)
        const maxX = Math.min(window.innerWidth - width - pad, sidebarRect.right - width - pad)
        const minY = Math.max(pad, sidebarRect.top + pad)
        const maxY = Math.min(window.innerHeight - height - pad, sidebarRect.bottom - height - pad)

        return {
            x: Math.min(Math.max(x, minX), Math.max(minX, maxX)),
            y: Math.min(Math.max(y, minY), Math.max(minY, maxY)),
        }
    }

    const activeServer = servers.find((s) => s.id === activeServerId)
    const visibleChannels = activeServerId ? channels.filter((channel) => channel.server_id === activeServerId) : []
    const draggedChannel = draggedChannelId ? visibleChannels.find((c) => c.id === draggedChannelId) : null
    const memberPool = activeServerId ? (membersByServerId[activeServerId] ?? members) : members

    // Group channels by category
    const channelsByCategory: Record<string, Channel[]> = {}
    for (const category of channelCategories) {
        const trimmed = category.trim()
        if (!trimmed) continue
        channelsByCategory[trimmed] = channelsByCategory[trimmed] ?? []
    }
    visibleChannels.forEach((ch) => {
        const cat = ch.category || 'Channels'
        if (!channelsByCategory[cat]) channelsByCategory[cat] = []
        channelsByCategory[cat].push(ch)
    })
    Object.values(channelsByCategory).forEach((chs) =>
        chs.sort((a, b) => {
            const typeDiff = channelTypeOrder(a.channel_type) - channelTypeOrder(b.channel_type)
            if (typeDiff !== 0) return typeDiff
            return a.position - b.position
        }),
    )
    const knownOrder = new Map(channelCategories.map((name, idx) => [name, idx]))
    const orderedCategories = Object.entries(channelsByCategory).sort(([aName, aChannels], [bName, bChannels]) => {
        const aKnown = knownOrder.get(aName)
        const bKnown = knownOrder.get(bName)
        if (aKnown !== undefined || bKnown !== undefined) {
            if (aKnown === undefined) return 1
            if (bKnown === undefined) return -1
            if (aKnown !== bKnown) return aKnown - bKnown
        }
        const aMinPos = aChannels[0]?.position ?? 0
        const bMinPos = bChannels[0]?.position ?? 0
        if (aMinPos !== bMinPos) return aMinPos - bMinPos
        return aName.localeCompare(bName)
    })

    const getInitial = (name: string) => name.charAt(0).toUpperCase()
    const closeAllContextMenus = () => {
        setContextMenu(null)
        setCategoryMenu(null)
        setCreateMenu(null)
        setParticipantMenu(null)
    }

    const openParticipantMenu = (userId: string, username: string, channelId: string, y: number, trigger: HTMLDivElement, fromKeyboard: boolean) => {
        participantMenuTriggerRef.current = trigger
        participantMenuKeyboardRef.current = fromKeyboard
        closeAllContextMenus()
        const horizontalStart = trigger.querySelector<HTMLElement>('.voice-participant-avatar') ?? trigger
        setParticipantMenu({ userId, username, channelId, x: horizontalStart.getBoundingClientRect().left, y, trigger, horizontalBoundary: sidebarRef.current, horizontalStart })
    }

    useEffect(() => {
        if (participantMenu && participantMenuKeyboardRef.current) {
            participantMenuRef.current?.querySelector<HTMLButtonElement>('button')?.focus()
        }
        const trigger = participantMenuTriggerRef.current
        const restoreFocus = participantMenuKeyboardRef.current
        return () => {
            if (restoreFocus) queueMicrotask(() => {
                if (document.activeElement === document.body && trigger?.isConnected) trigger.focus()
            })
        }
    }, [participantMenu, participantMenuRef])

    useEffect(() => {
        if (!contextMenu && !categoryMenu && !createMenu) return
        if (menuKeyboardRef.current) menuRef.current?.querySelector<HTMLButtonElement>('button')?.focus()
        const trigger = menuTriggerRef.current
        const restoreFocus = menuKeyboardRef.current
        return () => {
            if (restoreFocus) queueMicrotask(() => {
                if (document.activeElement === document.body && trigger?.isConnected) trigger.focus()
            })
        }
    }, [contextMenu, categoryMenu, createMenu])

    useEffect(() => {
        if (!contextMenu && !participantMenu && !categoryMenu && !createMenu && !profileCard) return
        const close = (event: Event) => {
            if (event.target instanceof Node && (participantMenuRef.current?.contains(event.target) || menuRef.current?.contains(event.target))) return
            setContextMenu(null)
            setParticipantMenu(null)
            setCategoryMenu(null)
            setCreateMenu(null)
        }
        window.addEventListener('click', close)
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                if (contextMenu || categoryMenu || createMenu) {
                    setContextMenu(null)
                    setCategoryMenu(null)
                    setCreateMenu(null)
                    menuTriggerRef.current?.focus()
                }
                if (participantMenu) {
                    setParticipantMenu(null)
                    participantMenuTriggerRef.current?.focus()
                }
                setProfileCard(null)
            }
        }
        window.addEventListener('keydown', onKeyDown)
        window.addEventListener('scroll', close, true)
        return () => {
            window.removeEventListener('click', close)
            window.removeEventListener('keydown', onKeyDown)
            window.removeEventListener('scroll', close, true)
        }
    }, [contextMenu, participantMenu, categoryMenu, createMenu, profileCard, participantMenuRef])


    const savePeerVolume = (userId: string, volume: number) => {
        const current = readRemotePlaybackVolumes()
        const next = writeRemotePlaybackVolumes({
            ...current,
            [remotePlaybackVolumeKey('voice', userId)]: normalizeRemoteVoicePlaybackVolume(volume),
        })
        setPeerVolumeByUserId(next)
        window.dispatchEvent(new CustomEvent(REMOTE_PLAYBACK_VOLUME_CHANGED_EVENT))
    }

    const handleAddFriend = useCallback(async (member: MemberProfileMember) => {
        if (!user || member.user_id === user.id) return
        try {
            await friendApi.sendRequest(member.username, token)
            setFriends(await friendApi.list(token))
        } catch (error) {
            pushToast({
                level: 'error',
                title: 'Add friend failed',
                message: error instanceof Error ? error.message : 'Could not send friend request.',
            })
        }
    }, [pushToast, setFriends, token, user])

    const openProfile = useCallback((member: MemberProfileMember, isServerOwner: boolean) => {
        setProfileCard({ member, isServerOwner })
        if (!activeServerId) return

        void serverApi.get(activeServerId, token)
            .then((detail) => {
                const refreshedMember = detail.members.find((entry) => entry.user_id === member.user_id)
                if (!refreshedMember) return
                setProfileCard((current) => (
                    current?.member.user_id === member.user_id
                        ? {
                            member: refreshedMember,
                            isServerOwner: activeServer?.owner_id === refreshedMember.user_id,
                        }
                        : current
                ))
            })
            .catch(() => {
                // Keep the cached member data when a background refresh is unavailable.
            })
    }, [activeServer?.owner_id, activeServerId, token])

    useEffect(() => {
        const syncPeerVolumes = () => setPeerVolumeByUserId(readRemotePlaybackVolumes())
        window.addEventListener(REMOTE_PLAYBACK_VOLUME_CHANGED_EVENT, syncPeerVolumes)
        return () => window.removeEventListener(REMOTE_PLAYBACK_VOLUME_CHANGED_EVENT, syncPeerVolumes)
    }, [])

    return (
        <nav className="channel-sidebar" ref={sidebarRef} aria-label="Channels">
            <div className="channel-header">
                {activeServer ? (
                    <ServerHeaderMenu
                        key={activeServer.id}
                        serverName={activeServer.name}
                        inviteLink={inviteLink}
                        onOpenServerSettings={onOpenServerSettings}
                    />
                ) : (
                    <span style={{ color: 'var(--text-muted)' }}>{loading ? 'Loading server…' : 'Select a Server'}</span>
                )}
            </div>

            <div
                className="channel-list"
                onContextMenu={(e) => {
                    if (!canManageChannels || !onOpenCreateChannel) return
                    const target = e.target as HTMLElement
                    if (target.closest('.channel-category-group, .channel-item')) return
                    e.preventDefault()
                    const pos = clampSidebarMenuPosition(e.clientX, e.clientY, 190, 92)
                    closeAllContextMenus()
                    setCreateMenu(pos)
                }}
            >
                {loading ? (
                    <div className="channel-sidebar-skeleton" aria-hidden="true">
                        <div className="channel-sidebar-skeleton-row" />
                        <div className="channel-sidebar-skeleton-row" />
                        <div className="channel-sidebar-skeleton-row short" />
                    </div>
                ) : visibleChannels.length === 0 && (
                    <div className="channel-empty-state">
                        No channels yet.
                        {canManageChannels && ' Create your first text or voice channel.'}
                    </div>
                )}
                {!loading && orderedCategories.map(([category, chs]) => (
                    <div
                        key={category}
                        className={`channel-category-group ${dragOverCategory?.name === category ? `drop-${dragOverCategory.position}` : ''}`}
                        onDragOver={(e) => {
                            if (!canManageChannels) return
                            if (draggedCategory && draggedCategory !== category) {
                                e.preventDefault()
                                e.dataTransfer.dropEffect = 'move'
                                const rect = e.currentTarget.getBoundingClientRect()
                                const position: 'before' | 'after' = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
                                setDragOverCategory({ name: category, position })
                                setDragOverCategoryForChannel(null)
                                setDragOverChannel(null)
                                return
                            }
                            const target = e.target as HTMLElement
                            const overChannelItem = !!target.closest('.channel-item')
                            const overCategoryHeader = !!target.closest('.channel-category-btn')
                            if (overChannelItem || overCategoryHeader || chs.length > 0) return
                            if (draggedChannelId) {
                                e.preventDefault()
                                e.dataTransfer.dropEffect = 'move'
                                setDragOverCategoryForChannel(category)
                                setDragOverChannel(null)
                            }
                        }}
                        onDragLeave={(e) => {
                            const currentTarget = e.currentTarget
                            const related = e.relatedTarget as Node | null
                            if (related && currentTarget.contains(related)) return
                            if (dragOverCategory?.name === category) setDragOverCategory(null)
                            if (dragOverCategoryForChannel === category) setDragOverCategoryForChannel(null)
                        }}
                        onDrop={(e) => {
                            if (!canManageChannels) return
                            if (draggedCategory && draggedCategory !== category) {
                                e.preventDefault()
                                const rect = e.currentTarget.getBoundingClientRect()
                                const position: 'before' | 'after' = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
                                onReorderCategories?.(draggedCategory, category, position)
                                setDraggedCategory(null)
                                setDragOverCategory(null)
                                setDragOverCategoryForChannel(null)
                                return
                            }
                            const target = e.target as HTMLElement
                            const overChannelItem = !!target.closest('.channel-item')
                            const overCategoryHeader = !!target.closest('.channel-category-btn')
                            if (overChannelItem || overCategoryHeader || chs.length > 0) return
                            if (draggedChannelId) {
                                e.preventDefault()
                                onMoveChannelToCategory?.(draggedChannelId, category, 'end')
                                setDraggedChannelId(null)
                                setDragOverChannel(null)
                                setDragOverCategory(null)
                                setDragOverCategoryForChannel(null)
                            }
                        }}
                    >
                        <div className="channel-category">
                          <button
                            type="button"
                            className={`channel-category-btn ${dragOverCategoryForChannel === category ? 'is-channel-drop-target' : ''}`}
                            onClick={() =>
                                setCollapsedCategories((prev) => ({
                                    ...prev,
                                    [category]: !prev[category],
                                }))
                            }
                            onContextMenu={(e) => {
                                if (!canManageChannels) return
                                e.preventDefault()
                                const pos = clampSidebarMenuPosition(e.clientX, e.clientY, 210, 176)
                                menuKeyboardRef.current = false
                                closeAllContextMenus()
                                setCategoryMenu({ category, x: pos.x, y: pos.y })
                            }}
                            onKeyDown={(e) => {
                                if (!canManageChannels || (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey))) return
                                e.preventDefault()
                                const rect = e.currentTarget.getBoundingClientRect()
                                const pos = clampSidebarMenuPosition(rect.left, rect.bottom, 210, 176)
                                menuTriggerRef.current = e.currentTarget
                                menuKeyboardRef.current = true
                                closeAllContextMenus()
                                setCategoryMenu({ category, x: pos.x, y: pos.y })
                            }}
                            draggable={!!canManageChannels}
                            onDragStart={(e) => {
                                if (!canManageChannels) return
                                setDraggedCategory(category)
                                setDragOverCategoryForChannel(null)
                                setDragOverChannel(null)
                                e.dataTransfer.effectAllowed = 'move'
                                e.dataTransfer.setData('text/plain', category)
                                suppressDragPreview(e)
                            }}
                            onDragOver={(e) => {
                                if (!canManageChannels) return
                                if (draggedChannelId) {
                                    e.preventDefault()
                                    e.dataTransfer.dropEffect = 'move'
                                    setDragOverCategoryForChannel(category)
                                    setDragOverCategory(null)
                                    setDragOverChannel(null)
                                }
                            }}
                            onDrop={(e) => {
                                if (!canManageChannels) return
                                if (draggedChannelId) {
                                    e.preventDefault()
                                    onMoveChannelToCategory?.(draggedChannelId, category, 'start')
                                    setDraggedChannelId(null)
                                    setDragOverChannel(null)
                                    setDragOverCategoryForChannel(null)
                                }
                            }}
                            onDragEnd={() => {
                                setDraggedCategory(null)
                                setDragOverCategory(null)
                                setDragOverCategoryForChannel(null)
                            }}
                          >
                              <ChevronDown size={10} className={collapsedCategories[category] ? 'is-collapsed' : ''} />
                              <span>{category}</span>
                          </button>
                          {canManageChannels && onOpenCreateChannel && (
                              <button
                                  type="button"
                                  className="channel-category-add"
                                  aria-label={`Create channel in ${category}`}
                                  title={`Create channel in ${category}`}
                                  onClick={() => onOpenCreateChannel(category)}
                              >
                                  <Plus size={14} />
                              </button>
                          )}
                        </div>
                        {!collapsedCategories[category] && chs.map((ch) => {
                            const isActive = activeChannelId === ch.id
                            const channelPerms = typeof ch.my_permissions === 'number' ? ch.my_permissions : 0
                            const canConnectVoice =
                                ch.channel_type !== 'voice'
                                || (channelPerms & PERM_CONNECT_VOICE) === PERM_CONNECT_VOICE
                            const isVoiceLocked = ch.channel_type === 'voice' && !canConnectVoice
                            const voiceMembers = ch.channel_type === 'voice'
                                ? memberPool.filter((m) => {
                                    const inThisChannel = voiceStates[m.user_id] === ch.id
                                    if (!inThisChannel) return false
                                    const voiceServerId = voiceStateServerIds[m.user_id] ?? null
                                    return !activeServerId || voiceServerId == null || voiceServerId === activeServerId
                                })
                                : []
                            const voiceActiveSince = ch.channel_type === 'voice' && voiceMembers.length > 0
                                ? voiceChannelActiveSince[ch.id] ?? null
                                : null
                            const hasMention = (mentionByChannel[ch.id] ?? 0) > 0
                            const isChannelMuted = mutedChannelIds.includes(ch.id)
                            return (
                                <div key={ch.id}>
                                    <div
                                        className={`channel-item ${isActive ? 'active' : ''} ${canManageChannels ? 'is-draggable' : ''} ${isVoiceLocked ? 'channel-item--disabled' : ''} ${isChannelMuted ? 'is-muted' : ''} ${dragOverChannel?.id === ch.id ? `drop-${dragOverChannel.position}` : ''}`}
                                        role="button"
                                        tabIndex={0}
                                        aria-label={`${ch.channel_type === 'voice' ? 'Voice' : 'Text'} channel ${ch.name}`}
                                        aria-disabled={isVoiceLocked}
                                        onMouseEnter={() => {
                                            if (ch.channel_type !== 'voice' || isVoiceLocked) return
                                            preloadRnnoiseWorklet()
                                            prewarmVoiceConnection()
                                        }}
                                        title={isVoiceLocked ? "You don't have permission to connect to this voice channel." : undefined}
                                        onClick={() => {
                                            if (isVoiceLocked) return
                                            if (ch.channel_type === 'voice') {
                                                const currentJoined = useAppStore.getState().joinedVoiceChannelId
                                                if (currentJoined === ch.id) {
                                                    // Already joined, just view it
                                                    setActiveChannel(ch.id)
                                                    closeMobileSidebar()
                                                    return
                                                }
                                                void joinVoiceChannelFromNavigation(ch.id)
                                                return
                                            }
                                            setActiveChannel(ch.id)
                                            closeMobileSidebar()
                                        }}
                                        onContextMenu={(e) => {
                                            if (!canManageChannels && ch.channel_type !== 'text') return
                                            e.preventDefault()
                                            const menuHeight = canManageChannels
                                                ? (ch.channel_type === 'text' ? 116 : 80)
                                                : 44
                                            const pos = clampSidebarMenuPosition(e.clientX, e.clientY, 210, menuHeight)
                                            menuKeyboardRef.current = false
                                            closeAllContextMenus()
                                            setContextMenu({ channelId: ch.id, x: pos.x, y: pos.y })
                                        }}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter' || e.key === ' ') {
                                                e.preventDefault()
                                                e.currentTarget.click()
                                                return
                                            }
                                            if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return
                                            if (!canManageChannels && ch.channel_type !== 'text') return
                                            e.preventDefault()
                                            const menuHeight = canManageChannels ? (ch.channel_type === 'text' ? 116 : 80) : 44
                                            const rect = e.currentTarget.getBoundingClientRect()
                                            const pos = clampSidebarMenuPosition(rect.left, rect.bottom, 210, menuHeight)
                                            menuTriggerRef.current = e.currentTarget
                                            menuKeyboardRef.current = true
                                            closeAllContextMenus()
                                            setContextMenu({ channelId: ch.id, x: pos.x, y: pos.y })
                                        }}
                                        draggable={!!canManageChannels}
                                        onDragStart={(e) => {
                                            if (!canManageChannels) return
                                            setDraggedCategory(null)
                                            setDraggedChannelId(ch.id)
                                            setDragOverCategory(null)
                                            setDragOverCategoryForChannel(null)
                                            e.dataTransfer.effectAllowed = 'move'
                                            e.dataTransfer.setData('text/plain', ch.id)
                                            suppressDragPreview(e)
                                        }}
                                        onDragOver={(e) => {
                                            if (!canManageChannels || !draggedChannelId || draggedChannelId === ch.id) return
                                            if (draggedChannel && draggedChannel.channel_type !== ch.channel_type) {
                                                if (dragOverChannel?.id === ch.id) setDragOverChannel(null)
                                                return
                                            }
                                            e.stopPropagation()
                                            e.preventDefault()
                                            e.dataTransfer.dropEffect = 'move'
                                            const rect = e.currentTarget.getBoundingClientRect()
                                            const position: 'before' | 'after' = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
                                            setDragOverChannel({ id: ch.id, position })
                                            setDragOverCategoryForChannel(null)
                                        }}
                                        onDrop={(e) => {
                                            if (!canManageChannels || !draggedChannelId || draggedChannelId === ch.id) return
                                            if (draggedChannel && draggedChannel.channel_type !== ch.channel_type) return
                                            e.stopPropagation()
                                            e.preventDefault()
                                            const rect = e.currentTarget.getBoundingClientRect()
                                            const position: 'before' | 'after' = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
                                            onReorderChannels?.(draggedChannelId, ch.id, position)
                                            setDraggedChannelId(null)
                                            setDragOverChannel(null)
                                        }}
                                        onDragLeave={() => {
                                            if (dragOverChannel?.id === ch.id) setDragOverChannel(null)
                                        }}
                                        onDragEnd={() => {
                                            setDraggedChannelId(null)
                                            setDragOverChannel(null)
                                            setDragOverCategoryForChannel(null)
                                        }}
                                    >
                                        <span className="channel-icon">
                                            {ch.channel_type === 'voice' ? <Volume2 size={18} /> : <Hash size={18} />}
                                        </span>
                                        <span className="channel-name" title={ch.description?.trim() ? `${ch.name}\n${ch.description.trim()}` : ch.name}>{ch.name}</span>
                                        {voiceActiveSince != null && <VoiceChannelDuration startedAt={voiceActiveSince} />}
                                        {isVoiceLocked && (
                                            <span className="channel-item-lock" aria-hidden>
                                                <Lock size={12} />
                                            </span>
                                        )}
                                        {ch.channel_type === 'text' && isChannelMuted && (
                                            <span className="channel-muted-indicator" title="Muted channel" aria-label="Muted channel">
                                                <VolumeX size={12} />
                                            </span>
                                        )}
                                        {ch.channel_type === 'text' && (unreadByChannel[ch.id] ?? 0) > 0 && (
                                            <span
                                                className={`channel-unread-badge${hasMention ? ' channel-unread-badge--mention' : ''}`}
                                                aria-label={hasMention
                                                    ? `${mentionByChannel[ch.id]} mention${mentionByChannel[ch.id] === 1 ? '' : 's'}`
                                                    : `${unreadByChannel[ch.id]} unread message${unreadByChannel[ch.id] === 1 ? '' : 's'}`}
                                            >
                                                {hasMention ? `@${formatBadgeCount(mentionByChannel[ch.id] ?? 0)}` : formatBadgeCount(unreadByChannel[ch.id] ?? 0)}
                                            </span>
                                        )}
                                    </div>
                                    {ch.channel_type === 'voice' && voiceMembers.length > 0 && (
                                        <div className="voice-participants">
                                            {voiceMembers.map((vm) => {
                                                const isSelf = user?.id === vm.user_id
                                                const control = voiceControls[vm.user_id]
                                                const localControl = user?.id ? voiceControls[user.id] : undefined
                                                const localPlaybackDeafened = !!(localControl?.deafened || localControl?.serverDeafened)
                                                const isScreenSharing = !!control?.screenSharing
                                                const isCameraOn = !!control?.cameraOn
                                                const isDeafened = !!(control?.deafened || control?.serverDeafened)
                                                const isMuted = !!(control?.muted || control?.serverMuted)
                                                const isServerMuted = !!control?.serverMuted
                                                const isServerDeafened = !!control?.serverDeafened
                                                const isSpeaking = (
                                                    isSelf ? voiceLocalSpeaking : voiceSpeakingUserIds.includes(vm.user_id)
                                                ) && !isMuted && !isDeafened && !isServerMuted && !isServerDeafened && (isSelf || !localPlaybackDeafened)
                                                return (
                                                    <div
                                                        key={vm.user_id}
                                                        className="voice-participant"
                                                        role="button"
                                                        tabIndex={0}
                                                        aria-label={`${vm.username} in voice`}
                                                        aria-description="Press Enter for voice actions"
                                                        onContextMenu={(e) => {
                                                            e.preventDefault()
                                                            openParticipantMenu(vm.user_id, vm.username, ch.id, e.clientY, e.currentTarget, false)
                                                        }}
                                                        onKeyDown={(e) => {
                                                            if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey) && e.key !== 'Enter' && e.key !== ' ') return
                                                            e.preventDefault()
                                                            e.stopPropagation()
                                                            openParticipantMenu(vm.user_id, vm.username, ch.id, e.currentTarget.getBoundingClientRect().bottom, e.currentTarget, true)
                                                        }}
                                                    >
                                                        <div className={`voice-participant-avatar ${isSpeaking ? 'is-speaking' : ''}`}>
                                                            {vm.avatar_url ? (
                                                                <img src={resolveAvatarUrl(vm.avatar_url) ?? ''} alt="" />
                                                            ) : (
                                                                getInitial(vm.username)
                                                            )}
                                                        </div>
                                                        <span title={vm.username} className={`voice-participant-name${isSpeaking ? ' is-speaking' : ''}`}>{vm.username}</span>
                                                        {(isCameraOn || isScreenSharing) && (
                                                            <span className="voice-participant-media" aria-label={`${vm.username} live media`}>
                                                                {isCameraOn && (
                                                                    <span
                                                                        className="voice-participant-camera"
                                                                        title="Camera on"
                                                                        aria-label={`${vm.username} camera on`}
                                                                    >
                                                                        <Video size={14} aria-hidden="true" />
                                                                    </span>
                                                                )}
                                                                {isScreenSharing && (
                                                                    <span
                                                                        className="voice-live-badge"
                                                                        title="Screen sharing"
                                                                        aria-label={`${vm.username} screen sharing`}
                                                                    >
                                                                        <Radio size={12} aria-hidden="true" /><span>LIVE</span>
                                                                    </span>
                                                                )}
                                                            </span>
                                                        )}
                                                        {(isDeafened || isMuted) && (
                                                            <span className="voice-participant-icons">
                                                                <span
                                                                    className={`voice-participant-icon-badge ${isServerMuted || isServerDeafened ? 'is-server-enforced' : ''}`}
                                                                    role="img"
                                                                    aria-label={`${vm.username}: ${isServerMuted || isServerDeafened ? 'Muted by server' : 'Muted by self'}`}
                                                                    title={isServerMuted || isServerDeafened ? 'Muted by server' : 'Muted by self'}
                                                                >
                                                                    <MicOff size={14} aria-hidden="true" />
                                                                </span>
                                                                {isDeafened && (
                                                                    <span
                                                                        className={`voice-participant-icon-badge ${isServerDeafened ? 'is-server-enforced' : ''}`}
                                                                        role="img"
                                                                        aria-label={`${vm.username}: ${isServerDeafened ? 'Deafened by server' : 'Deafened by self'}`}
                                                                        title={isServerDeafened ? 'Deafened by server' : 'Deafened by self'}
                                                                    >
                                                                        <HeadphoneOff size={14} aria-hidden="true" />
                                                                    </span>
                                                                )}
                                                            </span>
                                                        )}
                                                    </div>
                                                )
                                            })}
                                        </div>
                                    )}
                                </div>
                            )
                        })}
                    </div>
                ))}
            </div>

            {createMenu && canManageChannels && onOpenCreateChannel && (
                <div
                    ref={menuRef}
                    className="server-context-menu channel-context-menu"
                    role="menu"
                    style={{ left: createMenu.x, top: createMenu.y }}
                    onKeyDown={handleMenuKeyboardNavigation}
                    onClick={(e) => e.stopPropagation()}
                >
                    <button
                        type="button"
                        className="server-context-menu-item"
                        role="menuitem"
                        onClick={() => {
                            setCreateMenu(null)
                            onOpenCreateChannel()
                        }}
                    >
                        Create Channel
                    </button>
                    {onOpenCreateCategory && (
                        <button
                            type="button"
                            className="server-context-menu-item"
                            role="menuitem"
                            onClick={() => {
                                setCreateMenu(null)
                                onOpenCreateCategory()
                            }}
                        >
                            Create Category
                        </button>
                    )}
                </div>
            )}

            {contextMenu && (() => {
                const channel = visibleChannels.find((c) => c.id === contextMenu.channelId)
                if (!channel) return null
                const isTextChannel = channel.channel_type === 'text'
                if (!canManageChannels && !isTextChannel) return null
                const isMuted = mutedChannelIds.includes(channel.id)
                return (
                    <div
                        ref={menuRef}
                        className="server-context-menu channel-context-menu"
                        role="menu"
                        aria-label={`Actions for ${channel.name}`}
                        style={{ left: contextMenu.x, top: contextMenu.y }}
                        onKeyDown={handleMenuKeyboardNavigation}
                        onClick={(e) => e.stopPropagation()}
                    >
                        {isTextChannel && (
                            <button
                                type="button"
                                className="server-context-menu-item"
                                role="menuitem"
                                onClick={() => {
                                    toggleMutedChannel(channel.id)
                                    setContextMenu(null)
                                }}
                            >
                                {isMuted ? 'Unmute Channel' : 'Mute Channel'}
                            </button>
                        )}
                        {canManageChannels && (
                            <>
                                <button
                                    type="button"
                                    className="server-context-menu-item"
                                    role="menuitem"
                                    onClick={() => {
                                        setContextMenu(null)
                                        onRenameChannel?.(channel)
                                    }}
                                >
                                    Edit Channel
                                </button>
                                {onOpenChannelPermissions && (
                                    <button
                                        type="button"
                                        className="server-context-menu-item"
                                        role="menuitem"
                                        onClick={() => {
                                            setContextMenu(null)
                                            onOpenChannelPermissions(channel)
                                        }}
                                    >
                                        Channel Permissions
                                    </button>
                                )}
                                <button
                                    type="button"
                                    className="server-context-menu-item danger"
                                    role="menuitem"
                                    onClick={() => {
                                        setContextMenu(null)
                                        onDeleteChannel?.(channel)
                                    }}
                                >
                                    Delete Channel
                                </button>
                            </>
                        )}
                    </div>
                )
            })()}

            {categoryMenu && canManageChannels && (
                <div
                    ref={menuRef}
                    className="server-context-menu channel-context-menu"
                    role="menu"
                    aria-label={`Actions for ${categoryMenu.category}`}
                    style={{ left: categoryMenu.x, top: categoryMenu.y }}
                    onKeyDown={handleMenuKeyboardNavigation}
                    onClick={(e) => e.stopPropagation()}
                >
                    {onOpenCreateChannel && (
                        <button
                            type="button"
                            className="server-context-menu-item"
                            role="menuitem"
                            onClick={() => {
                                onOpenCreateChannel(categoryMenu.category)
                                setCategoryMenu(null)
                            }}
                        >
                            Create Channel
                        </button>
                    )}
                    <button
                        type="button"
                        className="server-context-menu-item"
                        role="menuitem"
                        onClick={() => {
                            onRenameCategory?.(categoryMenu.category)
                            setCategoryMenu(null)
                        }}
                    >
                        Rename Category
                    </button>
                    {onOpenCategoryPermissions && (
                        <button
                            type="button"
                            className="server-context-menu-item"
                            role="menuitem"
                            onClick={() => {
                                onOpenCategoryPermissions(categoryMenu.category)
                                setCategoryMenu(null)
                            }}
                        >
                            Category Permissions
                        </button>
                    )}
                    <button
                        type="button"
                        className="server-context-menu-item danger"
                        role="menuitem"
                        onClick={() => {
                            onDeleteCategory?.(categoryMenu.category)
                            setCategoryMenu(null)
                        }}
                    >
                        Delete Category
                    </button>
                </div>
            )}

            {participantMenu && (() => {
                const isSelf = participantMenu.userId === user?.id
                const profileMember = memberPool.find((member) => member.user_id === participantMenu.userId) ?? null
                const currentVolume = getRemotePlaybackVolume(peerVolumeByUserId, 'voice', participantMenu.userId)
                const targetVoice = voiceControls[participantMenu.userId] ?? {
                    muted: false,
                    deafened: false,
                    serverMuted: false,
                    serverDeafened: false,
                    screenSharing: false,
                    cameraOn: false,
                }
                const moveDestinationChannels = visibleChannels.filter(
                    (channel) => channel.channel_type === 'voice' && channel.id !== participantMenu.channelId,
                )
                const canMoveTarget = !isSelf && canMoveMembers && moveDestinationChannels.length > 0
                const canReleaseOwnMute = isSelf && canMuteMembers && !!targetVoice.serverMuted
                const canReleaseOwnDeafen = isSelf && canDeafenMembers && !!targetVoice.serverDeafened
                return createPortal(
                    <div
                        ref={participantMenuRef}
                        className="server-context-menu member-context-menu member-volume-menu"
                        role="group"
                        aria-label={`Voice actions for ${participantMenu.username}`}
                        style={participantMenuStyle}
                        onKeyDown={handleMenuKeyboardNavigation}
                        onClick={(e) => e.stopPropagation()}
                    >
                        {profileMember && (
                            <button
                                type="button"
                                className="server-context-menu-item member-volume-menu-action-with-icon"
                                onClick={() => {
                                    openProfile(profileMember, activeServer?.owner_id === profileMember.user_id)
                                    setParticipantMenu(null)
                                }}
                            >
                                <UserRound size={14} />
                                View profile (@{participantMenu.username})
                            </button>
                        )}
                        {!isSelf && onOpenDirectMessage && (
                            <>
                                <div className="member-volume-menu-section-label member-volume-menu-section-label--personal">
                                    <MessageCircle size={12} />
                                    Member actions
                                </div>
                                <button
                                    type="button"
                                    className="server-context-menu-item member-volume-menu-action-with-icon"
                                    onClick={() => {
                                        onOpenDirectMessage(participantMenu.userId)
                                        setParticipantMenu(null)
                                    }}
                                >
                                    <MessageCircle size={14} />
                                    Send direct message
                                </button>
                            </>
                        )}
                        {(canReleaseOwnMute || canReleaseOwnDeafen || (!isSelf && (canMuteMembers || canDeafenMembers || canMoveTarget || canDisconnectMembers))) && (
                            <>
                                <div className="member-volume-menu-divider" />
                                <div className="member-volume-menu-section-label member-volume-menu-section-label--moderation">
                                    <Shield size={12} />
                                    Server moderation
                                </div>
                                <div className="member-volume-menu-section-hint">Affects everyone in this server</div>
                            </>
                        )}
                        {canMuteMembers && (!isSelf || canReleaseOwnMute) && (
                            <button
                                type="button"
                                className="server-context-menu-item"
                                onClick={() => {
                                    sendWs('SetVoiceControl', {
                                        target_user_id: participantMenu.userId,
                                        muted: isSelf ? false : !(targetVoice.serverMuted ?? false),
                                        deafened: targetVoice.serverDeafened ?? false,
                                        screen_sharing: !!targetVoice.screenSharing,
                                        camera_on: !!targetVoice.cameraOn,
                                    })
                                    setParticipantMenu(null)
                                }}
                            >
                                <span className="member-volume-menu-action-with-icon">
                                    <MicOff size={12} />
                                    {(targetVoice.serverMuted ?? false) ? 'Unmute member (server)' : 'Mute member (server)'}
                                </span>
                            </button>
                        )}
                        {canDeafenMembers && (!isSelf || canReleaseOwnDeafen) && (
                            <button
                                type="button"
                                className="server-context-menu-item"
                                onClick={() => {
                                    sendWs('SetVoiceControl', {
                                        target_user_id: participantMenu.userId,
                                        muted: targetVoice.serverMuted ?? false,
                                        deafened: isSelf ? false : !(targetVoice.serverDeafened ?? false),
                                        screen_sharing: !!targetVoice.screenSharing,
                                        camera_on: !!targetVoice.cameraOn,
                                    })
                                    setParticipantMenu(null)
                                }}
                            >
                                <span className="member-volume-menu-action-with-icon">
                                    <VolumeX size={12} />
                                    {(targetVoice.serverDeafened ?? false) ? 'Undeafen member (server)' : 'Deafen member (server)'}
                                </span>
                            </button>
                        )}
                        {!isSelf && canMoveTarget && (
                            <label className="server-context-menu-item member-volume-menu-move">
                                <span className="member-volume-menu-action-with-icon">
                                    <MoveRight size={12} />
                                    Move to voice channel
                                </span>
                                <select
                                    aria-label={`Move ${participantMenu.username} to voice channel`}
                                    defaultValue=""
                                    onChange={(event) => {
                                        if (!event.target.value) return
                                        sendWs('MoveVoiceMember', {
                                            request_id: crypto.randomUUID(),
                                            target_user_id: participantMenu.userId,
                                            channel_id: event.target.value,
                                        })
                                        setParticipantMenu(null)
                                    }}
                                >
                                    <option value="" disabled hidden>Select channel</option>
                                    {moveDestinationChannels.map((channel) => (
                                        <option key={channel.id} value={channel.id}>{channel.name}</option>
                                    ))}
                                </select>
                            </label>
                        )}
                        {!isSelf && canDisconnectMembers && (
                            <button
                                type="button"
                                className="server-context-menu-item danger"
                                onClick={() => {
                                    sendWs('DisconnectVoiceMember', {
                                        target_user_id: participantMenu.userId,
                                    })
                                    setParticipantMenu(null)
                                }}
                            >
                                <span className="member-volume-menu-action-with-icon">
                                    <PhoneOff size={12} />
                                    Disconnect from voice
                                </span>
                            </button>
                        )}

                        {!isSelf && <div className="member-volume-menu-divider" />}
                        {!isSelf && <div className="server-context-menu-item member-volume-menu-control">
                            <div className="member-volume-menu-section-label member-volume-menu-section-label--personal">
                                <Volume2 size={12} />
                                Your playback
                            </div>
                            <div className="member-volume-menu-section-hint">Only affects what you hear</div>
                            <div className="member-volume-menu-label">
                                Volume: {currentVolume}%
                            </div>
                            <input
                                type="range"
                                min={0}
                                max={MAX_REMOTE_VOICE_PLAYBACK_VOLUME}
                                step={5}
                                value={currentVolume}
                                onChange={(e) => savePeerVolume(participantMenu.userId, Number(e.target.value))}
                                className="member-volume-menu-slider"
                                aria-label={`Voice volume for ${participantMenu.username}`}
                            />
                        </div>}
                    </div>, document.body,
                )
            })()}

            {profileCard && createPortal(
                <MemberProfileDialog
                    member={profileCard.member}
                    isServerOwner={profileCard.isServerOwner}
                    onClose={() => {
                        setProfileCard(null)
                        if (participantMenuKeyboardRef.current) queueMicrotask(() => participantMenuTriggerRef.current?.focus())
                    }}
                    actions={profileCard.member.user_id === user?.id ? undefined : {
                        canSendDm: !!onOpenDirectMessage,
                        canAddFriend: !friends.some((friend) => friend.id === profileCard.member.user_id),
                        onSendDm: onOpenDirectMessage ? () => {
                            onOpenDirectMessage(profileCard.member.user_id)
                            setProfileCard(null)
                        } : undefined,
                        onAddFriend: () => {
                            void handleAddFriend(profileCard.member)
                            setProfileCard(null)
                        },
                    }}
                />, document.body,
            )}

        </nav>
    )
}
