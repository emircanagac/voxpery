import { t } from '../i18n'
import type { MemberInfo } from '../api'

/**
 * In a text channel the member list shows the members who can see that channel. Those rows are
 * loaded once per channel, while timeouts, server mutes and status arrive as events on the
 * server's member list; the live fields are laid over the channel rows so the list, its badges
 * and the member menu follow them without a reload.
 */
export function withLiveMemberState<T extends Pick<MemberInfo, 'user_id'>>(
    rows: T[],
    members: MemberInfo[],
): T[] {
    if (members.length === 0) return rows
    const live = new Map(members.map((member) => [member.user_id, member]))
    return rows.map((row) => {
        const member = live.get(row.user_id)
        if (!member) return row
        return {
            ...row,
            status: member.status,
            timed_out_until: member.timed_out_until ?? null,
            voice_server_muted: member.voice_server_muted,
            voice_server_deafened: member.voice_server_deafened,
        }
    })
}

/** The viewer's own row shows the status they chose, which reaches the member list only over the realtime connection. */
export function withOwnStatus<T extends { user_id: string; status?: string | null }>(
    rows: T[],
    user: { id: string; status: string } | null,
): T[] {
    if (!user) return rows
    const status = user.status === 'invisible' ? 'offline' : user.status
    return rows.map((row) => row.user_id === user.id && row.status !== status ? { ...row, status } : row)
}

export type MemberGroup<T> = { key: string; label: string; members: T[] }

type GroupableMember = {
    user_id: string
    username: string
    status?: string | null
    roles?: string[]
    highest_role_position?: number
}

const isOnline = (member: { status?: string | null }) => {
    const status = (member.status || 'offline').toLowerCase()
    return status === 'online' || status === 'dnd'
}

/**
 * Member list sections: online members under the owner, then under their highest role in role
 * order (each role its own heading and count), then the online members without a role; everyone
 * offline stays in one "OFFLINE" section whatever their role. Names sort alphabetically inside a
 * section; empty sections are left out. Without a realtime connection nobody can be called offline.
 */
export function groupMembersForSidebar<T extends GroupableMember>(
    members: T[],
    ownerId: string | null | undefined,
    connectionLost = false,
): MemberGroup<T>[] {
    const byName = (a: T, b: T) => a.username.localeCompare(b.username, undefined, { sensitivity: 'base' })
    const owner: T[] = []
    const byRole = new Map<string, { position: number; members: T[] }>()
    const withoutRole: T[] = []
    const offline: T[] = []
    for (const member of members) {
        if (!isOnline(member)) {
            offline.push(member)
        } else if (member.user_id === ownerId) {
            owner.push(member)
        } else if (member.roles && member.roles.length > 0) {
            // `roles` comes in role order, so the first is the highest.
            const role = member.roles[0]
            const entry = byRole.get(role) ?? { position: member.highest_role_position ?? Number.MAX_SAFE_INTEGER, members: [] }
            entry.position = Math.min(entry.position, member.highest_role_position ?? Number.MAX_SAFE_INTEGER)
            entry.members.push(member)
            byRole.set(role, entry)
        } else {
            withoutRole.push(member)
        }
    }
    const groups: MemberGroup<T>[] = []
    if (owner.length > 0) groups.push({ key: 'owner', label: t('OWNER'), members: owner })
    for (const [role, entry] of [...byRole.entries()].sort((a, b) => a[1].position - b[1].position || a[0].localeCompare(b[0]))) {
        groups.push({ key: `role:${role}`, label: role.toUpperCase(), members: entry.members.sort(byName) })
    }
    if (withoutRole.length > 0) groups.push({ key: 'online', label: t('ONLINE'), members: withoutRole.sort(byName) })
    if (offline.length > 0) {
        offline.sort((a, b) => Number(b.user_id === ownerId) - Number(a.user_id === ownerId) || byName(a, b))
        groups.push({ key: 'offline', label: connectionLost ? t('STATUS UNKNOWN') : t('OFFLINE'), members: offline })
    }
    return groups
}
