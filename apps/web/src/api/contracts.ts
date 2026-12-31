import type { User, Server, ServerInvitePreview, Channel, Message, StatusMessage, WsEvent } from '../types'

export type { User, Server, ServerInvitePreview, Channel, Message, WsEvent }

export interface AuditLogEntry {
    id: string
    at: string
    actor_id: string
    server_id: string | null
    action: string
    resource_type: string
    resource_id: string | null
    channel_id: string | null
    reason: string | null
    details: unknown | null
    actor_username: string | null
    actor_avatar_url?: string | null
    resource_username: string | null
    channel_name: string | null
}

export interface AuditLogPage {
    entries: AuditLogEntry[]
    next_before: string | null
}

export interface AuditLogQuery {
    action?: string
    actorId?: string
    targetId?: string
    channelId?: string
    before?: string
    limit?: number
}

// Re-export User as UserPublic for compat
export type UserPublic = User

export type AuthToken = string | null

export interface AuthResponse {
    token: string
    user: UserPublic
}

export interface DataExportPayload {
    export: {
        format: string
        generated_at: string
        description: string
        privacy_notes: string[]
        limits: {
            server_messages: string
            direct_messages: string
        }
    }
    account: {
        username: string
        email: string
        status: string
        dm_privacy: 'everyone' | 'friends'
        created_at: string
        google_connected: boolean
    }
    profile: {
        has_avatar: boolean
        avatar_in_archive: boolean
        has_banner: boolean
        about_me: string
    }
    servers: unknown[]
    personal_notes: unknown[]
    relationships: {
        friends: unknown[]
        friend_requests: unknown[]
    }
    messages: {
        server: unknown[]
        direct: unknown[]
    }
}

export interface LegalConsentStatus {
    required: boolean
    /** Which documents changed since; servers before v1.4.0 do not say. */
    terms_required?: boolean
    privacy_notice_required?: boolean
    kvkk_notice_required?: boolean
    current_terms_version: string
    current_privacy_notice_version: string
    current_kvkk_notice_version: string
    operator?: 'hosted' | 'self_hosted'
    terms_url?: string | null
    privacy_url?: string | null
    kvkk_url?: string | null
}

/** One place where the account is signed in. */
export interface SignedInDevice {
    id: string
    /** `app`, `chrome`, `firefox`, `safari`, …; `unknown` when the browser does not say. */
    client: string
    /** `windows`, `macos`, `iphone`, …; `unknown` when the browser does not say. */
    platform: string
    created_at: string
    last_used_at: string
    /** This very sign-in. */
    current: boolean
    active: boolean
}

export interface TwoStepStatus {
    enabled: boolean
    recovery_codes_left: number
}

export interface TwoStepSetup {
    /** For apps that cannot scan the picture. */
    key: string
    /** What the QR code says. */
    uri: string
}

export interface SessionResponse {
    user: UserPublic
    /** Names this sign-in; absent on servers before 1.4.0. */
    session_id?: string
    legal_consent: LegalConsentStatus
    image_proxy?: { grant: string, expires_at: number }
}

export interface DeleteAccountPayload {
    confirm: string
    password?: string
}

/** `GET /api/auth/account/deletion-preview`: who takes over each server the account owns. */
export interface AccountDeletionPreview {
    owned_servers: Array<{
        id: string
        name: string
        /** `null` when nobody else is a member. */
        successor: { id: string; username: string } | null
    }>
}

export interface LatestReleaseDownloads {
    windows?: string
    macos?: string
    linux?: string
}

export interface LatestReleaseResponse {
    tag?: string | null
    html_url: string
    published_at?: string | null
    downloads: LatestReleaseDownloads
}

export interface EmailVerificationConfirmResponse {
    message: string
}

export interface SystemFeatures {
    google_oauth_enabled: boolean
    email_delivery_enabled: boolean
    email_verification_enabled: boolean
    email_verification_required: boolean
    password_reset_enabled: boolean
    /** Who may create an account. Servers older than v0.6.0 do not send it and are open. */
    registration_mode?: 'open' | 'invite' | 'closed'
    observability_enabled: boolean
    turn_enabled?: boolean
    voice_url?: string | null
    /** VAPID public key; absent when the server does not send push notifications. */
    web_push_public_key?: string | null
    /** Whether the server makes cards for the pages messages link to; older servers do not send it. */
    link_previews_enabled?: boolean
}

export interface ServerDetail extends Server {
    my_permissions: number
    members: MemberInfo[]
}

export interface MemberInfo {
    user_id: string
    username: string
    avatar_url: string | null
    banner_url?: string | null
    about_me?: string | null
    role: string
    status: string
    status_message?: StatusMessage | null
    account_created_at?: string | null
    server_joined_at?: string | null
    role_color: string | null
    roles?: string[]
    highest_role_position?: number
    /** End of an active timeout, when the member is timed out. */
    timed_out_until?: string | null
    /** Server mute and deafen stored on the membership; they stay while the member is out of voice. */
    voice_server_muted?: boolean
    voice_server_deafened?: boolean
}

/** An invite link beside the server's own one. */
export interface ServerInvite {
    code: string
    created_at: string
    /** `null`: it does not expire. */
    expires_at: string | null
    /** `null`: any number of people can join with it. */
    max_uses: number | null
    uses: number
}

export interface ServerInvites {
    /** People who joined with the server's own link since it was last reset. */
    invite_uses: number
    invites: ServerInvite[]
}

/** The owner's open offer to hand the server over. */
export interface OwnershipTransfer {
    to_user_id: string
    to_username: string
    created_at: string
    expires_at: string
}

