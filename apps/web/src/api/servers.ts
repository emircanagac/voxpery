import { apiFetch } from './client'
import { withCurrentMembers } from '../memberProfiles'
import type { AuditLogPage, AuditLogQuery, AuthToken, AutoModRule, AutoModTriggerType, Channel, MemberInfo, OwnershipOffer, OwnershipTransfer, RaidEventEntry, Server, ServerBanEntry, ServerBot, ServerBotWithToken, ServerDetail, ServerInvite, ServerInvitePreview, ServerInvites, ServerOnboardingGuide, ServerReportEntry, ServerRole, ServerRule, ServerTimeoutEntry, ServerVoiceRestrictionEntry, UpdateServerOnboardingGuideRequest } from './contracts'

export const serverApi = {
    getInvitePreview: (inviteCode: string) =>
        apiFetch<ServerInvitePreview>(`/api/servers/invite/${encodeURIComponent(inviteCode)}`),

    list: (token: AuthToken) =>
        apiFetch<Server[]>('/api/servers', { token }),

    // Keeps presence and profile changes that arrive while the member list loads.
    get: (serverId: string, token: AuthToken) =>
        withCurrentMembers(() => apiFetch<ServerDetail>(`/api/servers/${serverId}`, { token })),

    create: (
        server: { name: string; description?: string; icon_url?: string; client_request_id?: string },
        token: AuthToken,
    ) =>
        apiFetch<Server>('/api/servers', { method: 'POST', body: server, token }),

    update: (
        serverId: string,
        payload: { name?: string; icon_url?: string; description?: string; clear_icon?: boolean },
        token: AuthToken,
    ) =>
        apiFetch<Server>(`/api/servers/${serverId}`, { method: 'PATCH', body: payload, token }),

    /** Replaces the invite code; the old link stops working at once. */
    rotateInvite: (serverId: string, token: AuthToken) =>
        apiFetch<Server>(`/api/servers/${serverId}/invite/rotate`, { method: 'POST', token }),

    listBots: (serverId: string, token: AuthToken) =>
        apiFetch<ServerBot[]>(`/api/servers/${serverId}/bots`, { token }),

    /** Creating a bot and resetting its token are the only answers that carry the token. */
    createBot: (serverId: string, username: string, token: AuthToken) =>
        apiFetch<ServerBotWithToken>(`/api/servers/${serverId}/bots`, { method: 'POST', body: { username }, token }),

    resetBotToken: (serverId: string, botId: string, token: AuthToken) =>
        apiFetch<ServerBotWithToken>(`/api/servers/${serverId}/bots/${botId}/token`, { method: 'POST', token }),

    deleteBot: (serverId: string, botId: string, token: AuthToken) =>
        apiFetch(`/api/servers/${serverId}/bots/${botId}`, { method: 'DELETE', token }),

    invites: (serverId: string, token: AuthToken) =>
        apiFetch<ServerInvites>(`/api/servers/${serverId}/invites`, { token }),

    /** `null` stands for no expiry and no limit. */
    createInvite: (serverId: string, limits: { expires_in_minutes: number | null; max_uses: number | null }, token: AuthToken) =>
        apiFetch<ServerInvite>(`/api/servers/${serverId}/invites`, { method: 'POST', body: limits, token }),

    deleteInvite: (serverId: string, code: string, token: AuthToken) =>
        apiFetch<void>(`/api/servers/${serverId}/invites/${encodeURIComponent(code)}`, { method: 'DELETE', token }),

    join: (inviteCode: string, token: AuthToken) =>
        apiFetch<Server>('/api/servers/join', { method: 'POST', body: { invite_code: inviteCode }, token }),

    leave: (serverId: string, token: AuthToken) =>
        apiFetch<void>(`/api/servers/${serverId}/leave`, { method: 'POST', token }),

    delete: (serverId: string, token: AuthToken) =>
        apiFetch<void>(`/api/servers/${serverId}`, { method: 'DELETE', token }),

    ownershipOffers: (token: AuthToken) =>
        apiFetch<OwnershipOffer[]>('/api/servers/ownership-offers', { token }),

    ownershipTransfer: (serverId: string, token: AuthToken) =>
        apiFetch<OwnershipTransfer | null>(`/api/servers/${serverId}/ownership-transfer`, { token }),

    offerOwnership: (serverId: string, userId: string, password: string | undefined, token: AuthToken) =>
        apiFetch<OwnershipTransfer>(`/api/servers/${serverId}/ownership-transfer`, { method: 'POST', body: { user_id: userId, password }, token }),

    /** Withdrawn by the owner, or declined by the member it was made to. */
    cancelOwnershipTransfer: (serverId: string, token: AuthToken) =>
        apiFetch<void>(`/api/servers/${serverId}/ownership-transfer`, { method: 'DELETE', token }),

    acceptOwnership: (serverId: string, token: AuthToken) =>
        apiFetch<void>(`/api/servers/${serverId}/ownership-transfer/accept`, { method: 'POST', token }),

    auditLog: (serverId: string, token: AuthToken, query: AuditLogQuery = {}) => {
        const params = new URLSearchParams()
        if (query.action) params.set('action', query.action)
        if (query.actorId) params.set('actor_id', query.actorId)
        if (query.targetId) params.set('target_id', query.targetId)
        if (query.channelId) params.set('channel_id', query.channelId)
        if (query.before) params.set('before', query.before)
        if (query.limit) params.set('limit', String(query.limit))
        const suffix = params.size > 0 ? `?${params.toString()}` : ''
        return apiFetch<AuditLogPage>(`/api/servers/${serverId}/audit-log${suffix}`, { token })
    },

    listBans: (serverId: string, token: AuthToken) =>
        apiFetch<ServerBanEntry[]>(`/api/servers/${serverId}/bans`, { token }),

    listVoiceRestrictions: (serverId: string, token: AuthToken) =>
        apiFetch<ServerVoiceRestrictionEntry[]>(`/api/servers/${serverId}/voice-restrictions`, { token }),

    /** Lifts a stored server mute and/or deafen from a member who is not in voice. */
    clearMemberVoiceModeration: (
        serverId: string,
        userId: string,
        clear: { muted: boolean; deafened: boolean },
        token: AuthToken,
    ) => {
        const query = new URLSearchParams()
        if (clear.muted) query.set('muted', 'true')
        if (clear.deafened) query.set('deafened', 'true')
        return apiFetch<{ voice_server_muted: boolean; voice_server_deafened: boolean }>(
            `/api/servers/${serverId}/members/${userId}/voice-moderation?${query.toString()}`,
            { method: 'DELETE', token },
        )
    },

    listTimeouts: (serverId: string, token: AuthToken) =>
        apiFetch<ServerTimeoutEntry[]>(`/api/servers/${serverId}/timeouts`, { token }),

    listRaidEvents: (serverId: string, token: AuthToken) =>
        apiFetch<RaidEventEntry[]>(`/api/servers/${serverId}/raid-events`, { token }),

    listReports: (serverId: string, token: AuthToken) =>
        apiFetch<ServerReportEntry[]>(`/api/servers/${serverId}/reports`, { token }),

    listAutoModRules: (serverId: string, token: AuthToken) =>
        apiFetch<AutoModRule[]>(`/api/servers/${serverId}/automod-rules`, { token }),

    createAutoModRule: (
        serverId: string,
        payload: {
            name: string
            trigger_type: AutoModTriggerType
            pattern?: string | null
            mention_limit?: number | null
            enabled?: boolean
            exempt_role_ids?: string[]
            exempt_channel_ids?: string[]
        },
        token: AuthToken,
    ) =>
        apiFetch<AutoModRule>(`/api/servers/${serverId}/automod-rules`, {
            method: 'POST',
            body: payload,
            token,
        }),

    updateAutoModRule: (
        serverId: string,
        ruleId: string,
        payload: Partial<{
            name: string
            trigger_type: AutoModTriggerType
            pattern: string | null
            mention_limit: number | null
            enabled: boolean
            exempt_role_ids: string[]
            exempt_channel_ids: string[]
        }>,
        token: AuthToken,
    ) =>
        apiFetch<AutoModRule>(`/api/servers/${serverId}/automod-rules/${ruleId}`, {
            method: 'PATCH',
            body: payload,
            token,
        }),

    deleteAutoModRule: (serverId: string, ruleId: string, token: AuthToken) =>
        apiFetch<void>(`/api/servers/${serverId}/automod-rules/${ruleId}`, {
            method: 'DELETE',
            token,
        }),

    reportUser: (
        serverId: string,
        reportedUserId: string,
        reason: string,
        details: string | null,
        token: AuthToken,
    ) =>
        apiFetch<void>(`/api/servers/${serverId}/reports/user`, {
            method: 'POST',
            body: { reported_user_id: reportedUserId, reason, details },
            token,
        }),

    reportMessage: (
        serverId: string,
        messageId: string,
        reason: string,
        details: string | null,
        token: AuthToken,
    ) =>
        apiFetch<void>(`/api/servers/${serverId}/reports/message`, {
            method: 'POST',
            body: { message_id: messageId, reason, details },
            token,
        }),

    resolveReport: (serverId: string, reportId: string, token: AuthToken) =>
        apiFetch<void>(`/api/servers/${serverId}/reports/${reportId}/resolve`, {
            method: 'POST',
            token,
        }),

    unbanMember: (serverId: string, userId: string, token: AuthToken) =>
        apiFetch<void>(`/api/servers/${serverId}/bans/${userId}`, { method: 'DELETE', token }),

    channels: (serverId: string, token: AuthToken) =>
        apiFetch<Channel[]>(`/api/servers/${serverId}/channels`, { token }),
    channelMembers: (serverId: string, channelId: string, token: AuthToken) =>
        apiFetch<MemberInfo[]>(`/api/servers/${serverId}/channels/${channelId}/members`, { token }),

    listRoles: (serverId: string, token: AuthToken, opts?: { includeSystem?: boolean }) =>
        apiFetch<ServerRole[]>(
            `/api/servers/${serverId}/roles${opts?.includeSystem ? '?include_system=true' : ''}`,
            { token },
        ),

    createRole: (serverId: string, name: string, permissions: number, token: AuthToken, color?: string | null) =>
        apiFetch<ServerRole>(`/api/servers/${serverId}/roles`, {
            method: 'POST',
            body: { name, permissions, color: color ?? undefined },
            token,
        }),

    updateRole: (
        serverId: string,
        roleId: string,
        payload: { name?: string; permissions?: number; color?: string | null },
        token: AuthToken,
    ) => {
        const bodyToSend = {
            ...payload,
            color: payload.color === null ? '' : payload.color,
        }
        return apiFetch<ServerRole>(`/api/servers/${serverId}/roles/${roleId}`, {
            method: 'PATCH',
            body: bodyToSend,
            token,
        })
    },

    deleteRole: (serverId: string, roleId: string, token: AuthToken) =>
        apiFetch<unknown>(`/api/servers/${serverId}/roles/${roleId}`, {
            method: 'DELETE',
            token,
        }),
    reorderRoles: (serverId: string, roleIds: string[], token: AuthToken) =>
        apiFetch<void>(`/api/servers/${serverId}/roles/reorder`, {
            method: 'PATCH',
            body: { role_ids: roleIds },
            token,
        }),
    listMemberRoles: (serverId: string, userId: string, token: AuthToken) =>
        apiFetch<string[]>(`/api/servers/${serverId}/members/${userId}/roles`, {
            token,
        }),
    updateMemberRoles: (serverId: string, userId: string, roleIds: string[], token: AuthToken) =>
        apiFetch<void>(`/api/servers/${serverId}/members/${userId}/roles`, {
            method: 'PUT',
            body: { role_ids: roleIds },
            token,
        }),

    kickMember: (serverId: string, userId: string, token: AuthToken, reason?: string) =>
        apiFetch<void>(`/api/servers/${serverId}/members/${userId}`, {
            method: 'DELETE',
            body: reason ? { reason } : undefined,
            token,
        }),

    banMember: (serverId: string, userId: string, token: AuthToken, reason?: string) =>
        apiFetch<void>(`/api/servers/${serverId}/members/${userId}/ban`, {
            method: 'POST',
            body: reason ? { reason } : {},
            token,
        }),

    timeoutMember: (
        serverId: string,
        userId: string,
        token: AuthToken,
        payload: { duration_minutes?: number; reason?: string | null },
    ) =>
        apiFetch<ServerTimeoutEntry>(`/api/servers/${serverId}/members/${userId}/timeout`, {
            method: 'POST',
            body: payload,
            token,
        }),

    clearMemberTimeout: (serverId: string, userId: string, token: AuthToken) =>
        apiFetch<void>(`/api/servers/${serverId}/members/${userId}/timeout`, {
            method: 'DELETE',
            token,
        }),

    listRules: (serverId: string, token?: AuthToken) =>
        apiFetch<ServerRule[]>(`/api/servers/${serverId}/rules`, { token }),

    createRule: (serverId: string, ruleText: string, token: AuthToken) =>
        apiFetch<ServerRule>(`/api/servers/${serverId}/rules`, {
            method: 'POST',
            body: { rule_text: ruleText },
            token,
        }),

    updateRule: (serverId: string, ruleId: string, payload: { rule_text?: string; position?: number }, token: AuthToken) =>
        apiFetch<ServerRule>(`/api/servers/${serverId}/rules/${ruleId}`, {
            method: 'PATCH',
            body: payload,
            token,
        }),

    deleteRule: (serverId: string, ruleId: string, token: AuthToken) =>
        apiFetch<void>(`/api/servers/${serverId}/rules/${ruleId}`, {
            method: 'DELETE',
            token,
        }),

    getOnboardingGuide: (serverId: string, token: AuthToken) =>
        apiFetch<ServerOnboardingGuide>(`/api/servers/${serverId}/onboarding`, { token }),

    updateOnboardingGuide: (serverId: string, payload: UpdateServerOnboardingGuideRequest, token: AuthToken) =>
        apiFetch<ServerOnboardingGuide>(`/api/servers/${serverId}/onboarding`, {
            method: 'PATCH',
            body: payload,
            token,
        }),
}
