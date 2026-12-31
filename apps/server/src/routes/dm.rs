use axum::{
    extract::{Path, Query, State},
    middleware,
    routing::{delete, get, patch, post},
    Extension, Json, Router,
};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;
use uuid::Uuid;

use crate::{
    errors::AppError,
    middleware::auth::{require_auth_and_current_legal_consent, Claims},
    models::{
        status_message_for, MessageAuthor, MessageQuery, MessageReactionSummary,
        MessageReactionUser, MessageWithAuthor, StatusMessage,
    },
    services::{
        idempotency::normalize_client_request_id,
        link_previews::{
            attach_link_previews, hide_link_previews, previewable_links, store_link_previews,
        },
        message_content::{exceeds_message_limit, has_visible_text, MessageSource},
        rate_limit::{
            enforce_group_change_rate_limit, enforce_message_delete_rate_limit,
            enforce_pin_rate_limit, enforce_rate_limit, enforce_reaction_rate_limit,
        },
        replies::{attach_replies, reply_preview},
    },
    ws::WsEvent,
    AppState,
};

/// Members of a group DM, the creator included.
pub const MAX_GROUP_DM_MEMBERS: usize = 8;
const MAX_GROUP_DM_NAME_CHARS: usize = 64;
/// New one-to-one conversations per user.
const DM_CREATES_PER_MINUTE: usize = 5;
/// One-to-one conversations opened per user, new or not. Going through friends with "Message" is
/// normal use, so this only stops floods.
const DM_OPENS_PER_MINUTE: usize = 60;

#[derive(Debug, serde::Serialize, sqlx::FromRow)]
pub struct DmChannelInfo {
    pub id: Uuid,
    /// One-to-one DMs: the other person. Group DMs: a nil id, the group's display name and no
    /// avatar; use `members` instead.
    pub peer_id: Uuid,
    pub peer_username: String,
    pub peer_avatar_url: Option<String>,
    #[sqlx(default)]
    pub peer_banner_url: Option<String>,
    pub peer_status: String,
    #[sqlx(default)]
    pub peer_status_message: Option<sqlx::types::Json<StatusMessage>>,
    /// Shown to friends and members of a shared server only, like the member profile.
    #[sqlx(skip)]
    pub peer_about_me: Option<String>,
    #[sqlx(skip)]
    pub peer_account_created_at: Option<crate::timestamp::Timestamp>,
    pub last_message_at: Option<crate::timestamp::Timestamp>,
    #[sqlx(default)]
    pub last_message: Option<sqlx::types::Json<DmLastMessage>>,
    pub unread_count: i64,
    pub pinned_at: Option<crate::timestamp::Timestamp>,
    pub is_pinned: bool,
    #[sqlx(default)]
    pub is_group: bool,
    /// Group DMs: the name set by a member, or `None` to show the members' names.
    #[sqlx(default)]
    pub name: Option<String>,
    #[sqlx(default)]
    pub owner_id: Option<Uuid>,
    #[sqlx(skip)]
    pub members: Vec<DmMemberInfo>,
    /// Orders conversations that have no messages yet.
    #[sqlx(default)]
    pub created_at: Option<crate::timestamp::Timestamp>,
}

/// The line a conversation shows in the list.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct DmLastMessage {
    pub id: Uuid,
    pub author_id: Uuid,
    pub author: String,
    /// The start of its text; empty for a message of files only.
    #[serde(serialize_with = "serialize_preview")]
    pub preview: String,
    /// The type of the first file, such as `image/png`.
    pub attachment_type: Option<String>,
    pub attachment_count: i64,
}

fn serialize_preview<S: serde::Serializer>(text: &str, serializer: S) -> Result<S::Ok, S::Error> {
    serializer.serialize_str(&reply_preview(text))
}

/// The newest message of the conversation `c`, as `last_message.message` and `.created_at`.
macro_rules! last_message_join {
    () => {
        r#"
             LEFT JOIN LATERAL (
               SELECT m.created_at,
                      jsonb_build_object(
                        'id', m.id,
                        'author_id', m.user_id,
                        'author', author.username,
                        'preview', LEFT(m.content, 1000),
                        'attachment_type', files.list -> 0 ->> 'type',
                        'attachment_count', jsonb_array_length(files.list)
                      ) AS message
               FROM dm_messages m
               INNER JOIN users author ON author.id = m.user_id
               CROSS JOIN LATERAL (
                 SELECT CASE WHEN jsonb_typeof(m.attachments) = 'array'
                             THEN m.attachments ELSE '[]'::jsonb END AS list
               ) files
               WHERE m.channel_id = c.id
               ORDER BY m.created_at DESC
               LIMIT 1
             ) last_message ON TRUE"#
    };
}

#[derive(Debug, Clone, serde::Serialize, sqlx::FromRow)]
pub struct DmMemberInfo {
    pub id: Uuid,
    pub username: String,
    pub avatar_url: Option<String>,
    pub banner_url: Option<String>,
    pub status: String,
    pub status_message: Option<sqlx::types::Json<StatusMessage>>,
}

#[derive(sqlx::FromRow)]
struct DmMemberRow {
    channel_id: Uuid,
    #[sqlx(flatten)]
    member: DmMemberInfo,
}

#[derive(Debug, serde::Deserialize)]
pub struct CreateGroupDmRequest {
    pub member_ids: Vec<Uuid>,
    pub name: Option<String>,
}

#[derive(Debug, serde::Deserialize)]
pub struct UpdateGroupDmRequest {
    pub name: Option<String>,
}

#[derive(Debug, serde::Deserialize)]
pub struct AddGroupDmMembersRequest {
    pub user_ids: Vec<Uuid>,
}

#[derive(Debug, serde::Serialize)]
pub struct DmReadState {
    pub peer_last_read_message_id: Option<Uuid>,
}

#[derive(Debug, serde::Deserialize)]
pub struct SendDmMessageRequest {
    pub content: Option<String>,
    pub attachments: Option<serde_json::Value>,
    pub client_request_id: Option<String>,
    pub reply_to_message_id: Option<Uuid>,
    /// `false`: the sender wants no cards for the links in this message.
    pub link_previews: Option<bool>,
}

#[derive(Debug, serde::Deserialize)]
pub struct EditDmMessageRequest {
    pub content: String,
}

#[derive(Debug, serde::Deserialize)]
pub struct AddDmReactionRequest {
    pub emoji: String,
}

#[derive(Debug, serde::Deserialize)]
pub struct RemoveDmReactionQuery {
    pub emoji: String,
}

#[derive(Debug, serde::Deserialize)]
pub struct PinDmMessageRequest {
    pub message_id: Uuid,
}

#[derive(Debug, serde::Deserialize)]
pub struct UpdateDmChannelPreferencesRequest {
    pub pinned: bool,
}

#[derive(sqlx::FromRow)]
struct DmMessageRow {
    id: Uuid,
    channel_id: Uuid,
    content: String,
    attachments: Option<serde_json::Value>,
    edited_at: Option<crate::timestamp::Timestamp>,
    created_at: crate::timestamp::Timestamp,
    user_id: Uuid,
    username: String,
    avatar_url: Option<String>,
}

async fn find_dm_message_by_client_request_id(
    state: &Arc<AppState>,
    channel_id: Uuid,
    user_id: Uuid,
    client_request_id: &str,
) -> Result<Option<DmMessageRow>, AppError> {
    Ok(sqlx::query_as::<_, DmMessageRow>(
        r#"SELECT m.id, m.channel_id, m.content, m.attachments, m.edited_at, m.created_at,
                  u.id AS user_id, u.username, public_avatar_url(u.id, u.avatar_version, u.avatar_url) AS avatar_url
           FROM dm_messages m
           INNER JOIN users u ON u.id = m.user_id
           WHERE m.channel_id = $1
             AND m.user_id = $2
             AND m.client_request_id = $3"#,
    )
    .bind(channel_id)
    .bind(user_id)
    .bind(client_request_id)
    .fetch_optional(&state.db)
    .await?)
}

impl From<DmMessageRow> for MessageWithAuthor {
    fn from(row: DmMessageRow) -> Self {
        Self {
            id: row.id,
            channel_id: row.channel_id,
            content: row.content,
            attachments: row.attachments,
            edited_at: row.edited_at,
            created_at: row.created_at,
            author: MessageAuthor {
                user_id: row.user_id,
                username: row.username,
                avatar_url: row.avatar_url,
                role_color: None,
            },
            reactions: Vec::new(),
            reply_to: None,
            link_previews: Vec::new(),
        }
    }
}

#[derive(sqlx::FromRow)]
struct DmMessageReactionRow {
    message_id: Uuid,
    emoji: String,
    count: i64,
    reacted: bool,
    usernames: Vec<String>,
}

fn normalize_reaction_emoji(raw: &str) -> Result<String, AppError> {
    let emoji = raw.trim();
    if emoji.is_empty() {
        return Err(AppError::Validation("Emoji is required".into()));
    }
    let char_count = emoji.chars().count();
    if char_count > 16 {
        return Err(AppError::Validation("Emoji is too long".into()));
    }
    if emoji.chars().any(char::is_whitespace) {
        return Err(AppError::Validation("Emoji cannot include spaces".into()));
    }
    Ok(emoji.to_string())
}

