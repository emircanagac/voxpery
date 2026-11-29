import type { MemberInfo } from './api'
import type { MemberProfileMember } from './components/MemberProfileDialog'

/**
 * The profile card opened from a message's avatar or name. A message carries only a short author
 * record, so in a server channel the card is filled from the server's member list (live status,
 * about me, dates, roles) and refreshed from the server, like the card opened from the member list.
 */
export function messageAuthorProfile(
    author: MemberProfileMember,
    liveMember: MemberInfo | undefined,
    refreshedMember: MemberInfo | undefined,
): MemberProfileMember {
    const member = refreshedMember ?? liveMember
    if (!member) return author
    // Presence events update the store, so its status is the current one.
    return { ...author, ...member, status: liveMember?.status ?? member.status }
}
