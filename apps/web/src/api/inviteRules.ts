import { apiFetch } from './client'
import type { AuthToken, ServerRule } from './contracts'

// Separate from `serverApi`: only the invite page and the join dialog use it.
/** Rules shown before joining with an invite; the invite code grants access. */
export const listInviteRules = (inviteCode: string, token?: AuthToken) =>
    apiFetch<ServerRule[]>(`/api/servers/invite/${encodeURIComponent(inviteCode)}/rules`, { token })