/// Fills in what is stored beside the messages: their reactions, the messages they answer and the
/// cards of their links.
async fn attach_dm_message_details(
    state: &AppState,
    messages: &mut [MessageWithAuthor],
    viewer_id: Uuid,
) -> Result<(), AppError> {
    if messages.is_empty() {
        return Ok(());
    }

    let message_ids: Vec<Uuid> = messages.iter().map(|m| m.id).collect();
    let rows = sqlx::query_as::<_, DmMessageReactionRow>(
        r#"SELECT r.message_id,
                  r.emoji,
                  COUNT(*)::BIGINT AS count,
                  BOOL_OR(r.user_id = $2) AS reacted,
                  ARRAY_AGG(u.username ORDER BY r.created_at ASC) AS usernames
           FROM dm_message_reactions r
           INNER JOIN users u ON u.id = r.user_id
          WHERE r.message_id = ANY($1)
           GROUP BY r.message_id, r.emoji
           ORDER BY r.message_id ASC, MIN(r.created_at) ASC"#,
    )
    .bind(&message_ids)
    .bind(viewer_id)
    .fetch_all(&state.db)
    .await?;

    let mut by_message: HashMap<Uuid, Vec<MessageReactionSummary>> = HashMap::new();
    for row in rows {
        by_message
            .entry(row.message_id)
            .or_default()
            .push(MessageReactionSummary {
                emoji: row.emoji,
                count: row.count,
                reacted: row.reacted,
                users: row
                    .usernames
                    .into_iter()
                    .map(|username| MessageReactionUser { username })
                    .collect(),
            });
    }

    for msg in messages.iter_mut() {
        msg.reactions = by_message.remove(&msg.id).unwrap_or_default();
    }
    attach_replies(&state.db, messages, MessageSource::DirectMessage).await?;
    attach_link_previews(state, messages, MessageSource::DirectMessage).await
}

async fn hydrate_dm_attachments(
    state: &Arc<AppState>,
    messages: &mut [MessageWithAuthor],
) -> Result<(), AppError> {
    let lists = messages.iter().map(|msg| msg.attachments.clone()).collect();
    let hydrated = state
        .attachment_service
        .hydrate_attachment_lists_for_output(&state.db, &state.jwt_secret, lists)
        .await?;
    for (msg, attachments) in messages.iter_mut().zip(hydrated) {
        msg.attachments = attachments;
    }
    Ok(())
}

pub fn router(state: Arc<AppState>) -> Router<Arc<AppState>> {
    Router::new()
        .route("/channels", get(list_dm_channels))
        .route("/channels/{peer_id}", post(get_or_create_dm_channel))
        .route("/groups", post(create_group_dm))
        .route("/groups/{channel_id}", patch(update_group_dm))
        .route("/groups/{channel_id}/events", get(list_group_dm_events))
        .route("/groups/{channel_id}/members", post(add_group_dm_members))
        .route(
            "/groups/{channel_id}/members/{user_id}",
            delete(remove_group_dm_member),
        )
        .route("/channels/{channel_id}/hide", post(hide_dm_channel))
        .route(
            "/channels/{channel_id}/preferences",
            patch(update_dm_channel_preferences),
        )
        .route("/channels/{channel_id}/read-state", get(get_dm_read_state))
        .route("/channels/{channel_id}/read", post(mark_dm_channel_read))
        .route(
            "/channels/{channel_id}/pins",
            get(list_dm_pins).post(pin_dm_message),
        )
        .route(
            "/channels/{channel_id}/pins/{message_id}",
            delete(unpin_dm_message),
        )
        .route(
            "/messages/{channel_id}",
            get(get_dm_messages).post(send_dm_message),
        )
        .route("/messages/{channel_id}/search", get(search_dm_messages))
        .route(
            "/messages/item/{message_id}",
            patch(edit_dm_message).delete(delete_dm_message),
        )
        .route(
            "/messages/item/{message_id}/reactions",
            axum::routing::post(add_dm_reaction).delete(remove_dm_reaction),
        )
        .route(
            "/messages/item/{message_id}/link-previews",
            delete(remove_dm_link_previews),
        )
        .route_layer(middleware::from_fn_with_state(
            state,
            require_auth_and_current_legal_consent,
        ))
}

fn visible_presence(status: &str, has_session: bool) -> String {
    if !has_session {
        return "offline".to_string();
    }
    match status.to_ascii_lowercase().as_str() {
        "dnd" => "dnd".to_string(),
        "invisible" | "offline" => "offline".to_string(),
        _ => "online".to_string(),
    }
}

async fn list_dm_channels(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
) -> Result<Json<Vec<DmChannelInfo>>, AppError> {
    let rows = sqlx::query_as::<_, DmChannelInfo>(
        concat!(
        r#"WITH channel_rows AS (
             SELECT c.id,
                    COALESCE(u.id, '00000000-0000-0000-0000-000000000000'::UUID) as peer_id,
                    COALESCE(u.username, 'Deleted User') as peer_username,
                    CASE WHEN u.id IS NULL THEN NULL
                         ELSE public_avatar_url(u.id, u.avatar_version, u.avatar_url)
                    END as peer_avatar_url,
                    public_banner_url(u.id, u.banner_version) as peer_banner_url,
                    COALESCE(u.status, 'offline') as peer_status,
                    public_status_message(u.status_text, u.status_expires_at) as peer_status_message,
                    self_m.hidden_at,
                    self_m.pinned_at,
                    c.created_at,
                    last_message.created_at as last_message_at,
                    last_message.message as last_message,
                    (
                      SELECT COUNT(*)
                      FROM dm_messages m
                      LEFT JOIN dm_channel_reads r
                        ON r.channel_id = c.id AND r.user_id = $1
                      WHERE m.channel_id = c.id
                        AND m.user_id <> $1
                        AND NOT EXISTS (
                          SELECT 1 FROM user_blocks b
                          WHERE b.blocker_id = $1 AND b.blocked_id = m.user_id
                        )
                        AND (r.read_at IS NULL OR m.created_at > r.read_at)
                    ) as unread_count
             FROM dm_channels c
             INNER JOIN dm_channel_members self_m
               ON self_m.channel_id = c.id AND self_m.user_id = $1
"#,
        last_message_join!(),
        r#"
             -- The other member is missing once they deleted their account; the conversation
             -- stays listed as "Deleted User" with this user's own messages.
             LEFT JOIN dm_channel_members peer_m
               ON peer_m.channel_id = c.id AND peer_m.user_id <> $1
             LEFT JOIN users u ON u.id = peer_m.user_id
             WHERE NOT c.is_group
           )
           SELECT id,
                  peer_id,
                  peer_username,
                  peer_avatar_url,
                  peer_banner_url,
                  peer_status,
                  peer_status_message,
                  last_message_at,
                  last_message,
                  unread_count,
                  pinned_at,
                  pinned_at IS NOT NULL AS is_pinned,
                  created_at
           FROM channel_rows
           WHERE hidden_at IS NULL
              OR pinned_at IS NOT NULL
              OR last_message_at > hidden_at
           ORDER BY pinned_at IS NULL ASC,
                    pinned_at DESC NULLS LAST,
                    COALESCE(last_message_at, created_at) DESC,
                    id ASC"#
    ))
    .bind(claims.sub)
    .fetch_all(&state.db)
    .await?;

    let peer_ids: Vec<Uuid> = rows.iter().map(|row| row.peer_id).collect();
    let mut details = load_peer_details(&state.db, claims.sub, &peer_ids).await?;

    // Use live WebSocket sessions for peer online/offline.
    let mut with_presence: Vec<DmChannelInfo> = rows
        .into_iter()
        .map(|r| {
            let peer_status = visible_presence(&r.peer_status, state.is_online(r.peer_id));
            let peer_status_message = status_message_for(&peer_status, r.peer_status_message);
            let (peer_about_me, peer_account_created_at) = details.remove(&r.peer_id).unzip();
            DmChannelInfo {
                peer_status,
                peer_status_message,
                peer_about_me,
                peer_account_created_at,
                ..r
            }
        })
        .collect();

    // Group DMs join the same list and ordering: pinned first, then latest activity.
    with_presence.extend(load_group_dm_infos(&state, claims.sub, None).await?);
    with_presence.sort_by(|a, b| {
        let activity = |c: &DmChannelInfo| c.last_message_at.or(c.created_at);
        a.pinned_at
            .is_none()
            .cmp(&b.pinned_at.is_none())
            .then_with(|| b.pinned_at.cmp(&a.pinned_at))
            .then_with(|| activity(b).cmp(&activity(a)))
            .then_with(|| a.id.cmp(&b.id))
    });

    Ok(Json(with_presence))
}

/// "About me" and the sign-up date of the `peer_ids` who are friends with `viewer_id` or share a
/// server with them. Anyone else who can write to a person does not see these.
async fn load_peer_details(
    db: &sqlx::PgPool,
    viewer_id: Uuid,
    peer_ids: &[Uuid],
) -> Result<HashMap<Uuid, (String, crate::timestamp::Timestamp)>, AppError> {
    let rows = sqlx::query_as::<_, (Uuid, String, crate::timestamp::Timestamp)>(
        r#"SELECT u.id, u.about_me, u.created_at
           FROM users u
           WHERE u.id = ANY($2)
             AND (
               EXISTS (
                 SELECT 1 FROM friendships f
                 WHERE (f.user_a = $1 AND f.user_b = u.id)
                    OR (f.user_a = u.id AND f.user_b = $1)
               )
               OR EXISTS (
                 SELECT 1
                 FROM server_members mine
                 INNER JOIN server_members theirs ON theirs.server_id = mine.server_id
                 WHERE mine.user_id = $1 AND theirs.user_id = u.id
               )
             )"#,
    )
    .bind(viewer_id)
    .bind(peer_ids)
    .fetch_all(db)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(id, about_me, created_at)| (id, (about_me, created_at)))
        .collect())
}

