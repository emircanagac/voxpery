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
