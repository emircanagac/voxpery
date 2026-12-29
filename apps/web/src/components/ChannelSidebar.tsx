import { t } from '../i18n'
import SkeletonRows from './Skeleton'
import { CheckCheck, ChevronDown, FolderPlus, Hash, HeadphoneOff, Link2, Lock, MessageSquare, MicOff, Pencil, Plus, Radio, Trash2, Video, Volume2, VolumeX } from 'lucide-react'
import { useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react'
import { copyChannelLink, markChannelAsRead } from '../channelActions'
import { pointerAnchor, rowAnchor } from '../menuAnchor'
import { isContextMenuKey } from '../menuKeyboardNavigation'
import { openPersonMenu } from '../stores/people'
import { useShallow } from 'zustand/react/shallow'
import { useAuthStore } from '../stores/auth'
import { useRevealActiveItem } from '../hooks/useRevealActiveItem'
import { useAppStore } from '../stores/app'
import type { Channel } from '../api'
import { preloadRnnoise } from '../webrtc/rnnoise'
import { prewarmVoiceConnection } from '../webrtc/voiceConnectionPrewarm'
import { formatBadgeCount } from '../formatUnreadBadgeCount'
import VoiceChannelDuration from './VoiceChannelDuration'
import ServerHeaderMenu from './ServerHeaderMenu'
import type { MemberProfileMember } from './MemberProfileDialog'
import { MuteItem, VoiceJoinsItem } from './NotificationItems'
import Menu, { MenuItem, MenuSeparator, type MenuAnchor } from './Menu'
import { orderChannelsForSidebar } from '../channelNavigation'
import { openChannelChat } from '../voiceChat'
import { joinVoiceChannelFromNavigation } from './voiceChannelNavigation'
import { VoiceParticipantIdentity } from './VoiceSpeaking'

type MenuContent = { kind: 'create' } | { kind: 'category'; category: string } | { kind: 'channel'; channelId: string }
type SidebarMenu = MenuContent & { anchor: MenuAnchor }

const PERM_CONNECT_VOICE = 1 << 10

interface ChannelSidebarProps {
    onOpenServerSettings?: () => void
    onOpenLimitedInvites?: () => void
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
    unreadByChannel?: Record<string, number>
    mentionByChannel?: Record<string, number>
    voiceControls?: Record<string, { muted: boolean; deafened: boolean; serverMuted?: boolean; serverDeafened?: boolean; screenSharing: boolean; cameraOn?: boolean }>
    onRenameChannel?: (channel: Channel) => void
    /** Owner-only: opens the channel permission overrides. */
    onOpenChannelPermissions?: (channel: Channel) => void
    onDeleteChannel?: (channel: Channel) => void
    onReorderChannels?: (draggedChannelId: string, targetChannelId: string, position: 'before' | 'after') => void
    loading?: boolean
}

// Channels without a category are grouped under "Channels" (the stored name); shown translated.
const categoryLabel = (name: string) => (name === 'Channels' ? t('Channels') : name)

export default function ChannelSidebar({
    onOpenServerSettings,
    onOpenLimitedInvites,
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
    unreadByChannel = {},
    mentionByChannel = {},
    voiceControls = {},
    onRenameChannel,
    onOpenChannelPermissions,
    onDeleteChannel,
    onReorderChannels,
    loading = false,
}: ChannelSidebarProps) {
    const user = useAuthStore((state) => state.user)
    const { servers, activeServerId, activeChannelId, channels, members, membersByServerId, voiceStates, voiceStateServerIds, voiceChannelActiveSince, mutedChannelIds, setActiveChannel, closeMobileSidebar } = useAppStore(
        useShallow((s) => ({
            servers: s.servers,
            activeServerId: s.activeServerId,
            activeChannelId: s.activeChannelId,
            channels: s.channels,
            members: s.members,
            membersByServerId: s.membersByServerId,
            voiceStates: s.voiceStates,
            voiceStateServerIds: s.voiceStateServerIds,
            voiceChannelActiveSince: s.voiceChannelActiveSince,
            mutedChannelIds: s.mutedChannelIds,
            setActiveChannel: s.setActiveChannel,
            closeMobileSidebar: s.closeMobileSidebar,
        }))
    )
    const openChatOf = (channelId: string) => {
        openChannelChat(channelId)
        closeMobileSidebar()
    }
    const [draggedChannelId, setDraggedChannelId] = useState<string | null>(null)
    const [dragOverChannel, setDragOverChannel] = useState<{ id: string; position: 'before' | 'after' } | null>(null)
    const [draggedCategory, setDraggedCategory] = useState<string | null>(null)
    const [menu, setMenu] = useState<SidebarMenu | null>(null)
    const [collapsedCategories, setCollapsedCategories] = useState<Record<string, boolean>>({})
    const [dragOverCategory, setDragOverCategory] = useState<{ name: string; position: 'before' | 'after' } | null>(null)
    const [dragOverCategoryForChannel, setDragOverCategoryForChannel] = useState<string | null>(null)
    const channelListRef = useRef<HTMLDivElement>(null)
    useRevealActiveItem(channelListRef, activeChannelId)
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

    const activeServer = servers.find((s) => s.id === activeServerId)
    const visibleChannels = activeServerId ? channels.filter((channel) => channel.server_id === activeServerId) : []
    const draggedChannel = draggedChannelId ? visibleChannels.find((c) => c.id === draggedChannelId) : null
    const memberPool = activeServerId ? (membersByServerId[activeServerId] ?? members) : members

    // Channels by category, in the order the list shows them (shared with keyboard navigation).
    const orderedCategories = orderChannelsForSidebar(visibleChannels, channelCategories)

    const closeMenu = () => setMenu(null)
    const openMenu = (next: MenuContent) => (anchor: MenuAnchor) => setMenu({ ...next, anchor })
    /** A right-click or the menu key opens the menu of a row; `next` is null where there is none. */
    const menuOn = (next: MenuContent | null) => ({
        onContextMenu: (event: MouseEvent<HTMLElement>) => {
            if (!next) return
            event.preventDefault()
            openMenu(next)(pointerAnchor(event))
        },
        onMenuKey: (event: KeyboardEvent<HTMLElement>) => {
            if (!next || !isContextMenuKey(event)) return
            event.preventDefault()
            openMenu(next)(rowAnchor(event))
        },
    })
    const openParticipantMenu = (member: MemberProfileMember, anchor: MenuAnchor) =>
        openPersonMenu(member, { serverId: activeServerId, inVoice: true }, anchor)

    return (
        <nav className="channel-sidebar" aria-label={t('Channels')}>
            <div className="channel-header">
                {activeServer ? (
                    <ServerHeaderMenu
                        key={activeServer.id}
                        server={activeServer}
                        inviteLink={inviteLink}
                        onOpenServerSettings={onOpenServerSettings}
                        onOpenLimitedInvites={onOpenLimitedInvites}
                    />
                ) : (
                    <span style={{ color: 'var(--text-muted)' }}>{loading ? t('Loading server…') : t('Select a Server')}</span>
                )}
            </div>

            <div
                className="channel-list"
                ref={channelListRef}
                onContextMenu={(e) => {
                    if (!canManageChannels || !onOpenCreateChannel) return
                    const target = e.target as HTMLElement
                    if (target.closest('.channel-category-group, .channel-item')) return
                    e.preventDefault()
                    setMenu({ kind: 'create', anchor: pointerAnchor(e) })
                }}
            >
                {loading ? (
                    <>
                        <SkeletonRows kind="channel" count={5} title />
                        <SkeletonRows kind="channel" count={3} title />
                    </>
                ) : visibleChannels.length === 0 && (
                    <div className="channel-empty-state">
                        {t('No channels yet.')}
                        {canManageChannels && t(' Create your first text or voice channel.')}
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
                            onContextMenu={menuOn(canManageChannels ? { kind: 'category', category } : null).onContextMenu}
                            onKeyDown={menuOn(canManageChannels ? { kind: 'category', category } : null).onMenuKey}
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
                              <span>{categoryLabel(category)}</span>
                          </button>
                          {canManageChannels && onOpenCreateChannel && (
                              <button
                                  type="button"
                                  className="channel-category-add"
                                  aria-label={t('Create channel in {{category}}', { category: categoryLabel(category) })}
                                  title={t('Create channel in {{category}}', { category: categoryLabel(category) })}
                                  onClick={() => onOpenCreateChannel(category)}
                              >
                                  <Plus size={14} />
                              </button>
                          )}
                        </div>
                        {/* A collapsed category still shows the open channel. */}
                        {chs.filter((ch) => !collapsedCategories[category] || ch.id === activeChannelId).map((ch) => {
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
                                    <div className={`channel-row${ch.channel_type === 'voice' ? ' channel-row--voice' : ''}`}>
                                        <div
                                            data-item-id={ch.id}
                                            className={`channel-item ${isActive ? 'active' : ''} ${canManageChannels ? 'is-draggable' : ''} ${isVoiceLocked ? 'channel-item--disabled' : ''} ${isChannelMuted ? 'is-muted' : ''} ${voiceMembers.length > 0 || (unreadByChannel[ch.id] ?? 0) > 0 ? 'has-activity' : ''} ${dragOverChannel?.id === ch.id ? `drop-${dragOverChannel.position}` : ''}`}
                                            role="button"
                                            tabIndex={0}
                                            aria-label={ch.channel_type === 'voice' ? t('Voice channel {{name}}', { name: ch.name }) : t('Text channel {{name}}', { name: ch.name })}
                                            aria-disabled={isVoiceLocked}
                                            onMouseEnter={() => {
                                                if (ch.channel_type !== 'voice' || isVoiceLocked) return
                                                preloadRnnoise()
                                                prewarmVoiceConnection()
                                            }}
                                            title={isVoiceLocked ? t('You don\'t have permission to connect to this voice channel.') : undefined}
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
                                            onContextMenu={menuOn({ kind: 'channel', channelId: ch.id }).onContextMenu}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter' || e.key === ' ') {
                                                    e.preventDefault()
                                                    e.currentTarget.click()
                                                    return
                                                }
                                                menuOn({ kind: 'channel', channelId: ch.id }).onMenuKey(e)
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
                                            {isChannelMuted && (
                                                <span className="channel-muted-indicator" title={t('Muted channel')} aria-label={t('Muted channel')}>
                                                    <VolumeX size={12} />
                                                </span>
                                            )}
                                            {(unreadByChannel[ch.id] ?? 0) > 0 && (
                                                <span
                                                    className={`channel-unread-badge${hasMention ? ' channel-unread-badge--mention' : ''}`}
                                                    aria-label={hasMention
                                                        ? (mentionByChannel[ch.id] === 1 ? t('{{count}} mention', { count: mentionByChannel[ch.id] }) : t('{{count}} mentions', { count: mentionByChannel[ch.id] }))
                                                        : (unreadByChannel[ch.id] === 1 ? t('{{count}} unread message', { count: unreadByChannel[ch.id] }) : t('{{count}} unread messages', { count: unreadByChannel[ch.id] }))}
                                                >
                                                    {hasMention ? `@${formatBadgeCount(mentionByChannel[ch.id] ?? 0)}` : formatBadgeCount(unreadByChannel[ch.id] ?? 0)}
                                                </span>
                                            )}
                                        </div>
                                        {ch.channel_type === 'voice' && (
                                            <button
                                                type="button"
                                                className="channel-chat-btn"
                                                title={t('Open chat')}
                                                aria-label={t('Open the chat of {{name}}', { name: ch.name })}
                                                onClick={() => openChatOf(ch.id)}
                                            >
                                                <MessageSquare size={15} aria-hidden="true" />
                                            </button>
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
                                                // Speaking is read per participant (VoiceParticipantIdentity), so a
                                                // speaking change redraws one row instead of this whole list.
                                                const quiet = isMuted || isDeafened || isServerMuted || isServerDeafened || (!isSelf && localPlaybackDeafened)
                                                return (
                                                    <div
                                                        key={vm.user_id}
                                                        className="voice-participant"
                                                        role="button"
                                                        tabIndex={0}
                                                        aria-label={t('{{username}} in voice', { username: vm.username })}
                                                        aria-description={t('Press Enter for voice actions')}
                                                        onContextMenu={(e) => {
                                                            e.preventDefault()
                                                            openParticipantMenu(vm, pointerAnchor(e))
                                                        }}
                                                        onKeyDown={(e) => {
                                                            if (!isContextMenuKey(e) && e.key !== 'Enter' && e.key !== ' ') return
                                                            e.preventDefault()
                                                            e.stopPropagation()
                                                            openParticipantMenu(vm, rowAnchor(e))
                                                        }}
                                                    >
                                                        <VoiceParticipantIdentity
                                                            userId={vm.user_id}
                                                            isLocal={isSelf}
                                                            quiet={quiet}
                                                            avatarUrl={vm.avatar_url}
                                                            username={vm.username}
                                                        />
                                                        {(isCameraOn || isScreenSharing) && (
                                                            <span className="voice-participant-media" aria-label={t('{{username}} live media', { username: vm.username })}>
                                                                {isCameraOn && (
                                                                    <span
                                                                        className="voice-participant-camera"
                                                                        title={t('Camera on')}
                                                                        aria-label={t('{{username}} camera on', { username: vm.username })}
                                                                    >
                                                                        <Video size={14} aria-hidden="true" />
                                                                    </span>
                                                                )}
                                                                {isScreenSharing && (
                                                                    <span
                                                                        className="voice-live-badge"
                                                                        title={t('Screen sharing')}
                                                                        aria-label={t('{{username}} screen sharing', { username: vm.username })}
                                                                    >
                                                                        <Radio size={12} aria-hidden="true" /><span>{t('LIVE')}</span>
                                                                    </span>
                                                                )}
                                                            </span>
                                                        )}
                                                        {(isDeafened || isMuted) && (
                                                            <span className="voice-participant-icons">
                                                                <span
                                                                    className={`voice-participant-icon-badge ${isServerMuted || isServerDeafened ? 'is-server-enforced' : ''}`}
                                                                    role="img"
                                                                    aria-label={`${vm.username}: ${isServerMuted || isServerDeafened ? t('Muted by server') : t('Muted by self')}`}
                                                                    title={isServerMuted || isServerDeafened ? t('Muted by server') : t('Muted by self')}
                                                                >
                                                                    <MicOff size={14} aria-hidden="true" />
                                                                </span>
                                                                {isDeafened && (
                                                                    <span
                                                                        className={`voice-participant-icon-badge ${isServerDeafened ? 'is-server-enforced' : ''}`}
                                                                        role="img"
                                                                        aria-label={`${vm.username}: ${isServerDeafened ? t('Deafened by server') : t('Deafened by self')}`}
                                                                        title={isServerDeafened ? t('Deafened by server') : t('Deafened by self')}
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

            {menu?.kind === 'create' && canManageChannels && onOpenCreateChannel && (
                <Menu anchor={menu.anchor} label={t('Channels')} onClose={closeMenu}>
                    <MenuItem icon={<Plus size={16} />} onSelect={() => onOpenCreateChannel()}>{t('Create channel')}</MenuItem>
                    {onOpenCreateCategory && (
                        <MenuItem icon={<FolderPlus size={16} />} onSelect={onOpenCreateCategory}>{t('Create category')}</MenuItem>
                    )}
                </Menu>
            )}

            {menu?.kind === 'channel' && (() => {
                const channel = visibleChannels.find((entry) => entry.id === menu.channelId)
                if (!channel) return null
                return (
                    <Menu anchor={menu.anchor} label={t('Actions for {{name}}', { name: channel.name })} onClose={closeMenu}>
                        {channel.channel_type === 'voice' && (
                            <MenuItem icon={<MessageSquare size={16} />} onSelect={() => openChatOf(channel.id)}>{t('Open chat')}</MenuItem>
                        )}
                        <MenuItem icon={<CheckCheck size={16} />} disabled={!unreadByChannel?.[channel.id] && !mentionByChannel?.[channel.id]} onSelect={() => { void markChannelAsRead(channel.id) }}>
                            {t('Mark as read')}
                        </MenuItem>
                        {channel.channel_type === 'voice' && <VoiceJoinsItem channelId={channel.id} />}
                        <MuteItem kind="channel" id={channel.id} />
                        <MenuItem icon={<Link2 size={16} />} onSelect={() => copyChannelLink(channel)}>{t('Copy channel link')}</MenuItem>
                        {canManageChannels && (
                            <>
                                <MenuSeparator />
                                <MenuItem icon={<Pencil size={16} />} onSelect={() => onRenameChannel?.(channel)}>{t('Edit channel')}</MenuItem>
                                {onOpenChannelPermissions && (
                                    <MenuItem icon={<Lock size={16} />} onSelect={() => onOpenChannelPermissions(channel)}>{t('Permissions')}</MenuItem>
                                )}
                                <MenuItem danger icon={<Trash2 size={16} />} onSelect={() => onDeleteChannel?.(channel)}>{t('Delete channel…')}</MenuItem>
                            </>
                        )}
                    </Menu>
                )
            })()}

            {menu?.kind === 'category' && canManageChannels && (
                <Menu anchor={menu.anchor} label={t('Actions for {{category}}', { category: categoryLabel(menu.category) })} onClose={closeMenu}>
                    {onOpenCreateChannel && (
                        <MenuItem icon={<Plus size={16} />} onSelect={() => onOpenCreateChannel(menu.category)}>{t('Create channel')}</MenuItem>
                    )}
                    <MenuItem icon={<Pencil size={16} />} onSelect={() => onRenameCategory?.(menu.category)}>{t('Rename category')}</MenuItem>
                    {onOpenCategoryPermissions && (
                        <MenuItem icon={<Lock size={16} />} onSelect={() => onOpenCategoryPermissions(menu.category)}>{t('Permissions')}</MenuItem>
                    )}
                    <MenuSeparator />
                    <MenuItem danger icon={<Trash2 size={16} />} onSelect={() => onDeleteCategory?.(menu.category)}>{t('Delete category…')}</MenuItem>
                </Menu>
            )}
        </nav>
    )
}