/// Group DMs of `user_id` (all of them, or only `only_channel`), with their members. Hidden
/// groups are left out of the full list the same way hidden one-to-one DMs are.
async fn load_group_dm_infos(
    state: &AppState,
    user_id: Uuid,
    only_channel: Option<Uuid>,
) -> Result<Vec<DmChannelInfo>, AppError> {
    let mut groups = sqlx::query_as::<_, DmChannelInfo>(concat!(
        r#"WITH group_rows AS (
             SELECT c.id,
                    c.name,
                    c.owner_id,
                    c.created_at,
                    self_m.hidden_at,
                    self_m.pinned_at,
                    last_message.created_at as last_message_at,
                    last_message.message as last_message,
                    (
                      SELECT COUNT(*)
                      FROM dm_messages m
                      LEFT JOIN dm_channel_reads r
                        ON r.channel_id = c.id AND r.user_id = $1
                      WHERE m.channel_id = c.id
                        AND m.user_id <> $1
                        AND NOT EXISTS (
                          SELECT 1 FROM user_blocks b
                          WHERE b.blocker_id = $1 AND b.blocked_id = m.user_id
                        )
                        AND (r.read_at IS NULL OR m.created_at > r.read_at)
                    ) as unread_count
             FROM dm_channels c
             INNER JOIN dm_channel_members self_m
               ON self_m.channel_id = c.id AND self_m.user_id = $1
"#,
        last_message_join!(),
        r#"
             WHERE c.is_group
               AND ($2::uuid IS NULL OR c.id = $2)
           )
           SELECT id,
                  '00000000-0000-0000-0000-000000000000'::uuid AS peer_id,
                  '' AS peer_username,
                  NULL::text AS peer_avatar_url,
                  'offline' AS peer_status,
                  last_message_at,
                  last_message,
                  unread_count,
                  pinned_at,
                  pinned_at IS NOT NULL AS is_pinned,
                  TRUE AS is_group,
                  name,
                  owner_id,
                  created_at
           FROM group_rows
           WHERE $2::uuid IS NOT NULL
              OR hidden_at IS NULL
              OR pinned_at IS NOT NULL
              OR last_message_at > hidden_at"#
    ))
    .bind(user_id)
    .bind(only_channel)
    .fetch_all(&state.db)
    .await?;
    if groups.is_empty() {
        return Ok(groups);
    }

    let channel_ids: Vec<Uuid> = groups.iter().map(|group| group.id).collect();
    let member_rows = sqlx::query_as::<_, DmMemberRow>(
        r#"SELECT m.channel_id, u.id, u.username,
                  public_avatar_url(u.id, u.avatar_version, u.avatar_url) AS avatar_url,
                  public_banner_url(u.id, u.banner_version) AS banner_url, u.status,
                  public_status_message(u.status_text, u.status_expires_at) AS status_message
           FROM dm_channel_members m
           INNER JOIN users u ON u.id = m.user_id
           WHERE m.channel_id = ANY($1)
           ORDER BY m.joined_at ASC, u.username ASC"#,
    )
    .bind(&channel_ids)
    .fetch_all(&state.db)
    .await?;
    let mut members_by_channel: HashMap<Uuid, Vec<DmMemberInfo>> = HashMap::new();
    for DmMemberRow { channel_id, member } in member_rows {
        let status = visible_presence(&member.status, state.is_online(member.id));
        members_by_channel
            .entry(channel_id)
            .or_default()
            .push(DmMemberInfo {
                status_message: status_message_for(&status, member.status_message),
                status,
                ..member
            });
    }
    for group in &mut groups {
        group.members = members_by_channel.remove(&group.id).unwrap_or_default();
        group.peer_username = group.name.clone().unwrap_or_else(|| {
            let names: Vec<&str> = group
                .members
                .iter()
                .filter(|member| member.id != user_id)
                .map(|member| member.username.as_str())
                .collect();
            names.join(", ")
        });
    }
    Ok(groups)
}

/// Ensures the sender is allowed to DM the peer according to the peer's dm_privacy setting.
///
/// A peer who only accepts DMs from friends can still be answered in a one-to-one DM they
/// wrote in themselves: writing to someone is consent to their reply. Before the peer has
/// written, a non-friend can neither start the DM nor send to it.
const DELETED_ACCOUNT_DM_MESSAGE: &str = "This account has been deleted";

async fn check_can_dm_peer(
    state: &AppState,
    sender_id: Uuid,
    peer_id: Uuid,
) -> Result<(), AppError> {
    let (peer_dm_privacy, peer_is_system) = sqlx::query_as::<_, (String, bool)>(
        "SELECT dm_privacy, is_system FROM users WHERE id = $1",
    )
    .bind(peer_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or(AppError::NotFound("User not found".into()))?;
    // The placeholder that keeps deleted accounts' servers is not a person to write to.
    if peer_is_system {
        return Err(AppError::Forbidden(DELETED_ACCOUNT_DM_MESSAGE.into()));
    }

    crate::services::blocks::ensure_can_write(&state.db, sender_id, peer_id).await?;

    // "everyone" is open; anything else (including the retired "server_members") is friends-only.
    if peer_dm_privacy == "everyone" {
        return Ok(());
    }
    let (a, b) = if sender_id < peer_id {
        (sender_id, peer_id)
    } else {
        (peer_id, sender_id)
    };
    let are_friends = sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS (SELECT 1 FROM friendships WHERE user_a = $1 AND user_b = $2)",
    )
    .bind(a)
    .bind(b)
    .fetch_one(&state.db)
    .await?;
    if are_friends || peer_wrote_to_sender(state, sender_id, peer_id).await? {
        return Ok(());
    }
    Err(AppError::Forbidden(
        "This user accepts DMs from friends only".into(),
    ))
}

/// Whether `peer_id` has sent a message in a one-to-one DM with `sender_id`. Ending a friendship
/// resets this: the peer opens the conversation again by writing after that.
async fn peer_wrote_to_sender(
    state: &AppState,
    sender_id: Uuid,
    peer_id: Uuid,
) -> Result<bool, AppError> {
    let wrote = sqlx::query_scalar::<_, bool>(
        r#"SELECT EXISTS (
               SELECT 1
               FROM dm_messages m
               INNER JOIN dm_channels c ON c.id = m.channel_id AND NOT c.is_group
               INNER JOIN dm_channel_members sender
                 ON sender.channel_id = m.channel_id AND sender.user_id = $1
               WHERE m.user_id = $2
                 AND m.created_at > COALESCE(
                     (SELECT ended_at FROM dm_friendship_ends
                      WHERE user_a = LEAST($1, $2) AND user_b = GREATEST($1, $2)),
                     '-infinity'
                 )
           )"#,
    )
    .bind(sender_id)
    .bind(peer_id)
    .fetch_one(&state.db)
    .await?;
    Ok(wrote)
}