/** A server whose owner offers it to the signed-in person. */
export interface OwnershipOffer {
    server_id: string
    server_name: string
    server_icon_url: string | null
    from_user_id: string
    from_username: string
    created_at: string
    expires_at: string
}

/** A member with a stored server mute or deafen (Safety tab). */
export interface ServerVoiceRestrictionEntry {
    user_id: string
    username: string
    voice_server_muted: boolean
    voice_server_deafened: boolean
}

export interface Friend {
    id: string
    username: string
    avatar_url: string | null
    banner_url?: string | null
    status: string
    status_message?: StatusMessage | null
}

export interface BlockedUser {
    id: string
    username: string
    avatar_url: string | null
    blocked_at: string
}

export interface FriendRequest {
    id: string
    requester_id: string
    receiver_id: string
    requester_username: string
    receiver_username: string
    requester_avatar_url: string | null
    receiver_avatar_url: string | null
    /** A server both people are in, when the request is an incoming one. */
    mutual_server_name: string | null
    status: string
    created_at: string
}

/** What became of a request: it went out, or one between the two already waits. */
export type FriendRequestAnswer = 'sent' | 'already_sent' | 'already_received'

export interface FriendRequestsResponse {
    incoming: FriendRequest[]
    outgoing: FriendRequest[]
}

export interface DmChannel {
    id: string
    peer_id: string
    peer_username: string
    peer_avatar_url: string | null
    peer_banner_url?: string | null
    peer_status: string
    peer_status_message?: StatusMessage | null
    /** Only for friends and people in a shared server; servers older than v1.0.0 do not send them. */
    peer_about_me?: string | null
    peer_account_created_at?: string | null
    last_message_at: string | null
    /** Servers older than v1.1.0 do not send it. */
    last_message?: DmLastMessage | null
    unread_count: number
    pinned_at: string | null
    is_pinned: boolean
    /** Group DMs have a nil `peer_id`; `peer_username` holds the display name. */
    is_group?: boolean
    name?: string | null
    owner_id?: string | null
    members?: DmMember[]
    created_at?: string | null
}

export interface DmMember {
    id: string
    username: string
    avatar_url: string | null
    banner_url?: string | null
    status: string
    status_message?: StatusMessage | null
}

/** The newest message of a conversation, as its row in the list shows it. */
export interface DmLastMessage {
    id: string
    author_id: string
    author: string
    /** The start of its text; empty for a message of files only. */
    preview: string
    /** The type of the first file, such as `image/png`. */
    attachment_type: string | null
    attachment_count: number
}

export interface DmReadState {
    peer_last_read_message_id: string | null
}

export interface ServerRole {
    id: string
    name: string
    color: string | null
    position: number
    permissions: number
}

export interface ServerRule {
    id: string
    server_id: string
    rule_text: string
    position: number
    created_at: string
}

export interface ServerOnboardingGuide {
    server_id: string
    enabled: boolean
    title: string
    body: string
    recommended_channel_ids: string[]
    starter_tasks: string[]
    updated_at: string
}

export interface UpdateServerOnboardingGuideRequest {
    enabled?: boolean
    title?: string
    body?: string
    recommended_channel_ids?: string[]
    starter_tasks?: string[]
}

export interface ChannelOverride {
    role_id: string
    allow: number
    deny: number
}

export interface ServerBanEntry {
    user_id: string
    banned_by: string
    reason: string | null
    created_at: string
    username: string
    avatar_url?: string | null
    banned_by_username: string
}

export interface ServerTimeoutEntry {
    server_id: string
    user_id: string
    username: string
    avatar_url?: string | null
    timed_out_until: string
    timeout_by: string | null
    timeout_by_username: string | null
    reason: string | null
    created_at: string
    updated_at: string
}

export interface RaidEventEntry {
    id: string
    server_id: string
    event_type: 'join_burst' | 'new_account_join_burst' | 'message_burst' | 'invite_spike'
    user_id: string | null
    username: string | null
    channel_id: string | null
    channel_name: string | null
    metadata: unknown | null
    created_at: string
}

export interface ServerReportEntry {
    id: string
    server_id: string
    reporter_user_id: string
    reporter_username: string
    reported_user_id: string
    reported_username: string
    reported_avatar_url?: string | null
    channel_id: string | null
    channel_name: string | null
    message_id: string | null
    /** A message was reported; stays true when it is deleted and `message_id` is gone. */
    about_message?: boolean
    message_excerpt: string | null
    reason: string
    details: string | null
    status: 'open' | 'resolved'
    created_at: string
    resolved_at: string | null
    resolved_by: string | null
    resolved_by_username: string | null
}

export type AutoModTriggerType = 'blocked_keyword' | 'invite_filter' | 'link_filter' | 'mention_spam'

export interface AutoModRule {
    id: string
    server_id: string
    name: string
    trigger_type: AutoModTriggerType
    pattern: string | null
    mention_limit: number | null
    enabled: boolean
    exempt_role_ids: string[]
    exempt_channel_ids: string[]
    created_by: string | null
    updated_by: string | null
    created_at: string
    updated_at: string
}

export interface UploadedAttachment {
    id: string
    url: string
    type?: string
    name?: string
    size?: number
    sha256?: string
    /** The server could not remove what the file says about where and with what it was made. */
    metadata_remains?: boolean
}

export interface ChannelCategory {
    name: string
}

export type MessageWithAuthor = Message

export interface TurnCredentials {
    urls: string[]
    username?: string
    credential?: string
}

export interface LivekitTokenResponse {
    ws_url: string
    token: string
    room: string
    identity: string
    server_muted: boolean
    server_deafened: boolean
}
