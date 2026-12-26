import type { StatusMessage } from '../types'
import AutoGrowTextarea from './AutoGrowTextarea'
import { t } from '../i18n'
import { tRich } from '../i18nRich'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '../stores/app'
import { useAuthStore } from '../stores/auth'
import { useSocketStore } from '../stores/socket'
import { dmApi, friendApi, serverApi, type ServerRole } from '../api'
import AvatarImage from './AvatarImage'
import { useCallback, useEffect, useMemo, useRef, useState, memo } from 'react'
import { useToastStore } from '../stores/toast'
import type { StatusValue } from './StatusIcon'
import { useNavigate } from 'react-router'
import { ROUTES } from '../routes'
import { setPersistedSocialView } from '../socialView'
import MemberProfileDialog, { type MemberProfileMember } from './MemberProfileDialog'
import { createPortal } from 'react-dom'
import useViewportMenu from '../useViewportMenu'
import { handleMenuKeyboardNavigation } from '../menuKeyboardNavigation'
import ModalSurface from './ModalSurface'
import { groupMembersForSidebar, withLiveMemberState } from './memberSidebarModel'
import { Clock, Search, X } from 'lucide-react'
import { foldSearchText } from '../textSearch'
import { useStatusMessageText } from '../statusMessage'
import { activeTimeoutUntil, timeoutLabel, useTimeoutExpiryRerender } from '../timeouts'
import { useReadableTextColor } from '../hooks/useReadableTextColor'

/** Smaller servers show everyone at a glance; the search box appears above this. */
const SEARCH_MIN_MEMBERS = 25

interface MemberItemProps {
    member: MemberProfileMember & {
        highest_role_position?: number
        timed_out_until?: string | null
        voice_server_muted?: boolean
        voice_server_deafened?: boolean
    }
    isOwner: boolean
    isServerOwner: boolean
    currentUserId?: string
    isFriend: boolean
    canKickAsRole: boolean
    canBanAsRole: boolean
    canTimeoutAsRole: boolean
    canManageRoles: boolean
    /** The viewer's highest role position as the server reports it (owner -1, lower outranks). */
    myRolePosition: number
    interactive: boolean
    onProfile: (member: MemberProfileMember, isServerOwner: boolean) => void
    onContextMenu: (position: { x: number; y: number }, trigger: HTMLElement, fromKeyboard: boolean, member: MemberItemProps['member'], canEditRoles: boolean, canAddFriend: boolean, canSendDm: boolean, canTimeout: boolean, canKick: boolean, canBan: boolean, canReport: boolean) => void
}

const MemberItem = memo(function MemberItem({
    member,
    isOwner,
    isServerOwner,
    currentUserId,
    isFriend,
    canKickAsRole,
    canBanAsRole,
    canTimeoutAsRole,
    canManageRoles,
    myRolePosition,
    interactive,
    onProfile,
    onContextMenu,
}: MemberItemProps) {
    const status = (m: { status?: string | null }) => (m.status || 'offline').toLowerCase()
    const isOnline = status(member) === 'online' || status(member) === 'dnd'
    const statusLabel = (s: string) => ({ online: t('Online'), dnd: t('Do Not Disturb'), offline: t('Offline') })[s] ?? s
    const getInitial = (name: string) => name.charAt(0).toUpperCase()
    const readableTextColor = useReadableTextColor()
    // The row is memoized, so it redraws itself when the timeout ends instead of keeping the badge.
    useTimeoutExpiryRerender(member.timed_out_until)
    const timedOutLabel = timeoutLabel(member.timed_out_until)
    const statusText = useStatusMessageText(member.status_message)
    const roleColor = member.role_color ?? (isServerOwner ? '#f97316' : undefined) // fox-like orange for owner when no role color
    const hasColor = !!roleColor
    // Role/owner color or default. Offline = blended toward the muted tone, still readable on the theme.
    const displayColor = readableTextColor(roleColor, { dimmed: !isOnline })
    const nameClass = hasColor
        ? (isOnline ? 'member-name' : 'member-name member-name--offline')
        : (isOnline ? 'member-name' : 'member-name member-name--default-offline')

    const canManageOwnerSelf = isOwner && member.user_id === currentUserId
    const canManageNonOwnerTarget = !isServerOwner && (isOwner || canManageRoles)
    const canEditRoles = canManageOwnerSelf || canManageNonOwnerTarget
    // Same rule as the server: moderation needs a strictly higher role than the target.
    const outranksTarget = myRolePosition < (member.highest_role_position ?? Number.MAX_SAFE_INTEGER)
    const canAddFriend = member.user_id !== currentUserId && !isFriend
    const canSendDm = member.user_id !== currentUserId
    const canKick =
        canKickAsRole &&
        !isServerOwner &&
        member.user_id !== currentUserId &&
        outranksTarget
    const canBan =
        canBanAsRole &&
        !isServerOwner &&
        member.user_id !== currentUserId &&
        outranksTarget
    const canTimeout =
        canTimeoutAsRole &&
        !isServerOwner &&
        member.user_id !== currentUserId &&
        outranksTarget
    const canReport = member.user_id !== currentUserId
    const showContextMenu = interactive

    return (
        <div
            className={`member-item ${showContextMenu ? 'is-contextable' : ''}`}
            role={showContextMenu ? 'button' : undefined}
            tabIndex={showContextMenu ? 0 : undefined}
            aria-label={showContextMenu ? t('View profile for {{username}}', { username: member.username }) : undefined}
            onClick={() => { if (interactive) onProfile(member, isServerOwner) }}
            onContextMenu={(e) => {
                if (!showContextMenu) return
                e.preventDefault()
                onContextMenu({ x: e.clientX, y: e.clientY }, e.currentTarget, false, member, canEditRoles, canAddFriend, canSendDm, canTimeout, canKick, canBan, canReport)
            }}
            onKeyDown={(e) => {
                if (!showContextMenu || (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey))) return
                e.preventDefault()
                if (e.key === 'Enter' || e.key === ' ') {
                    onProfile(member, isServerOwner)
                    return
                }
                const rect = e.currentTarget.getBoundingClientRect()
                onContextMenu({ x: rect.left, y: rect.bottom }, e.currentTarget, true, member, canEditRoles, canAddFriend, canSendDm, canTimeout, canKick, canBan, canReport)
            }}
        >
            <div className={`member-avatar avatar-status-${status(member) as StatusValue}`} title={statusLabel(member.status || 'offline')}>
                {member.avatar_url ? (
                    <AvatarImage url={member.avatar_url} playOnHoverOf=".member-item" className="member-avatar-image" />
                ) : (
                    getInitial(member.username)
                )}
            </div>
            <span
                className={nameClass}
                title={member.username}
                style={displayColor ? { color: displayColor } : undefined}
            >
                {member.username}
                {isServerOwner && (
                    <span className="member-owner-badge" title={t('Server owner')} aria-label={t('Server owner')}>
                        {' 🦊'}
                    </span>
                )}
                {timedOutLabel && (
                    <span className="member-timeout-badge" role="img" title={timedOutLabel} aria-label={timedOutLabel}>
                        <Clock size={12} aria-hidden="true" />
                    </span>
                )}
                {statusText && <span className="member-status-message" title={statusText}>{statusText}</span>}
            </span>
        </div>
    )
})