/// A one-to-one DM honours the peer's privacy setting for anything that reaches them. Group
/// members are added by a friend and can leave at any time, so the setting does not apply there.
pub(crate) async fn ensure_can_reach_dm_peer(
    state: &AppState,
    channel_id: Uuid,
    user_id: Uuid,
) -> Result<(), AppError> {
    if is_group_dm(state, channel_id).await? {
        return Ok(());
    }
    let peer_id = sqlx::query_scalar::<_, Uuid>(
        "SELECT user_id FROM dm_channel_members WHERE channel_id = $1 AND user_id <> $2 LIMIT 1",
    )
    .bind(channel_id)
    .bind(user_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or(AppError::Forbidden(DELETED_ACCOUNT_DM_MESSAGE.into()))?;
    check_can_dm_peer(state, user_id, peer_id).await
}

/// The one-to-one conversation of two people, if they have one.
async fn find_direct_channel(
    db: impl sqlx::PgExecutor<'_>,
    user_id: Uuid,
    peer_id: Uuid,
) -> Result<Option<Uuid>, sqlx::Error> {
    sqlx::query_scalar::<_, Uuid>(
        r#"SELECT c.id
           FROM dm_channels c
           INNER JOIN dm_channel_members m1 ON m1.channel_id = c.id AND m1.user_id = $1
           INNER JOIN dm_channel_members m2 ON m2.channel_id = c.id AND m2.user_id = $2
           WHERE NOT c.is_group
           LIMIT 1"#,
    )
    .bind(user_id)
    .bind(peer_id)
    .fetch_optional(db)
    .await
}

async fn get_or_create_dm_channel(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(peer_id): Path<Uuid>,
) -> Result<Json<DmChannelInfo>, AppError> {
    if claims.sub == peer_id {
        return Err(AppError::Validation(
            "Cannot create DM with yourself".into(),
        ));
    }

    enforce_rate_limit(
        &state.redis,
        format!("dm_open:{}", claims.sub),
        DM_OPENS_PER_MINUTE,
        Duration::from_secs(60),
        "Too many conversations opened recently. Please slow down.",
    )
    .await?;

    // Always enforce peer's DM privacy (open and create). So if they unfriend you, you can't open the channel either.
    check_can_dm_peer(&state, claims.sub, peer_id).await?;

    // Only a new conversation counts against the low limit. Asked before the transaction, so it
    // holds no lock while it waits for Redis; two requests at once may both count, which is fine.
    if find_direct_channel(&state.db, claims.sub, peer_id)
        .await?
        .is_none()
    {
        enforce_rate_limit(
            &state.redis,
            format!("dm_create:{}", claims.sub),
            DM_CREATES_PER_MINUTE,
            Duration::from_secs(60),
            "Too many DM channels created recently. Please slow down.",
        )
        .await?;
    }

    let (pair_low, pair_high) = if claims.sub < peer_id {
        (claims.sub, peer_id)
    } else {
        (peer_id, claims.sub)
    };
    let pair_lock_key = format!("dm:{pair_low}:{pair_high}");
    let mut tx = state.db.begin().await?;

    // Serialize this user pair across all application instances before checking for an
    // existing channel. This closes the check-then-insert race without changing legacy data.
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
        .bind(pair_lock_key)
        .execute(&mut *tx)
        .await?;

    let existing = find_direct_channel(&mut *tx, claims.sub, peer_id).await?;

    let channel_id = if let Some(id) = existing {
        id
    } else {
        let id = Uuid::new_v4();
        sqlx::query("INSERT INTO dm_channels (id, created_at) VALUES ($1, NOW())")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        sqlx::query(
            "INSERT INTO dm_channel_members (channel_id, user_id, joined_at) VALUES ($1, $2, NOW())",
        )
        .bind(id)
        .bind(claims.sub)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "INSERT INTO dm_channel_members (channel_id, user_id, joined_at) VALUES ($1, $2, NOW())",
        )
        .bind(id)
        .bind(peer_id)
        .execute(&mut *tx)
        .await?;
        id
    };

    sqlx::query(
        "UPDATE dm_channel_members SET hidden_at = NULL WHERE channel_id = $1 AND user_id = $2",
    )
    .bind(channel_id)
    .bind(claims.sub)
    .execute(&mut *tx)
    .await?;

    let info = sqlx::query_as::<_, DmChannelInfo>(concat!(
        r#"SELECT c.id,
                  u.id as peer_id,
                  u.username as peer_username,
                  public_avatar_url(u.id, u.avatar_version, u.avatar_url) as peer_avatar_url,
                  public_banner_url(u.id, u.banner_version) as peer_banner_url,
                  u.status as peer_status,
                  public_status_message(u.status_text, u.status_expires_at) as peer_status_message,
                  last_message.created_at as last_message_at,
                  last_message.message as last_message,
                  (
                    SELECT COUNT(*)
                    FROM dm_messages m
                    LEFT JOIN dm_channel_reads r
                      ON r.channel_id = c.id AND r.user_id = $1
                    WHERE m.channel_id = c.id
                      AND m.user_id <> $1
                      AND NOT EXISTS (
                        SELECT 1 FROM user_blocks b
                        WHERE b.blocker_id = $1 AND b.blocked_id = m.user_id
                      )
                      AND (r.read_at IS NULL OR m.created_at > r.read_at)
                  ) as unread_count,
                  self_m.pinned_at,
                  self_m.pinned_at IS NOT NULL AS is_pinned
           FROM dm_channels c
           INNER JOIN dm_channel_members self_m
             ON self_m.channel_id = c.id AND self_m.user_id = $1
           INNER JOIN dm_channel_members peer_m
             ON peer_m.channel_id = c.id AND peer_m.user_id <> $1
           INNER JOIN users u ON u.id = peer_m.user_id
"#,
        last_message_join!(),
        r#"
           WHERE c.id = $2
           LIMIT 1"#
    ))
    .bind(claims.sub)
    .bind(channel_id)
    .fetch_one(&mut *tx)
    .await?;

    tx.commit().await?;

    let peer_status = visible_presence(&info.peer_status, state.is_online(info.peer_id));
    let (peer_about_me, peer_account_created_at) =
        load_peer_details(&state.db, claims.sub, &[info.peer_id])
            .await?
            .remove(&info.peer_id)
            .unzip();
    let info = DmChannelInfo {
        peer_status_message: status_message_for(&peer_status, info.peer_status_message),
        peer_status,
        peer_about_me,
        peer_account_created_at,
        ..info
    };

    Ok(Json(info))
}

async fn hide_dm_channel(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(channel_id): Path<Uuid>,
) -> Result<Json<()>, AppError> {
    check_dm_access(&state, channel_id, claims.sub).await?;

    sqlx::query(
        "UPDATE dm_channel_members SET hidden_at = NOW(), pinned_at = NULL WHERE channel_id = $1 AND user_id = $2",
    )
    .bind(channel_id)
    .bind(claims.sub)
    .execute(&state.db)
    .await?;

    Ok(Json(()))
}

async fn update_dm_channel_preferences(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(channel_id): Path<Uuid>,
    Json(payload): Json<UpdateDmChannelPreferencesRequest>,
) -> Result<Json<serde_json::Value>, AppError> {
    check_dm_access(&state, channel_id, claims.sub).await?;

    sqlx::query(
        r#"UPDATE dm_channel_members
           SET pinned_at = CASE WHEN $3 THEN NOW() ELSE NULL END,
               hidden_at = CASE WHEN $3 THEN NULL ELSE hidden_at END
           WHERE channel_id = $1 AND user_id = $2"#,
    )
    .bind(channel_id)
    .bind(claims.sub)
    .bind(payload.pinned)
    .execute(&state.db)
    .await?;

    Ok(Json(serde_json::json!({ "pinned": payload.pinned })))
}

async fn get_dm_messages(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(channel_id): Path<Uuid>,
    Query(query): Query<MessageQuery>,
) -> Result<Json<Vec<MessageWithAuthor>>, AppError> {
    check_dm_access(&state, channel_id, claims.sub).await?;

    let position = super::messages::PagePosition::from_query(&query)?;
    let ids = super::messages::message_page_ids(
        &state.db,
        "dm_messages",
        channel_id,
        position,
        query.limit,
    )
    .await?;
    let rows = sqlx::query_as::<_, DmMessageRow>(
        r#"SELECT m.id, m.channel_id, m.content, m.attachments, m.edited_at, m.created_at,
                  u.id as user_id, u.username, public_avatar_url(u.id, u.avatar_version, u.avatar_url) AS avatar_url
           FROM dm_messages m
           INNER JOIN users u ON m.user_id = u.id
           WHERE m.id = ANY($1)
           ORDER BY m.created_at ASC, m.id ASC"#,
    )
    .bind(&ids)
    .fetch_all(&state.db)
    .await?;

    let mut result: Vec<MessageWithAuthor> = rows.into_iter().map(Into::into).collect();
    attach_dm_message_details(&state, &mut result, claims.sub).await?;
    hydrate_dm_attachments(&state, &mut result).await?;
    Ok(Json(result))
}

async fn send_dm_message(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(channel_id): Path<Uuid>,
    Json(body): Json<SendDmMessageRequest>,
) -> Result<Json<MessageWithAuthor>, AppError> {
    check_dm_access(&state, channel_id, claims.sub).await?;
    ensure_can_reach_dm_peer(&state, channel_id, claims.sub).await?;

    let client_request_id = normalize_client_request_id(body.client_request_id.as_deref())?;
    let content = body.content.unwrap_or_default();
    let normalized_attachments = state
        .attachment_service
        .normalize_attachments_for_storage(&state.db, claims.sub, body.attachments.as_ref())
        .await?;
    let has_attachments = normalized_attachments.is_some();

    if !has_visible_text(&content) && !has_attachments {
        return Err(AppError::Validation(
            "Message must include content or attachments".into(),
        ));
    }
    if exceeds_message_limit(&content) {
        return Err(AppError::Validation(
            "Message must be 1-4000 characters".into(),
        ));
    }

    let replayed_row = if let Some(request_id) = client_request_id.as_deref() {
        find_dm_message_by_client_request_id(&state, channel_id, claims.sub, request_id).await?
    } else {
        None
    };
    if let Some(row) = replayed_row {
        if row.content != content || row.attachments != normalized_attachments {
            return Err(AppError::Conflict(
                "client_request_id was already used for a different DM message".into(),
            ));
        }
        let mut message: MessageWithAuthor = row.into();
        attach_dm_message_details(&state, std::slice::from_mut(&mut message), claims.sub).await?;
        message.attachments = state
            .attachment_service
            .hydrate_attachments_for_output(
                &state.db,
                &state.jwt_secret,
                message.attachments.clone(),
            )
            .await?;
        return Ok(Json(message));
    }

    enforce_rate_limit(
        &state.redis,
        format!("message:dm:{}:{}", channel_id, claims.sub),
        state.message_rate_limit_max,
        Duration::from_secs(state.message_rate_limit_window_secs),
        "Message rate limit exceeded. Please slow down.",
    )
    .await?;

    let mut tx = state.db.begin().await?;
    crate::services::attachment_release::lock_uploads_for_message(
        &mut tx,
        claims.sub,
        normalized_attachments.as_ref(),
    )
    .await?;

    let id = Uuid::new_v4();
    // The answered message must be in this conversation; one that is gone leaves a reply to a
    // deleted message.
    let inserted_row = sqlx::query_as::<_, DmMessageRow>(
        r#"INSERT INTO dm_messages (
               id, channel_id, user_id, content, attachments, client_request_id, created_at,
               is_reply, reply_to_message_id, link_previews_hidden
           )
           VALUES ($1, $2, $3, $4, $5, $6, NOW(), $7::uuid IS NOT NULL,
                   (SELECT id FROM dm_messages WHERE id = $7 AND channel_id = $2 FOR KEY SHARE),
                   $8)
           ON CONFLICT (channel_id, user_id, client_request_id)
               WHERE client_request_id IS NOT NULL
           DO NOTHING
           RETURNING id, channel_id, content, attachments, edited_at, created_at,
                     $3 as user_id,
                     (SELECT username FROM users WHERE id = $3) as username,
                     (SELECT public_avatar_url(u.id, u.avatar_version, u.avatar_url) FROM users u WHERE u.id = $3) as avatar_url"#,
    )
    .bind(id)
    .bind(channel_id)
    .bind(claims.sub)
    .bind(&content)
    .bind(&normalized_attachments)
    .bind(&client_request_id)
    .bind(body.reply_to_message_id)
    .bind(body.link_previews == Some(false))
    .fetch_optional(&mut *tx)
    .await?;
    tx.commit().await?;

    let (row, inserted) = if let Some(row) = inserted_row {
        (row, true)
    } else {
        let request_id = client_request_id.as_deref().ok_or_else(|| {
            AppError::Internal("DM insert returned no row without an idempotency key".into())
        })?;
        let row = find_dm_message_by_client_request_id(&state, channel_id, claims.sub, request_id)
            .await?
            .ok_or_else(|| AppError::Internal("Idempotent DM replay was not found".into()))?;
        if row.content != content || row.attachments != normalized_attachments {
            return Err(AppError::Conflict(
                "client_request_id was already used for a different DM message".into(),
            ));
        }
        (row, false)
    };

    let mut message: MessageWithAuthor = row.into();
    attach_dm_message_details(&state, std::slice::from_mut(&mut message), claims.sub).await?;
    message.attachments = state
        .attachment_service
        .hydrate_attachments_for_output(&state.db, &state.jwt_secret, message.attachments.clone())
        .await?;
    if inserted {
        mark_dm_read(&state, channel_id, claims.sub, Some(message.id)).await?;
        publish_dm_read(&state, channel_id, claims.sub, Some(message.id)).await;
        let event = WsEvent::NewMessage {
            channel_id,
            channel_type: "dm".to_string(),
            message: message.clone(),
            client_request_id: client_request_id.clone(),
        };
        if let Err(e) = push_dm_event_to_members(&state, channel_id, &event).await {
            tracing::warn!("Failed to push DM event to members: {}", e);
        }
        prepare_link_previews(&state, message.id, claims.sub, &content);
        notify_offline_dm_members(&state, channel_id, claims.sub, &message.author.username).await;
    }
    Ok(Json(message))
}

