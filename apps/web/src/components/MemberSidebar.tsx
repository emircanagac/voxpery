import type { StatusMessage } from '../types'
import { t } from '../i18n'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '../stores/app'
import { useAuthStore } from '../stores/auth'
import { useSocketStore } from '../stores/socket'
import { serverApi } from '../api'
import { openPersonMenu, openProfile } from '../stores/people'
import { pointerAnchor, rowAnchor } from '../menuAnchor'
import { isContextMenuKey } from '../menuKeyboardNavigation'
import type { MenuAnchor } from '../useViewportMenu'
import AvatarImage from './AvatarImage'
import { refreshOncePerBurst } from '../refreshBurst'
import { useCallback, useEffect, useMemo, useRef, useState, memo } from 'react'
import type { StatusValue } from './StatusIcon'
import type { MemberProfileMember } from './MemberProfileDialog'
import { groupMembersForSidebar, withLiveMemberState, withOwnStatus } from './memberSidebarModel'
import { useConnectionLost } from '../hooks/useConnectionLost'
import { Clock, Search, X } from 'lucide-react'
import { foldSearchText } from '../textSearch'
import { useStatusMessageText } from '../statusMessage'
import { timeoutLabel, useTimeoutExpiryRerender } from '../timeouts'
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
    isServerOwner: boolean
    interactive: boolean
    /** Nobody without a live status can be called offline then. */
    connectionLost: boolean
    onProfile: (member: MemberProfileMember) => void
    onContextMenu: (member: MemberProfileMember, anchor: MenuAnchor) => void
}

const MemberItem = memo(function MemberItem({
    member,
    isServerOwner,
    interactive,
    connectionLost,
    onProfile,
    onContextMenu,
}: MemberItemProps) {
    const status = (m: { status?: string | null }) => (m.status || 'offline').toLowerCase()
    const isOnline = status(member) === 'online' || status(member) === 'dnd'
    const statusLabel = (s: string) => ({ online: t('Online'), dnd: t('Do Not Disturb'), offline: connectionLost ? t('Status unknown') : t('Offline') })[s] ?? s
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

    const showContextMenu = interactive

    return (
        <div
            className={`member-item ${showContextMenu ? 'is-contextable' : ''}`}
            role={showContextMenu ? 'button' : undefined}
            tabIndex={showContextMenu ? 0 : undefined}
            aria-label={showContextMenu ? t('View profile for {{username}}', { username: member.username }) : undefined}
            onClick={() => { if (interactive) onProfile(member) }}
            onContextMenu={(e) => {
                if (!showContextMenu) return
                e.preventDefault()
                onContextMenu(member, pointerAnchor(e))
            }}
            onKeyDown={(e) => {
                if (!showContextMenu || (e.key !== 'Enter' && e.key !== ' ' && !isContextMenuKey(e))) return
                e.preventDefault()
                if (e.key === 'Enter' || e.key === ' ') {
                    onProfile(member)
                    return
                }
                onContextMenu(member, rowAnchor(e))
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
    variant = 'sidebar',
    interactive = true,
    collapsed = false,
}: {
    variant?: 'sidebar' | 'sheet'
    interactive?: boolean
    /** Hidden but kept mounted so member data stays loaded while the panel is closed. */
    collapsed?: boolean
}) {
    const token = useAuthStore((state) => state.token)
    const user = useAuthStore((state) => state.user)
    const connectionLost = useConnectionLost()
    const {
        servers,
        activeServerId,
        activeChannelId,
        channels,
        members,
    } = useAppStore(
        useShallow((s) => ({
            servers: s.servers,
            activeServerId: s.activeServerId,
            activeChannelId: s.activeChannelId,
            channels: s.channels,
            members: s.members,
        }))
    )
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
                refreshOncePerBurst('channel-members', () => setChannelScopeRefreshVersion((v) => v + 1))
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
        },
        [],
    )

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

    const place = useMemo(() => ({ serverId: activeServerId }), [activeServerId])
    const handleProfile = useCallback((member: MemberProfileMember) => openProfile(member, place), [place])
    const handleContextMenu = useCallback((member: MemberProfileMember, anchor: MenuAnchor) => openPersonMenu(member, place, anchor), [place])

    if (!activeServer) return null

    const membersForSidebar = withOwnStatus(
        activeChannel && activeChannel.channel_type === 'text' && activeChannelId
            ? withLiveMemberState(channelMembersById[activeChannelId] ?? members, members)
            : members,
        user,
    )
    const searchable = membersForSidebar.length > SEARCH_MIN_MEMBERS
    const searchTerm = searchable ? foldSearchText(searchText.trim()) : ''
    const memberGroups = groupMembersForSidebar(
        searchTerm ? membersForSidebar.filter((member) => foldSearchText(member.username).includes(searchTerm)) : membersForSidebar,
        activeServer.owner_id,
        connectionLost,
    )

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
                    <h3 className="member-category">
                        <span className="member-category__name">{group.label}</span>{' '}
                        <span className="friends-count">{group.members.length}</span>
                    </h3>
                    {group.members.map((member) => (
                        <MemberItem
                            key={member.user_id}
                            member={member}
                            isServerOwner={activeServer.owner_id === member.user_id}
                            interactive={interactive}
                            connectionLost={connectionLost && member.user_id !== user?.id}
                            onProfile={handleProfile}
                            onContextMenu={handleContextMenu}
                        />
                    ))}
                </section>
            ))}
        </div>
    )
}