export default function MemberSidebar({
    canKickMembers,
    canBanMembers,
    canTimeoutMembers,
    canMuteMembers = false,
    canDeafenMembers = false,
    onReportMember,
    variant = 'sidebar',
    interactive = true,
    collapsed = false,
}: {
    canKickMembers: boolean
    canBanMembers: boolean
    canTimeoutMembers: boolean
    /** Server-level voice moderation, used to lift a stored server mute or deafen. */
    canMuteMembers?: boolean
    canDeafenMembers?: boolean
    onReportMember?: (member: { user_id: string; username: string }) => void
    variant?: 'sidebar' | 'sheet'
    interactive?: boolean
    /** Hidden but kept mounted so member data stays loaded while the panel is closed. */
    collapsed?: boolean
}) {
    const { user, token } = useAuthStore()
    const navigate = useNavigate()
    const {
        servers,
        activeServerId,
        activeChannelId,
        channels,
        members,
        setMembers,
        friends,
        setFriends,
        setDmChannelIds,
        setDmChannels,
        setActiveDmChannelId,
        clearDmUnread,
    } = useAppStore(
        useShallow((s) => ({
            servers: s.servers,
            activeServerId: s.activeServerId,
            activeChannelId: s.activeChannelId,
            channels: s.channels,
            members: s.members,
            setMembers: s.setMembers,
            friends: s.friends,
            setFriends: s.setFriends,
            setDmChannelIds: s.setDmChannelIds,
            setDmChannels: s.setDmChannels,
            setActiveDmChannelId: s.setActiveDmChannelId,
            clearDmUnread: s.clearDmUnread,
        }))
    )
    const pushToast = useToastStore((s) => s.pushToast)
    const subscribeWs = useSocketStore((s) => s.subscribe)
    const activeServer = servers.find((s) => s.id === activeServerId)
    const activeChannel = useMemo(
        () => (activeChannelId ? channels.find((c) => c.id === activeChannelId) ?? null : null),
        [activeChannelId, channels],
    )
    const [channelMembersById, setChannelMembersById] = useState<Record<string, MemberItemProps['member'][]>>({})
    const [channelScopeRefreshVersion, setChannelScopeRefreshVersion] = useState(0)
    // Kept with its server, so another server starts with an empty box.
    const [search, setSearch] = useState<{ serverId: string | null; text: string }>({ serverId: null, text: '' })
    const searchText = search.serverId === activeServerId ? search.text : ''
    const searchInputRef = useRef<HTMLInputElement>(null)
    const [contextMenu, setContextMenu] = useState<{
        member: MemberItemProps['member']
        isServerOwner: boolean
        userId: string
        username: string
        role: string
        x: number
        y: number
        trigger: HTMLElement
        horizontalBoundary: HTMLElement | null
        canEditRoles: boolean
        canAddFriend: boolean
        canSendDm: boolean
        canTimeout: boolean
        canKick: boolean
        canBan: boolean
        canReport: boolean
    } | null>(null)
    const [roleEditor, setRoleEditor] = useState<{
        userId: string
        username: string
        loading: boolean
        saving: boolean
        roles: ServerRole[]
        selectedRoleIds: string[]
    } | null>(null)
    const [kickConfirm, setKickConfirm] = useState<{ userId: string; username: string; reason: string } | null>(null)
    const [banConfirm, setBanConfirm] = useState<{ userId: string; username: string; reason: string } | null>(null)
    const [timeoutConfirm, setTimeoutConfirm] = useState<{ userId: string; username: string; durationMinutes: number; reason: string } | null>(null)
    const [profileCard, setProfileCard] = useState<{
        member: MemberItemProps['member']
        isServerOwner: boolean
        focusNote?: boolean
    } | null>(null)
    const { ref: menuRef, style: menuStyle } = useViewportMenu(contextMenu)
    const menuTriggerRef = useRef<HTMLElement | null>(null)
    const menuKeyboardRef = useRef(false)

    const isOwner = !!(user && activeServer && activeServer.owner_id === user.id)
    const myRolePosition = isOwner
        ? -1
        : members.find((m) => m.user_id === user?.id)?.highest_role_position ?? Number.MAX_SAFE_INTEGER
    const canKickAsRole = isOwner || canKickMembers
    const canBanAsRole = isOwner || canBanMembers
    const canTimeoutAsRole = isOwner || canTimeoutMembers
    const canMuteAsRole = isOwner || canMuteMembers
    const canDeafenAsRole = isOwner || canDeafenMembers

    useEffect(() => {
        return subscribeWs((payload: unknown) => {
            if (!activeServerId || !activeChannelId || !activeChannel || activeChannel.channel_type !== 'text') return
            const evt = payload as { type?: string; data?: { server_id?: string } }
            const sid = evt?.data?.server_id
            if (!sid || sid !== activeServerId) return
            if (
                evt.type === 'ServerChannelsUpdated' ||
                evt.type === 'ServerRolesUpdated' ||
                evt.type === 'MemberRoleUpdated' ||
                evt.type === 'MemberJoined' ||
                evt.type === 'MemberLeft'
            ) {
                setChannelScopeRefreshVersion((v) => v + 1)
            }
        })
    }, [activeChannel, activeChannelId, activeServerId, subscribeWs])

    useEffect(() => {
        if (!activeServerId || !activeChannelId) return
        if (!activeChannel || activeChannel.channel_type !== 'text') return

        let active = true
        serverApi
            .channelMembers(activeServerId, activeChannelId, token)
            .then((rows) => {
                if (!active) return
                setChannelMembersById((prev) => ({
                    ...prev,
                    [activeChannelId]: rows,
                }))
            })
            .catch(() => {
                // Keep fallback rendering from full server member list.
            })

        return () => {
            active = false
        }
    }, [activeChannel, activeChannelId, activeServerId, channelScopeRefreshVersion, token])

    useEffect(() => {
        if (!contextMenu && !profileCard) return
        const close = (event: Event) => {
            if (event.target instanceof Node && menuRef.current?.contains(event.target)) return
            setContextMenu(null)
        }
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return
            setContextMenu(null)
            setProfileCard(null)
            if (contextMenu) menuTriggerRef.current?.focus()
        }
        if (contextMenu) window.addEventListener('click', close)
        window.addEventListener('keydown', onKeyDown)
        window.addEventListener('scroll', close, true)
        return () => {
            window.removeEventListener('click', close)
            window.removeEventListener('keydown', onKeyDown)
            window.removeEventListener('scroll', close, true)
        }
    }, [contextMenu, profileCard, menuRef])

    useEffect(() => {
        if (!contextMenu) return
        if (menuKeyboardRef.current) menuRef.current?.querySelector<HTMLButtonElement>('button')?.focus()
        const trigger = menuTriggerRef.current
        const restoreFocus = menuKeyboardRef.current
        return () => {
            if (restoreFocus) queueMicrotask(() => {
                if (document.activeElement === document.body && trigger?.isConnected) trigger.focus()
            })
        }
    }, [contextMenu, menuRef])

    // Role assignment is owner-only (enforced by the server as well).
    const canManageRoles = isOwner

    const patchScopedMembers = useCallback(
        (userId: string, patch: Partial<MemberItemProps['member']>) => {
            if (!userId) return
            setChannelMembersById((prev) => {
                let changed = false
                const next: Record<string, MemberItemProps['member'][]> = {}
                for (const [channelId, scopedMembers] of Object.entries(prev)) {
                    let scopedChanged = false
                    const patched = scopedMembers.map((member) => {
                        if (member.user_id !== userId) return member
                        scopedChanged = true
                        changed = true
                        return { ...member, ...patch }
                    })
                    next[channelId] = scopedChanged ? patched : scopedMembers
                }
                return changed ? next : prev
            })
            setProfileCard((prev) =>
                prev && prev.member.user_id === userId
                    ? { ...prev, member: { ...prev.member, ...patch } }
                    : prev,
            )
        },
        [],
    )

    const openProfile = useCallback((member: MemberItemProps['member'], isServerOwner: boolean, focusNote = false) => {
        setProfileCard({ member, isServerOwner, focusNote })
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
        return subscribeWs((payload: unknown) => {
            const evt = payload as {
                type?: string
                data?: {
                    user_id?: string
                    status?: string
                    status_message?: StatusMessage | null
                    user?: { id?: string; username?: string; avatar_url?: string | null; banner_url?: string | null; status?: string; status_message?: StatusMessage | null }
                }
            }

            if (evt?.type === 'PresenceUpdate') {
                const userId = evt.data?.user_id
                const status = evt.data?.status
                if (!userId || !status) return
                patchScopedMembers(userId, { status, status_message: evt.data?.status_message ?? null })
                return
            }

            if (evt?.type === 'UserUpdated') {
                const updated = evt.data?.user
                const userId = updated?.id
                if (!userId) return
                const patch: Partial<MemberItemProps['member']> = {}
                if (typeof updated.username === 'string') patch.username = updated.username
                if ('avatar_url' in (updated ?? {})) patch.avatar_url = updated.avatar_url ?? null
                if ('banner_url' in (updated ?? {})) patch.banner_url = updated.banner_url ?? null
                if (typeof updated.status === 'string') patch.status = updated.status
                if ('status_message' in (updated ?? {})) patch.status_message = updated.status_message ?? null
                if (Object.keys(patch).length === 0) return
                patchScopedMembers(userId, patch)
            }
        })
    }, [patchScopedMembers, subscribeWs])

    const openRoleEditor = useCallback(
        async (memberUserId: string, username: string) => {
            if (!user || !activeServerId || !canManageRoles) return
            setRoleEditor({
                userId: memberUserId,
                username,
                loading: true,
                saving: false,
                roles: [],
                selectedRoleIds: [],
            })
            try {
                const [roles, memberRoleIds] = await Promise.all([
                    serverApi.listRoles(activeServerId, token),
                    serverApi.listMemberRoles(activeServerId, memberUserId, token),
                ])
                setRoleEditor((prev) =>
                    prev && prev.userId === memberUserId
                        ? {
                              ...prev,
                              loading: false,
                              roles,
                              selectedRoleIds: memberRoleIds,
                          }
                        : prev,
                )
            } catch (e) {
                console.error('Failed to load member roles', e)
                setRoleEditor((prev) =>
                    prev
                        ? {
                              ...prev,
                              loading: false,
                          }
                        : prev,
                )
            }
        },
        [activeServerId, canManageRoles, token, user],
    )

    const handleAddFriend = useCallback(
        async (username: string) => {
            if (!user) return
            try {
                await friendApi.sendRequest(username, token)
                const list = await friendApi.list(token)
                setFriends(list)
            } catch (e) {
                pushToast({
                    level: 'error',
                    title: t('Add friend failed'),
                    message: e instanceof Error ? e.message : t('Could not send friend request.'),
                })
            }
        },
        [pushToast, setFriends, token, user],
    )

    const handleSendDm = useCallback(
        async (memberUserId: string, username: string) => {
            if (!user || memberUserId === user.id) return
            setContextMenu(null)
            try {
                const channel = await dmApi.getOrCreateChannel(memberUserId, token)
                const currentChannels = useAppStore.getState().dmChannels
                const nextChannels = [
                    channel,
                    ...currentChannels.filter((entry) => entry.id !== channel.id),
                ]
                setDmChannels(nextChannels)
                setDmChannelIds(nextChannels.map((entry) => entry.id))
                setActiveDmChannelId(channel.id)
                clearDmUnread(channel.id)
                setPersistedSocialView('dm')
                navigate(ROUTES.dm)
            } catch (e) {
                pushToast({
                    level: 'error',
                    title: t('DM unavailable'),
                    message: e instanceof Error ? e.message : t('Could not start a DM with {{username}}.', { username }),
                })
            }
        },
        [clearDmUnread, navigate, pushToast, setActiveDmChannelId, setDmChannelIds, setDmChannels, token, user],
    )

    const handleKick = useCallback(
        async (memberUserId: string, reason: string) => {
            if (!activeServerId) return
            setKickConfirm(null)
            try {
                await serverApi.kickMember(activeServerId, memberUserId, token, reason.trim() || undefined)
                const detail = await serverApi.get(activeServerId, token)
                setMembers(detail.members)
            } catch (e) {
                pushToast({
                    level: 'error',
                    title: t('Kick failed'),
                    message: e instanceof Error ? e.message : t('Could not kick member.'),
                })
            }
        },
        [activeServerId, pushToast, setMembers, token],
    )

    const handleBan = useCallback(
        async (memberUserId: string, reason: string) => {
            if (!activeServerId) return
            setBanConfirm(null)
            try {
                await serverApi.banMember(activeServerId, memberUserId, token, reason.trim() || undefined)
                const detail = await serverApi.get(activeServerId, token)
                setMembers(detail.members)
            } catch (e) {
                pushToast({
                    level: 'error',
                    title: t('Ban failed'),
                    message: e instanceof Error ? e.message : t('Could not ban member.'),
                })
            }
        },
        [activeServerId, pushToast, setMembers, token],
    )

    const handleTimeout = useCallback(
        async (target: { userId: string; durationMinutes: number; reason: string }) => {
            if (!activeServerId) return
            try {
                await serverApi.timeoutMember(activeServerId, target.userId, token, {
                    duration_minutes: target.durationMinutes,
                    reason: target.reason.trim() || null,
                })
                pushToast({
                    level: 'info',
                    title: t('Member timed out'),
                    message: t('They cannot send messages or join voice until the timeout expires.'),
                })
                setTimeoutConfirm(null)
            } catch (e) {
                pushToast({
                    level: 'error',
                    title: t('Timeout failed'),
                    message: e instanceof Error ? e.message : t('Could not timeout member.'),
                })
            }
        },
        [activeServerId, pushToast, token],
    )

    // Members already timed out get "Remove timeout" in their menu instead of a second timeout.
    const handleClearTimeout = useCallback(
        async (userId: string) => {
            if (!activeServerId) return
            try {
                await serverApi.clearMemberTimeout(activeServerId, userId, token)
                pushToast({
                    level: 'info',
                    title: t('Timeout removed'),
                    message: t('They can send messages again.'),
                })
            } catch (e) {
                pushToast({
                    level: 'error',
                    title: t('Could not remove timeout'),
                    message: e instanceof Error ? e.message : t('Could not remove the timeout.'),
                })
            }
        },
        [activeServerId, pushToast, token],
    )

    // A server mute or deafen stays on the membership after the member leaves voice; this lifts it.
    const handleClearVoiceRestriction = useCallback(
        async (userId: string, clear: { muted: boolean; deafened: boolean }) => {
            if (!activeServerId) return
            try {
                const next = await serverApi.clearMemberVoiceModeration(activeServerId, userId, clear, token)
                setMembers(useAppStore.getState().members.map((member) => (
                    member.user_id === userId ? { ...member, ...next } : member
                )))
                pushToast({ level: 'info', title: t('Voice restriction removed'), message: t('They can speak and hear in voice again.') })
            } catch (e) {
                pushToast({
                    level: 'error',
                    title: t('Could not remove the voice restriction'),
                    message: e instanceof Error ? e.message : t('Try again.'),
                })
            }
        },
        [activeServerId, pushToast, setMembers, token],
    )

    const handleContextMenu = useCallback((
        position: { x: number; y: number },
        trigger: HTMLElement,
        fromKeyboard: boolean,
        member: MemberItemProps['member'],
        canEditRoles: boolean,
        canAddFriend: boolean,
        canSendDm: boolean,
        canTimeout: boolean,
        canKick: boolean,
        canBan: boolean,
        canReport: boolean
    ) => {
        menuTriggerRef.current = trigger
        menuKeyboardRef.current = fromKeyboard
        setProfileCard(null)
        setContextMenu({
            member,
            isServerOwner: member.user_id === activeServer?.owner_id,
            userId: member.user_id,
            username: member.username,
            role: member.role,
            x: trigger.getBoundingClientRect().left,
            y: position.y,
            trigger,
            horizontalBoundary: trigger.closest<HTMLElement>('.member-sidebar'),
            canEditRoles,
            canAddFriend,
            canSendDm,
            canTimeout,
            canKick,
            canBan,
            canReport,
        })
    }, [activeServer])

    if (!activeServer) return null

    const membersForSidebar =
        activeChannel && activeChannel.channel_type === 'text' && activeChannelId
            ? withLiveMemberState(channelMembersById[activeChannelId] ?? members, members)
            : members
    const searchable = membersForSidebar.length > SEARCH_MIN_MEMBERS
    const searchTerm = searchable ? foldSearchText(searchText.trim()) : ''
    const memberGroups = groupMembersForSidebar(
        searchTerm ? membersForSidebar.filter((member) => foldSearchText(member.username).includes(searchTerm)) : membersForSidebar,
        activeServer.owner_id,
    )
    const friendUsernames = new Set(friends.map((f) => f.username.toLowerCase()))

    return (
        <div className={`member-sidebar ${variant === 'sheet' ? 'member-sidebar--sheet' : ''}${collapsed ? ' member-sidebar--collapsed' : ''}`}>
            {searchable && (
                <div className="member-search" role="search">
                    <div className="member-search__field">
                        <Search size={15} aria-hidden="true" />
                        <input
                            ref={searchInputRef}
                            type="search"
                            value={searchText}
                            maxLength={32}
                            autoComplete="off"
                            placeholder={t('Search members')}
                            aria-label={t('Search members')}
                            onChange={(event) => setSearch({ serverId: activeServerId, text: event.target.value })}
                            onKeyDown={(event) => {
                                if (event.key !== 'Escape' || !searchText) return
                                // The first Escape clears the box; the next one closes the phone sheet.
                                event.preventDefault()
                                event.stopPropagation()
                                setSearch({ serverId: activeServerId, text: '' })
                            }}
                        />
                        {searchText && (
                            <button
                                type="button"
                                className="member-search__clear"
                                aria-label={t('Clear search')}
                                title={t('Clear search')}
                                onClick={() => {
                                    setSearch({ serverId: activeServerId, text: '' })
                                    searchInputRef.current?.focus()
                                }}
                            >
                                <X size={14} aria-hidden="true" />
                            </button>
                        )}
                    </div>
                </div>
            )}
            {searchTerm && memberGroups.length === 0 && (
                <p className="member-search__empty" role="status">{t('No members found.')}</p>
            )}
            {memberGroups.map((group) => (
                <section key={group.key} className="member-group" aria-label={`${group.label} — ${group.members.length}`}>
                    <div className="member-category">
                        {group.label} — {group.members.length}
                    </div>
                    {group.members.map((member) => (
                        <MemberItem
                            key={member.user_id}
                            member={member}
                            isOwner={isOwner}
                            isServerOwner={activeServer.owner_id === member.user_id}
                            currentUserId={user?.id}
                            isFriend={friendUsernames.has(member.username.toLowerCase())}
                            canKickAsRole={canKickAsRole}
                            canBanAsRole={canBanAsRole}
                            canTimeoutAsRole={canTimeoutAsRole}
                            canManageRoles={canManageRoles}
                            myRolePosition={myRolePosition}
                            interactive={interactive}
                            onProfile={openProfile}
                            onContextMenu={handleContextMenu}
                        />
                    ))}
                </section>
            ))}

            {contextMenu && createPortal(
                <div
                    ref={menuRef}
                    className="server-context-menu member-context-menu"
                    role="menu"
                    aria-label={t('Actions for {{username}}', { username: contextMenu.username })}
                    style={menuStyle}
                    onKeyDown={handleMenuKeyboardNavigation}
                    onClick={(e) => e.stopPropagation()}
                >
                    <button
                        type="button"
                        className="server-context-menu-item"
                        role="menuitem"
                        onClick={() => {
                            openProfile(contextMenu.member, contextMenu.isServerOwner)
                            setContextMenu(null)
                        }}
                    >
                        {t('View profile (@{{username}})', { username: contextMenu.username })}
                    </button>
                    {contextMenu.member.user_id !== user?.id && (
                        <button
                            type="button"
                            className="server-context-menu-item"
                            role="menuitem"
                            onClick={() => {
                                openProfile(contextMenu.member, contextMenu.isServerOwner, true)
                                setContextMenu(null)
                            }}
                        >
                            {t('Add note')}
                        </button>
                    )}
                    {contextMenu.canAddFriend && (
                        <button
                            type="button"
                            className="server-context-menu-item"
                            role="menuitem"
                            onClick={() => {
                                void handleAddFriend(contextMenu.username)
                                setContextMenu(null)
                            }}
                        >
                            {t('Add Friend')}
                        </button>
                    )}
                    {contextMenu.canSendDm && (
                        <button
                            type="button"
                            className="server-context-menu-item"
                            role="menuitem"
                            onClick={() => {
                                void handleSendDm(contextMenu.userId, contextMenu.username)
                            }}
                        >
                            {t('Send DM')}
                        </button>
                    )}
                    {contextMenu.canEditRoles && (
                        <button
                            type="button"
                            className="server-context-menu-item"
                            role="menuitem"
                            onClick={() => {
                                void openRoleEditor(contextMenu.userId, contextMenu.username)
                                setContextMenu(null)
                            }}
                        >
                            {t('Manage roles')}
                        </button>
                    )}
                    {contextMenu.canReport && onReportMember && (
                        <button
                            type="button"
                            className="server-context-menu-item"
                            role="menuitem"
                            onClick={() => {
                                onReportMember({ user_id: contextMenu.userId, username: contextMenu.username })
                                setContextMenu(null)
                            }}
                        >
                            {t('Report user')}
                        </button>
                    )}
                    {contextMenu.canTimeout && activeTimeoutUntil(contextMenu.member.timed_out_until) && (
                        <button
                            type="button"
                            className="server-context-menu-item"
                            role="menuitem"
                            onClick={() => {
                                const userId = contextMenu.userId
                                setContextMenu(null)
                                void handleClearTimeout(userId)
                            }}
                        >
                            {t('Remove timeout')}
                        </button>
                    )}
                    {contextMenu.canTimeout && !activeTimeoutUntil(contextMenu.member.timed_out_until) && (
                        <button
                            type="button"
                            className="server-context-menu-item danger"
                            role="menuitem"
                            onClick={() => {
                                setTimeoutConfirm({
                                    userId: contextMenu.userId,
                                    username: contextMenu.username,
                                    durationMinutes: 60,
                                    reason: '',
                                })
                                setContextMenu(null)
                            }}
                        >
                            {t('Timeout user')}
                        </button>
                    )}
                    {(() => {
                        const clearMuted = canMuteAsRole && !!contextMenu.member.voice_server_muted
                        const clearDeafened = canDeafenAsRole && !!contextMenu.member.voice_server_deafened
                        if (!clearMuted && !clearDeafened) return null
                        const label = clearMuted && clearDeafened
                            ? t('Remove server mute and deafen')
                            : clearMuted ? t('Remove server mute') : t('Remove server deafen')
                        return (
                            <button
                                type="button"
                                className="server-context-menu-item"
                                role="menuitem"
                                onClick={() => {
                                    const userId = contextMenu.userId
                                    setContextMenu(null)
                                    void handleClearVoiceRestriction(userId, { muted: clearMuted, deafened: clearDeafened })
                                }}
                            >
                                {label}
                            </button>
                        )
                    })()}
                    {contextMenu.canKick && (
                        <button
                            type="button"
                            className="server-context-menu-item danger"
                            role="menuitem"
                            onClick={() => {
                                setKickConfirm({ userId: contextMenu.userId, username: contextMenu.username, reason: '' })
                                setContextMenu(null)
                            }}
                        >
                            {t('Kick user')}
                        </button>
                    )}
                    {contextMenu.canBan && (
                        <button
                            type="button"
                            className="server-context-menu-item danger"
                            role="menuitem"
                            onClick={() => {
                                setBanConfirm({ userId: contextMenu.userId, username: contextMenu.username, reason: '' })
                                setContextMenu(null)
                            }}
                        >
                            {t('Ban user')}
                        </button>
                    )}
                </div>, document.body,
            )}

            {profileCard && createPortal(
                <MemberProfileDialog
                    member={profileCard.member}
                    isServerOwner={profileCard.isServerOwner}
                    focusNote={profileCard.focusNote}
                    onClose={() => {
                        setProfileCard(null)
                        if (menuKeyboardRef.current) queueMicrotask(() => menuTriggerRef.current?.focus())
                    }}
                    actions={profileCard.member.user_id === user?.id ? undefined : {
                        canSendDm: true,
                        canAddFriend: !friendUsernames.has(profileCard.member.username.toLowerCase()),
                        onSendDm: () => {
                            void handleSendDm(profileCard.member.user_id, profileCard.member.username)
                            setProfileCard(null)
                        },
                        onAddFriend: () => {
                            void handleAddFriend(profileCard.member.username)
                            setProfileCard(null)
                        },
                    }}
                />, document.body,
            )}

            {roleEditor && (
                <div className="modal-overlay" onClick={() => setRoleEditor(null)}>
                    <ModalSurface
                        name={t('Manage roles for {{username}}', { username: roleEditor.username })}
                        className="modal"
                        style={{ maxWidth: 380 }}
                        onClick={(e) => e.stopPropagation()}
                        onEscape={() => setRoleEditor(null)}
                        returnFocusRef={menuTriggerRef}
                    >
                        <h2>{t('Manage roles')}</h2>
                        <p style={{ marginBottom: 12, color: 'var(--text-secondary)', fontSize: 13 }}>
                            {roleEditor.username}
                        </p>
                        {roleEditor.loading ? (
                            <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>{t('Loading roles…')}</div>
                        ) : roleEditor.roles.length === 0 ? (
                            <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                                {t('No roles in this server yet. Create roles in Server Settings > Roles.')}
                            </div>
                        ) : (
                            <div
                                style={{
                                    display: 'grid',
                                    gridTemplateColumns: '1fr',
                                    gap: 6,
                                    marginBottom: 16,
                                }}
                            >
                                {roleEditor.roles.map((role) => {
                                    const checked = roleEditor.selectedRoleIds.includes(role.id)
                                    return (
                                        <label
                                            key={role.id}
                                            style={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: 6,
                                                fontSize: 13,
                                            }}
                                        >
                                            <input
                                                type="checkbox"
                                                checked={checked}
                                                onChange={(e) => {
                                                    const isChecked = e.target.checked
                                                    setRoleEditor((prev) =>
                                                        prev
                                                            ? {
                                                                  ...prev,
                                                                  selectedRoleIds: isChecked
                                                                      ? [...prev.selectedRoleIds, role.id]
                                                                      : prev.selectedRoleIds.filter((id) => id !== role.id),
                                                              }
                                                            : prev,
                                                    )
                                                }}
                                            />
                                            <span>{role.name}</span>
                                        </label>
                                    )
                                })}
                            </div>
                        )}
                        <div className="modal-actions">
                            <button
                                type="button"
                                className="btn btn-secondary"
                                onClick={() => setRoleEditor(null)}
                            >
                                {t('Cancel')}
                            </button>
                            <button
                                type="button"
                                className="btn member-role-save-btn"
                                disabled={roleEditor.loading || roleEditor.saving}
                                onClick={async () => {
                                    if (!activeServerId || !user) return
                                    setRoleEditor((prev) => (prev ? { ...prev, saving: true } : prev))
                                    try {
                                        await serverApi.updateMemberRoles(
                                            activeServerId,
                                            roleEditor.userId,
                                            roleEditor.selectedRoleIds,
                                            token,
                                        )
                                        const detail = await serverApi.get(activeServerId, token)
                                        setMembers(detail.members)
                                        setRoleEditor(null)
                                    } catch (e) {
                                        console.error('Failed to update member roles', e)
                                        setRoleEditor((prev) => (prev ? { ...prev, saving: false } : prev))
                                    }
                                }}
                            >
                                {t('Save')}
                            </button>
                        </div>
                    </ModalSurface>
                </div>
            )}

            {kickConfirm && (
                <div className="modal-overlay" onClick={() => setKickConfirm(null)}>
                    <ModalSurface name={t('Kick member')} className="modal confirm-modal" onClick={(e) => e.stopPropagation()} onEscape={() => setKickConfirm(null)} returnFocusRef={menuTriggerRef}>
                        <h2>{t('Kick member')}</h2>
                        <p style={{ marginBottom: 16, color: 'var(--text-secondary)' }}>
                            {tRich('Kick {{name}}? They will be removed from the server.', { name: <strong>{kickConfirm.username}</strong> })}
                        </p>
                        <div className="form-group">
                            <label htmlFor="member-kick-reason">{t('Reason')}</label>
                            <AutoGrowTextarea
                                id="member-kick-reason"
                                value={kickConfirm.reason}
                                maxLength={500}
                                rows={3}
                                onChange={(e) => setKickConfirm((prev) => prev ? { ...prev, reason: e.target.value } : prev)}
                                placeholder={t('Optional moderation note')}
                            />
                        </div>
                        <div className="modal-actions">
                            <button type="button" className="btn btn-secondary" onClick={() => setKickConfirm(null)}>
                                {t('Cancel')}
                            </button>
                            <button
                                type="button"
                                className="btn btn-danger"
                                onClick={() => void handleKick(kickConfirm.userId, kickConfirm.reason)}
                            >
                                {t('Kick user')}
                            </button>
                        </div>
                    </ModalSurface>
                </div>
            )}
            {banConfirm && (
                <div className="modal-overlay" onClick={() => setBanConfirm(null)}>
                    <ModalSurface name={t('Ban member')} className="modal confirm-modal" onClick={(e) => e.stopPropagation()} onEscape={() => setBanConfirm(null)} returnFocusRef={menuTriggerRef}>
                        <h2>{t('Ban member')}</h2>
                        <p style={{ marginBottom: 16, color: 'var(--text-secondary)' }}>
                            {tRich('Ban {{name}}? They will be removed and blocked from rejoining.', { name: <strong>{banConfirm.username}</strong> })}
                        </p>
                        <div className="form-group">
                            <label htmlFor="member-ban-reason">{t('Reason')}</label>
                            <AutoGrowTextarea
                                id="member-ban-reason"
                                value={banConfirm.reason}
                                maxLength={500}
                                rows={3}
                                onChange={(e) => setBanConfirm((prev) => prev ? { ...prev, reason: e.target.value } : prev)}
                                placeholder={t('Optional moderation note')}
                            />
                        </div>
                        <div className="modal-actions">
                            <button type="button" className="btn btn-secondary" onClick={() => setBanConfirm(null)}>
                                {t('Cancel')}
                            </button>
                            <button
                                type="button"
                                className="btn btn-danger"
                                onClick={() => void handleBan(banConfirm.userId, banConfirm.reason)}
                            >
                                {t('Ban user')}
                            </button>
                        </div>
                    </ModalSurface>
                </div>
            )}
            {timeoutConfirm && (
                <div className="modal-overlay" onClick={() => setTimeoutConfirm(null)}>
                    <ModalSurface name={t('Timeout member')} className="modal confirm-modal" onClick={(e) => e.stopPropagation()} onEscape={() => setTimeoutConfirm(null)} returnFocusRef={menuTriggerRef}>
                        <h2>{t('Timeout member')}</h2>
                        <p style={{ marginBottom: 16, color: 'var(--text-secondary)' }}>
                            {tRich('Timeout {{name}} from sending messages and talking in voice. If they are in a voice channel, they are disconnected.', { name: <strong>{timeoutConfirm.username}</strong> })}
                        </p>
                        <div className="form-group">
                            <label htmlFor="member-timeout-duration">{t('Duration')}</label>
                            <select
                                id="member-timeout-duration"
                                value={timeoutConfirm.durationMinutes}
                                onChange={(e) => setTimeoutConfirm((prev) => prev ? { ...prev, durationMinutes: Number(e.target.value) } : prev)}
                            >
                                <option value={5}>{t('5 minutes')}</option>
                                <option value={60}>{t('1 hour')}</option>
                                <option value={1440}>{t('24 hours')}</option>
                                <option value={10080}>{t('7 days')}</option>
                            </select>
                        </div>
                        <div className="form-group">
                            <label htmlFor="member-timeout-reason">{t('Reason')}</label>
                            <AutoGrowTextarea
                                id="member-timeout-reason"
                                value={timeoutConfirm.reason}
                                maxLength={500}
                                rows={3}
                                onChange={(e) => setTimeoutConfirm((prev) => prev ? { ...prev, reason: e.target.value } : prev)}
                                placeholder={t('Optional moderation note')}
                            />
                        </div>
                        <div className="modal-actions">
                            <button type="button" className="btn btn-secondary" onClick={() => setTimeoutConfirm(null)}>
                                {t('Cancel')}
                            </button>
                            <button
                                type="button"
                                className="btn btn-danger"
                                onClick={() => void handleTimeout(timeoutConfirm)}
                            >
                                {t('Timeout user')}
                            </button>
                        </div>
                    </ModalSurface>
                </div>
            )}

        </div>
    )
}