/// Web Push for the other members of the conversation who have no open connection.
async fn notify_offline_dm_members(
    state: &Arc<AppState>,
    channel_id: Uuid,
    sender_id: Uuid,
    sender: &str,
) {
    if state.web_push.is_none() {
        return;
    }
    let members = sqlx::query_scalar::<_, Uuid>(
        "SELECT user_id FROM dm_channel_members WHERE channel_id = $1 AND user_id <> $2",
    )
    .bind(channel_id)
    .bind(sender_id)
    .fetch_all(&state.db)
    .await
    .unwrap_or_default();
    crate::services::web_push::notify_users(
        state.clone(),
        sender_id,
        members,
        crate::services::web_push::PushPayload::Dm {
            sender: sender.to_string(),
            channel_id,
        },
    );
}

/// Sends `event` to every member's sessions, except `skip_user` (whose client already applied it).
async fn push_dm_event_to_members(
    state: &Arc<AppState>,
    channel_id: Uuid,
    event: &WsEvent,
) -> Result<(), sqlx::Error> {
    let member_ids = sqlx::query_scalar::<_, Uuid>(
        "SELECT user_id FROM dm_channel_members WHERE channel_id = $1",
    )
    .bind(channel_id)
    .fetch_all(&state.db)
    .await?;

    // Every member gets the event, the sender included, so the sender's other open sessions
    // stay in step; the web client recognises its own messages and reactions by ID.
    for user_id in member_ids {
        crate::ws::publish_user_event(state, user_id, event.clone()).await;
    }

    Ok(())
}

async fn is_group_dm(state: &AppState, channel_id: Uuid) -> Result<bool, AppError> {
    Ok(
        sqlx::query_scalar::<_, bool>("SELECT is_group FROM dm_channels WHERE id = $1")
            .bind(channel_id)
            .fetch_optional(&state.db)
            .await?
            .unwrap_or(false),
    )
}

fn normalize_group_dm_name(name: Option<&str>) -> Result<Option<String>, AppError> {
    let Some(name) = name.map(str::trim).filter(|name| has_visible_text(name)) else {
        return Ok(None);
    };
    if name.chars().count() > MAX_GROUP_DM_NAME_CHARS || name.chars().any(char::is_control) {
        return Err(AppError::Validation(format!(
            "Group name must be 1-{MAX_GROUP_DM_NAME_CHARS} characters"
        )));
    }
    Ok(Some(name.to_string()))
}

/// Only friends can be put into a group; nobody is added by a stranger.
async fn ensure_friends_with(
    db: &mut sqlx::PgConnection,
    user_id: Uuid,
    others: &[Uuid],
) -> Result<(), AppError> {
    let friends = sqlx::query_scalar::<_, i64>(
        r#"SELECT COUNT(*)
           FROM friendships
           WHERE (user_a = $1 AND user_b = ANY($2))
              OR (user_b = $1 AND user_a = ANY($2))"#,
    )
    .bind(user_id)
    .bind(others)
    .fetch_one(&mut *db)
    .await?;
    if friends as usize != others.len() {
        return Err(AppError::Forbidden(
            "You can only add your friends to a group".into(),
        ));
    }
    Ok(())
}

/// Locks a group DM for a membership change and returns its owner and members, after checking
/// that `user_id` is one of them.
async fn lock_group_dm(
    db: &mut sqlx::PgConnection,
    channel_id: Uuid,
    user_id: Uuid,
) -> Result<(Option<Uuid>, Vec<Uuid>), AppError> {
    let (is_group, owner_id) = sqlx::query_as::<_, (bool, Option<Uuid>)>(
        "SELECT is_group, owner_id FROM dm_channels WHERE id = $1 FOR UPDATE",
    )
    .bind(channel_id)
    .fetch_optional(&mut *db)
    .await?
    .ok_or(AppError::NotFound("DM channel not found".into()))?;
    let members = sqlx::query_scalar::<_, Uuid>(
        "SELECT user_id FROM dm_channel_members WHERE channel_id = $1 ORDER BY joined_at ASC, user_id ASC",
    )
    .bind(channel_id)
    .fetch_all(&mut *db)
    .await?;
    if !members.contains(&user_id) {
        return Err(AppError::Forbidden("No access to this DM channel".into()));
    }
    if !is_group {
        return Err(AppError::Validation("This is not a group DM".into()));
    }
    Ok((owner_id, members))
}

/// Tells each user to reload their DM list (a group was created, renamed or changed members).
async fn publish_dm_channels_updated(state: &Arc<AppState>, channel_id: Uuid, user_ids: &[Uuid]) {
    for user_id in user_ids {
        crate::ws::publish_user_event(state, *user_id, WsEvent::DmChannelsUpdated { channel_id })
            .await;
    }
}

async fn group_dm_info(
    state: &AppState,
    user_id: Uuid,
    channel_id: Uuid,
) -> Result<DmChannelInfo, AppError> {
    load_group_dm_infos(state, user_id, Some(channel_id))
        .await?
        .into_iter()
        .next()
        .ok_or(AppError::NotFound("DM channel not found".into()))
}

/// A request can never name more people than a group can hold; longer lists are refused before
/// they are deduplicated.
fn ensure_group_dm_list_size(len: usize) -> Result<(), AppError> {
    if len > MAX_GROUP_DM_MEMBERS {
        return Err(AppError::Validation(format!(
            "A group can have at most {MAX_GROUP_DM_MEMBERS} members"
        )));
    }
    Ok(())
}

/// POST /api/dm/groups — start a group DM with at least two friends.
async fn create_group_dm(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Json(body): Json<CreateGroupDmRequest>,
) -> Result<Json<DmChannelInfo>, AppError> {
    // Size and rate are checked before any per-id work, so an oversized list costs nothing.
    ensure_group_dm_list_size(body.member_ids.len())?;
    enforce_rate_limit(
        &state.redis,
        format!("dm_create:{}", claims.sub),
        5,
        Duration::from_secs(60),
        "Too many DM channels created recently. Please slow down.",
    )
    .await?;

    let mut member_ids: Vec<Uuid> = Vec::new();
    for id in body.member_ids {
        if id != claims.sub && !member_ids.contains(&id) {
            member_ids.push(id);
        }
    }
    if member_ids.len() < 2 {
        return Err(AppError::Validation(
            "Choose at least two friends for a group".into(),
        ));
    }
    if member_ids.len() + 1 > MAX_GROUP_DM_MEMBERS {
        return Err(AppError::Validation(format!(
            "A group can have at most {MAX_GROUP_DM_MEMBERS} members"
        )));
    }
    let name = normalize_group_dm_name(body.name.as_deref())?;

    let mut tx = state.db.begin().await?;
    ensure_friends_with(&mut tx, claims.sub, &member_ids).await?;
    let channel_id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO dm_channels (id, created_at, is_group, name, owner_id) VALUES ($1, NOW(), TRUE, $2, $3)",
    )
    .bind(channel_id)
    .bind(&name)
    .bind(claims.sub)
    .execute(&mut *tx)
    .await?;
    let mut everyone = vec![claims.sub];
    everyone.extend(&member_ids);
    sqlx::query(
        // One microsecond apart in the order given, so "longest-standing member" (who takes
        // over a group) is never a tie between people added together.
        r#"INSERT INTO dm_channel_members (channel_id, user_id, joined_at)
           SELECT $1, member_id, NOW() + (position - 1) * INTERVAL '1 microsecond'
           FROM UNNEST($2::uuid[]) WITH ORDINALITY AS added(member_id, position)"#,
    )
    .bind(channel_id)
    .bind(&everyone)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    publish_dm_channels_updated(&state, channel_id, &everyone).await;
    Ok(Json(group_dm_info(&state, claims.sub, channel_id).await?))
}

/// PATCH /api/dm/groups/:channel_id — rename a group DM (any member; empty name clears it).
async fn update_group_dm(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(channel_id): Path<Uuid>,
    Json(body): Json<UpdateGroupDmRequest>,
) -> Result<Json<DmChannelInfo>, AppError> {
    enforce_group_change_rate_limit(&state.redis, claims.sub).await?;
    let name = normalize_group_dm_name(body.name.as_deref())?;
    let mut tx = state.db.begin().await?;
    let (_, members) = lock_group_dm(&mut tx, channel_id, claims.sub).await?;
    sqlx::query("UPDATE dm_channels SET name = $2 WHERE id = $1")
        .bind(channel_id)
        .bind(&name)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;

    publish_dm_channels_updated(&state, channel_id, &members).await;
    Ok(Json(group_dm_info(&state, claims.sub, channel_id).await?))
}

/// POST /api/dm/groups/:channel_id/members — any member adds their own friends.
async fn add_group_dm_members(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(channel_id): Path<Uuid>,
    Json(body): Json<AddGroupDmMembersRequest>,
) -> Result<Json<DmChannelInfo>, AppError> {
    enforce_group_change_rate_limit(&state.redis, claims.sub).await?;
    ensure_group_dm_list_size(body.user_ids.len())?;
    let mut tx = state.db.begin().await?;
    let (_, mut members) = lock_group_dm(&mut tx, channel_id, claims.sub).await?;
    let mut added: Vec<Uuid> = Vec::new();
    for id in body.user_ids {
        if !members.contains(&id) && !added.contains(&id) {
            added.push(id);
        }
    }
    if added.is_empty() {
        return Err(AppError::Validation(
            "Choose friends who are not in the group yet".into(),
        ));
    }
    if members.len() + added.len() > MAX_GROUP_DM_MEMBERS {
        return Err(AppError::Validation(format!(
            "A group can have at most {MAX_GROUP_DM_MEMBERS} members"
        )));
    }
    ensure_friends_with(&mut tx, claims.sub, &added).await?;
    sqlx::query(
        // One microsecond apart in the order given, so "longest-standing member" (who takes
        // over a group) is never a tie between people added together.
        r#"INSERT INTO dm_channel_members (channel_id, user_id, joined_at)
           SELECT $1, member_id, NOW() + (position - 1) * INTERVAL '1 microsecond'
           FROM UNNEST($2::uuid[]) WITH ORDINALITY AS added(member_id, position)"#,
    )
    .bind(channel_id)
    .bind(&added)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        r#"INSERT INTO dm_group_events (channel_id, kind, actor_id, member_id, created_at)
           SELECT $1, 'added', $2, member_id, NOW() + (position - 1) * INTERVAL '1 microsecond'
           FROM UNNEST($3::uuid[]) WITH ORDINALITY AS added(member_id, position)"#,
    )
    .bind(channel_id)
    .bind(claims.sub)
    .bind(&added)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    members.extend(added);
    publish_dm_channels_updated(&state, channel_id, &members).await;
    Ok(Json(group_dm_info(&state, claims.sub, channel_id).await?))
}

/// DELETE /api/dm/groups/:channel_id/members/:user_id — leave (own id) or, for the owner,
/// remove someone. The last member leaving deletes the group; an owner who leaves hands the
/// group to the longest-standing member.
async fn remove_group_dm_member(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path((channel_id, user_id)): Path<(Uuid, Uuid)>,
) -> Result<Json<serde_json::Value>, AppError> {
    enforce_group_change_rate_limit(&state.redis, claims.sub).await?;
    let mut tx = state.db.begin().await?;
    let (owner_id, members) = lock_group_dm(&mut tx, channel_id, claims.sub).await?;
    if user_id != claims.sub && owner_id != Some(claims.sub) {
        return Err(AppError::Forbidden(
            "Only the group owner can remove members".into(),
        ));
    }
    if !members.contains(&user_id) {
        return Err(AppError::NotFound("This user is not in the group".into()));
    }
    sqlx::query("DELETE FROM dm_channel_members WHERE channel_id = $1 AND user_id = $2")
        .bind(channel_id)
        .bind(user_id)
        .execute(&mut *tx)
        .await?;
    let remaining: Vec<Uuid> = members
        .iter()
        .copied()
        .filter(|id| *id != user_id)
        .collect();
    if remaining.is_empty() {
        sqlx::query("DELETE FROM dm_channels WHERE id = $1")
            .bind(channel_id)
            .execute(&mut *tx)
            .await?;
    } else {
        let removed = user_id != claims.sub;
        let new_owner = (owner_id == Some(user_id) || owner_id.is_none()).then_some(remaining[0]);
        if let Some(new_owner) = new_owner {
            sqlx::query("UPDATE dm_channels SET owner_id = $2 WHERE id = $1")
                .bind(channel_id)
                .bind(new_owner)
                .execute(&mut *tx)
                .await?;
        }
        sqlx::query(
            r#"INSERT INTO dm_group_events (channel_id, kind, member_id, owner_changed, new_owner_id)
               VALUES ($1, $2, $3, $4, $5)"#,
        )
        .bind(channel_id)
        .bind(if removed { "removed" } else { "left" })
        .bind(user_id)
        .bind(new_owner.is_some())
        .bind(new_owner)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;

    if user_id != claims.sub {
        // Before the list update, so their app still knows which group it was.
        crate::ws::publish_user_event(&state, user_id, WsEvent::DmGroupRemoved { channel_id })
            .await;
    }
    publish_dm_channels_updated(&state, channel_id, &members).await;
    Ok(Json(serde_json::json!({ "message": "Left the group" })))
}

/// A member change of a group DM, as the line between its messages needs it.
#[derive(serde::Serialize, sqlx::FromRow)]
struct GroupDmEvent {
    id: Uuid,
    /// "added", "left" or "removed".
    kind: String,
    /// Who added the member; null for the other kinds.
    actor: Option<String>,
    member: String,
    /// The owner who took over because this member left.
    new_owner: Option<String>,
    created_at: crate::timestamp::Timestamp,
}

const MAX_GROUP_DM_EVENTS: i64 = 200;

/// GET /api/dm/groups/:channel_id/events — the latest member changes, oldest first.
async fn list_group_dm_events(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(channel_id): Path<Uuid>,
) -> Result<Json<Vec<GroupDmEvent>>, AppError> {
    check_dm_access(&state, channel_id, claims.sub).await?;
    let mut events = sqlx::query_as::<_, GroupDmEvent>(
        r#"SELECT e.id,
                  e.kind,
                  CASE WHEN e.kind = 'added' THEN COALESCE(actor.username, 'Deleted User') END AS actor,
                  COALESCE(member.username, 'Deleted User') AS member,
                  CASE WHEN e.owner_changed THEN COALESCE(new_owner.username, 'Deleted User') END AS new_owner,
                  e.created_at
           FROM dm_group_events e
           LEFT JOIN users actor ON actor.id = e.actor_id
           LEFT JOIN users member ON member.id = e.member_id
           LEFT JOIN users new_owner ON new_owner.id = e.new_owner_id
           WHERE e.channel_id = $1
           ORDER BY e.created_at DESC, e.id DESC
           LIMIT $2"#,
    )
    .bind(channel_id)
    .bind(MAX_GROUP_DM_EVENTS)
    .fetch_all(&state.db)
    .await?;
    events.reverse();
    Ok(Json(events))
}

async fn get_dm_read_state(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(channel_id): Path<Uuid>,
) -> Result<Json<DmReadState>, AppError> {
    check_dm_access(&state, channel_id, claims.sub).await?;
    // "Seen" belongs to one-to-one DMs; a group has no single other reader.
    if is_group_dm(&state, channel_id).await? {
        return Ok(Json(DmReadState {
            peer_last_read_message_id: None,
        }));
    }
    let peer_last = sqlx::query_scalar::<_, Option<Uuid>>(
        r#"SELECT r.last_read_message_id
           FROM dm_channel_reads r
           WHERE r.channel_id = $1 AND r.user_id <> $2
           LIMIT 1"#,
    )
    .bind(channel_id)
    .bind(claims.sub)
    .fetch_optional(&state.db)
    .await?
    .flatten();

    Ok(Json(DmReadState {
        peer_last_read_message_id: peer_last,
    }))
}

async fn mark_dm_channel_read(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(channel_id): Path<Uuid>,
) -> Result<Json<serde_json::Value>, AppError> {
    crate::services::rate_limit::enforce_read_mark_rate_limit(&state.redis, claims.sub).await?;
    check_dm_access(&state, channel_id, claims.sub).await?;
    let last_message_id = sqlx::query_scalar::<_, Option<Uuid>>(
        r#"SELECT id
           FROM dm_messages
           WHERE channel_id = $1
           ORDER BY created_at DESC, id DESC
           LIMIT 1"#,
    )
    .bind(channel_id)
    .fetch_optional(&state.db)
    .await?
    .flatten();

    mark_dm_read(&state, channel_id, claims.sub, last_message_id).await?;
    publish_dm_read(&state, channel_id, claims.sub, last_message_id).await;
    Ok(Json(serde_json::json!({ "message": "DM marked read" })))
}

async fn search_dm_messages(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(channel_id): Path<Uuid>,
    Query(query): Query<super::messages::MessageSearchQuery>,
) -> Result<Json<Vec<MessageWithAuthor>>, AppError> {
    check_dm_access(&state, channel_id, claims.sub).await?;
    enforce_rate_limit(
        &state.redis,
        format!("dm:search:{}:{}", claims.sub, channel_id),
        super::messages::SEARCH_RATE_LIMIT_PER_MINUTE,
        Duration::from_secs(60),
        "Search rate limit exceeded. Please slow down.",
    )
    .await?;

    let Some(search) = query.search() else {
        return Ok(Json(vec![]));
    };

    let mut builder = sqlx::QueryBuilder::<sqlx::Postgres>::new(
        r#"SELECT m.id, m.channel_id, m.content, m.attachments, m.edited_at, m.created_at,
                  u.id as user_id, u.username, public_avatar_url(u.id, u.avatar_version, u.avatar_url) AS avatar_url
           FROM dm_messages m
           INNER JOIN users u ON m.user_id = u.id
           WHERE m.channel_id = "#,
    );
    builder.push_bind(channel_id);
    super::messages::push_message_search_filters(&mut builder, &search);
    builder.push(" ORDER BY m.created_at DESC LIMIT ");
    builder.push_bind(search.limit);
    let rows = builder
        .build_query_as::<DmMessageRow>()
        .fetch_all(&state.db)
        .await?;

    let mut result: Vec<MessageWithAuthor> = rows.into_iter().rev().map(Into::into).collect();
    attach_dm_message_details(&state, &mut result, claims.sub).await?;
    hydrate_dm_attachments(&state, &mut result).await?;
    Ok(Json(result))
}

async fn list_dm_pins(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(channel_id): Path<Uuid>,
) -> Result<Json<Vec<MessageWithAuthor>>, AppError> {
    check_dm_access(&state, channel_id, claims.sub).await?;

    let rows = sqlx::query_as::<_, DmMessageRow>(
        r#"SELECT m.id, m.channel_id, m.content, m.attachments, m.edited_at, m.created_at,
                  u.id as user_id, u.username, public_avatar_url(u.id, u.avatar_version, u.avatar_url) AS avatar_url
           FROM dm_channel_pins p
           INNER JOIN dm_messages m ON p.dm_message_id = m.id
           INNER JOIN users u ON m.user_id = u.id
           WHERE p.dm_channel_id = $1
           ORDER BY p.pinned_at DESC"#,
    )
    .bind(channel_id)
    .fetch_all(&state.db)
    .await?;

    let mut result: Vec<MessageWithAuthor> = rows.into_iter().map(Into::into).collect();
    attach_dm_message_details(&state, &mut result, claims.sub).await?;
    hydrate_dm_attachments(&state, &mut result).await?;
    Ok(Json(result))
}

async fn pin_dm_message(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(channel_id): Path<Uuid>,
    Json(body): Json<PinDmMessageRequest>,
) -> Result<Json<MessageWithAuthor>, AppError> {
    enforce_pin_rate_limit(&state.redis, claims.sub).await?;
    check_dm_access(&state, channel_id, claims.sub).await?;
    ensure_can_reach_dm_peer(&state, channel_id, claims.sub).await?;

    let mut tx = state.db.begin().await?;
    sqlx::query_scalar::<_, Uuid>("SELECT id FROM dm_channels WHERE id = $1 FOR UPDATE")
        .bind(channel_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::NotFound("DM channel not found".into()))?;

    let msg_channel: Option<Uuid> =
        sqlx::query_scalar("SELECT channel_id FROM dm_messages WHERE id = $1")
            .bind(body.message_id)
            .fetch_optional(&mut *tx)
            .await?;

    let msg_channel = msg_channel.ok_or_else(|| AppError::NotFound("Message not found".into()))?;
    if msg_channel != channel_id {
        return Err(AppError::Forbidden("Message is not in this channel".into()));
    }

    let already_pinned = sqlx::query_scalar::<_, bool>(
        r#"SELECT EXISTS (
               SELECT 1
               FROM dm_channel_pins
               WHERE dm_channel_id = $1 AND dm_message_id = $2
           )"#,
    )
    .bind(channel_id)
    .bind(body.message_id)
    .fetch_one(&mut *tx)
    .await?;

    if !already_pinned {
        let pin_count = sqlx::query_scalar::<_, i64>(
            "SELECT COUNT(*) FROM dm_channel_pins WHERE dm_channel_id = $1",
        )
        .bind(channel_id)
        .fetch_one(&mut *tx)
        .await?;
        if pin_count >= 50 {
            return Err(AppError::Validation(
                "This conversation already has the maximum of 50 pinned messages".into(),
            ));
        }
    }

    let inserted = sqlx::query(
        r#"INSERT INTO dm_channel_pins (dm_channel_id, dm_message_id, pinned_by_id)
           VALUES ($1, $2, $3)
           ON CONFLICT (dm_channel_id, dm_message_id) DO NOTHING"#,
    )
    .bind(channel_id)
    .bind(body.message_id)
    .bind(claims.sub)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    if inserted.rows_affected() > 0 {
        push_dm_event_to_members(
            &state,
            channel_id,
            &WsEvent::MessagePinUpdated {
                channel_id,
                message_id: body.message_id,
                pinned: true,
            },
        )
        .await?;
    }

    let row = sqlx::query_as::<_, DmMessageRow>(
        r#"SELECT m.id, m.channel_id, m.content, m.attachments, m.edited_at, m.created_at,
                  u.id as user_id, u.username, public_avatar_url(u.id, u.avatar_version, u.avatar_url) AS avatar_url
           FROM dm_messages m
           INNER JOIN users u ON m.user_id = u.id
           WHERE m.id = $1"#,
    )
    .bind(body.message_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("Message not found".into()))?;

    let mut message: MessageWithAuthor = row.into();
    attach_dm_message_details(&state, std::slice::from_mut(&mut message), claims.sub).await?;
    message.attachments = state
        .attachment_service
        .hydrate_attachments_for_output(&state.db, &state.jwt_secret, message.attachments.clone())
        .await?;
    Ok(Json(message))
}

async fn unpin_dm_message(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path((channel_id, message_id)): Path<(Uuid, Uuid)>,
) -> Result<Json<serde_json::Value>, AppError> {
    enforce_pin_rate_limit(&state.redis, claims.sub).await?;
    check_dm_access(&state, channel_id, claims.sub).await?;

    let deleted =
        sqlx::query("DELETE FROM dm_channel_pins WHERE dm_channel_id = $1 AND dm_message_id = $2")
            .bind(channel_id)
            .bind(message_id)
            .execute(&state.db)
            .await?;

    if deleted.rows_affected() == 0 {
        return Err(AppError::NotFound("Pinned message not found".into()));
    }

    push_dm_event_to_members(
        &state,
        channel_id,
        &WsEvent::MessagePinUpdated {
            channel_id,
            message_id,
            pinned: false,
        },
    )
    .await?;

    Ok(Json(serde_json::json!({ "ok": true })))
}

async fn edit_dm_message(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(message_id): Path<Uuid>,
    Json(body): Json<EditDmMessageRequest>,
) -> Result<Json<MessageWithAuthor>, AppError> {
    if !has_visible_text(&body.content) || exceeds_message_limit(&body.content) {
        return Err(AppError::Validation(
            "Message must be 1-4000 characters".into(),
        ));
    }

    let (owner_id, channel_id, previous_content) = sqlx::query_as::<_, (Uuid, Uuid, String)>(
        "SELECT user_id, channel_id, content FROM dm_messages WHERE id = $1",
    )
    .bind(message_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or(AppError::NotFound("DM message not found".into()))?;
    check_dm_access(&state, channel_id, claims.sub).await?;
    if owner_id != claims.sub {
        return Err(AppError::Forbidden(
            "Only author can edit DM message".into(),
        ));
    }
    ensure_can_reach_dm_peer(&state, channel_id, claims.sub).await?;
    enforce_rate_limit(
        &state.redis,
        format!("dm:edit:{}:{}", channel_id, claims.sub),
        state.message_rate_limit_max,
        Duration::from_secs(state.message_rate_limit_window_secs),
        "Message rate limit exceeded. Please slow down.",
    )
    .await?;

    let content = body.content.trim();
    // The cards belong to the links; an edit of the text around them keeps them.
    let links_changed = previewable_links(&previous_content) != previewable_links(content);
    let row = sqlx::query_as::<_, DmMessageRow>(
        r#"UPDATE dm_messages
           SET content = $1, edited_at = NOW(),
               link_previews = CASE WHEN $3 THEN NULL ELSE link_previews END
           WHERE id = $2
           RETURNING id, channel_id, content, attachments, edited_at, created_at,
                     user_id,
                     (SELECT username FROM users WHERE id = user_id) as username,
                     (SELECT public_avatar_url(u.id, u.avatar_version, u.avatar_url) FROM users u WHERE u.id = user_id) as avatar_url"#,
    )
    .bind(content)
    .bind(message_id)
    .bind(links_changed)
    .fetch_one(&state.db)
    .await?;

    let mut message: MessageWithAuthor = row.into();
    attach_dm_message_details(&state, std::slice::from_mut(&mut message), claims.sub).await?;
    message.attachments = state
        .attachment_service
        .hydrate_attachments_for_output(&state.db, &state.jwt_secret, message.attachments.clone())
        .await?;
    let event = WsEvent::MessageUpdated {
        channel_id,
        message: message.clone(),
        viewer_id: claims.sub,
    };
    // The author's other sessions need the edit too.
    if let Err(e) = push_dm_event_to_members(&state, channel_id, &event).await {
        tracing::warn!("Failed to push DM edit event to members: {}", e);
    }
    if links_changed {
        prepare_link_previews(&state, message_id, claims.sub, content);
    }
    Ok(Json(message))
}

async fn delete_dm_message(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(message_id): Path<Uuid>,
) -> Result<Json<serde_json::Value>, AppError> {
    enforce_message_delete_rate_limit(&state.redis, claims.sub).await?;
    let owner = sqlx::query_as::<_, (Uuid, Uuid)>(
        "SELECT user_id, channel_id FROM dm_messages WHERE id = $1",
    )
    .bind(message_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or(AppError::NotFound("DM message not found".into()))?;
    let (owner_id, channel_id) = owner;
    check_dm_access(&state, channel_id, claims.sub).await?;
    if owner_id != claims.sub {
        return Err(AppError::Forbidden(
            "Only author can delete DM message".into(),
        ));
    }

    let attachments = sqlx::query_scalar::<_, Option<serde_json::Value>>(
        "DELETE FROM dm_messages WHERE id = $1 RETURNING attachments",
    )
    .bind(message_id)
    .fetch_optional(&state.db)
    .await?
    .flatten();

    let event = WsEvent::MessageDeleted {
        channel_id,
        message_id,
    };
    if let Err(e) = push_dm_event_to_members(&state, channel_id, &event).await {
        tracing::warn!("Failed to push DM delete event to members: {}", e);
    }
    crate::routes::messages::release_deleted_message_uploads(&state, attachments.as_ref()).await;

    Ok(Json(
        serde_json::json!({ "message": "DM message deleted", "id": message_id }),
    ))
}

/// Reads the pages the message links to in the background and shows their cards to all members.
fn prepare_link_previews(state: &Arc<AppState>, message_id: Uuid, author_id: Uuid, content: &str) {
    let (state, content) = (state.clone(), content.to_string());
    tokio::spawn(async move {
        let source = MessageSource::DirectMessage;
        let shown = match store_link_previews(&state, source, message_id, author_id, &content).await
        {
            Ok(true) => publish_dm_message(&state, message_id, author_id)
                .await
                .map(|_| ()),
            Ok(false) => Ok(()),
            Err(error) => Err(error),
        };
        if let Err(error) = shown {
            tracing::warn!("Adding link previews to a direct message failed: {error}");
        }
    });
}

/// Sends the message as it is now to every member of the conversation.
async fn publish_dm_message(
    state: &Arc<AppState>,
    message_id: Uuid,
    viewer_id: Uuid,
) -> Result<MessageWithAuthor, AppError> {
    let mut message = load_dm_message_with_author(&state.db, message_id).await?;
    attach_dm_message_details(state, std::slice::from_mut(&mut message), viewer_id).await?;
    hydrate_dm_attachments(state, std::slice::from_mut(&mut message)).await?;
    let event = WsEvent::MessageUpdated {
        channel_id: message.channel_id,
        message: message.clone(),
        viewer_id,
    };
    push_dm_event_to_members(state, message.channel_id, &event).await?;
    Ok(message)
}

/// DELETE /api/dm/messages/item/:message_id/link-previews — the author takes the cards off.
async fn remove_dm_link_previews(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(message_id): Path<Uuid>,
) -> Result<Json<MessageWithAuthor>, AppError> {
    let (channel_id, author_id): (Uuid, Uuid) =
        sqlx::query_as("SELECT channel_id, user_id FROM dm_messages WHERE id = $1")
            .bind(message_id)
            .fetch_optional(&state.db)
            .await?
            .ok_or(AppError::NotFound("DM message not found".into()))?;
    check_dm_access(&state, channel_id, claims.sub).await?;
    if claims.sub != author_id {
        return Err(AppError::Forbidden(
            "Only the author can remove link previews".into(),
        ));
    }
    hide_link_previews(&state.db, MessageSource::DirectMessage, message_id).await?;
    Ok(Json(
        publish_dm_message(&state, message_id, claims.sub).await?,
    ))
}

async fn load_dm_message_with_author(
    db: &sqlx::PgPool,
    message_id: Uuid,
) -> Result<MessageWithAuthor, AppError> {
    let row = sqlx::query_as::<_, DmMessageRow>(
        r#"SELECT m.id, m.channel_id, m.content, m.attachments, m.edited_at, m.created_at,
                  u.id as user_id, u.username, public_avatar_url(u.id, u.avatar_version, u.avatar_url) AS avatar_url
           FROM dm_messages m
           INNER JOIN users u ON m.user_id = u.id
           WHERE m.id = $1"#,
    )
    .bind(message_id)
    .fetch_optional(db)
    .await?
    .ok_or(AppError::NotFound("DM message not found".into()))?;
    Ok(row.into())
}

async fn add_dm_reaction(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(message_id): Path<Uuid>,
    Json(body): Json<AddDmReactionRequest>,
) -> Result<Json<MessageWithAuthor>, AppError> {
    let emoji = normalize_reaction_emoji(&body.emoji)?;
    enforce_reaction_rate_limit(&state.redis, claims.sub).await?;
    let channel_id: Uuid = sqlx::query_scalar("SELECT channel_id FROM dm_messages WHERE id = $1")
        .bind(message_id)
        .fetch_optional(&state.db)
        .await?
        .ok_or(AppError::NotFound("DM message not found".into()))?;

    check_dm_access(&state, channel_id, claims.sub).await?;
    ensure_can_reach_dm_peer(&state, channel_id, claims.sub).await?;

    let mut tx = state.db.begin().await?;
    let locked_channel_id: Uuid =
        sqlx::query_scalar("SELECT channel_id FROM dm_messages WHERE id = $1 FOR UPDATE")
            .bind(message_id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or(AppError::NotFound("DM message not found".into()))?;
    if locked_channel_id != channel_id {
        return Err(AppError::Forbidden("DM message channel changed".into()));
    }

    let emoji_already_present = sqlx::query_scalar::<_, bool>(
        r#"SELECT EXISTS (
               SELECT 1
               FROM dm_message_reactions
               WHERE message_id = $1 AND emoji = $2
           )"#,
    )
    .bind(message_id)
    .bind(&emoji)
    .fetch_one(&mut *tx)
    .await?;

    if !emoji_already_present {
        let distinct_emoji_count = sqlx::query_scalar::<_, i64>(
            "SELECT COUNT(DISTINCT emoji) FROM dm_message_reactions WHERE message_id = $1",
        )
        .bind(message_id)
        .fetch_one(&mut *tx)
        .await?;
        if distinct_emoji_count >= 20 {
            return Err(AppError::Validation(
                "This message already has the maximum of 20 different reactions".into(),
            ));
        }
    }

    sqlx::query(
        r#"INSERT INTO dm_message_reactions (message_id, user_id, emoji)
           VALUES ($1, $2, $3)
           ON CONFLICT (message_id, user_id, emoji) DO NOTHING"#,
    )
    .bind(message_id)
    .bind(claims.sub)
    .bind(&emoji)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    let mut message = load_dm_message_with_author(&state.db, message_id).await?;
    attach_dm_message_details(&state, std::slice::from_mut(&mut message), claims.sub).await?;
    message.attachments = state
        .attachment_service
        .hydrate_attachments_for_output(&state.db, &state.jwt_secret, message.attachments.clone())
        .await?;
    let event = WsEvent::MessageUpdated {
        channel_id,
        message: message.clone(),
        viewer_id: claims.sub,
    };
    if let Err(e) = push_dm_event_to_members(&state, channel_id, &event).await {
        tracing::warn!("Failed to push DM reaction event to members: {}", e);
    }
    Ok(Json(message))
}

async fn remove_dm_reaction(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(message_id): Path<Uuid>,
    Query(query): Query<RemoveDmReactionQuery>,
) -> Result<Json<MessageWithAuthor>, AppError> {
    let emoji = normalize_reaction_emoji(&query.emoji)?;
    enforce_reaction_rate_limit(&state.redis, claims.sub).await?;
    let channel_id: Uuid = sqlx::query_scalar("SELECT channel_id FROM dm_messages WHERE id = $1")
        .bind(message_id)
        .fetch_optional(&state.db)
        .await?
        .ok_or(AppError::NotFound("DM message not found".into()))?;

    check_dm_access(&state, channel_id, claims.sub).await?;

    sqlx::query(
        r#"DELETE FROM dm_message_reactions
           WHERE message_id = $1 AND user_id = $2 AND emoji = $3"#,
    )
    .bind(message_id)
    .bind(claims.sub)
    .bind(&emoji)
    .execute(&state.db)
    .await?;

    let mut message = load_dm_message_with_author(&state.db, message_id).await?;
    attach_dm_message_details(&state, std::slice::from_mut(&mut message), claims.sub).await?;
    message.attachments = state
        .attachment_service
        .hydrate_attachments_for_output(&state.db, &state.jwt_secret, message.attachments.clone())
        .await?;
    let event = WsEvent::MessageUpdated {
        channel_id,
        message: message.clone(),
        viewer_id: claims.sub,
    };
    if let Err(e) = push_dm_event_to_members(&state, channel_id, &event).await {
        tracing::warn!("Failed to push DM reaction removal event to members: {}", e);
    }
    Ok(Json(message))
}

async fn check_dm_access(
    state: &AppState,
    channel_id: Uuid,
    user_id: Uuid,
) -> Result<(), AppError> {
    let is_member = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM dm_channel_members WHERE channel_id = $1 AND user_id = $2",
    )
    .bind(channel_id)
    .bind(user_id)
    .fetch_one(&state.db)
    .await?;
    if is_member == 0 {
        return Err(AppError::Forbidden("No access to this DM channel".into()));
    }
    Ok(())
}

async fn mark_dm_read(
    state: &AppState,
    channel_id: Uuid,
    user_id: Uuid,
    last_read_message_id: Option<Uuid>,
) -> Result<(), AppError> {
    sqlx::query(
        r#"INSERT INTO dm_channel_reads (channel_id, user_id, last_read_message_id, read_at)
           VALUES ($1, $2, $3, NOW())
           ON CONFLICT (channel_id, user_id)
           DO UPDATE SET last_read_message_id = EXCLUDED.last_read_message_id, read_at = NOW()"#,
    )
    .bind(channel_id)
    .bind(user_id)
    .bind(last_read_message_id)
    .execute(&state.db)
    .await?;
    Ok(())
}

async fn publish_dm_read(
    state: &Arc<AppState>,
    channel_id: Uuid,
    user_id: Uuid,
    last_read_message_id: Option<Uuid>,
) {
    crate::ws::publish_user_event(
        state,
        user_id,
        WsEvent::DmRead {
            channel_id,
            user_id,
            last_read_message_id,
        },
    )
    .await;
}
