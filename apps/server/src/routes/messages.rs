use axum::{
    extract::{Path, Query, State},
    middleware,
    routing::{delete, get},
    Extension, Json, Router,
};
use sqlx::{Postgres, QueryBuilder};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;
use uuid::Uuid;

use crate::{
    errors::AppError,
    middleware::auth::{require_auth_and_current_legal_consent, Claims},
    models::{
        EditMessageRequest, MessageAuthor, MessageQuery, MessageReactionSummary,
        MessageReactionUser, MessageWithAuthor, SendMessageRequest,
    },
    services::{
        automod,
        idempotency::normalize_client_request_id,
        link_previews::{
            attach_link_previews, hide_link_previews, previewable_links, store_link_previews,
        },
        message_content::{exceeds_message_limit, has_visible_text, MessageSource},
        moderation,
        permissions::{self, Permissions, ServerPermissionSnapshot},
        rate_limit::{
            enforce_message_delete_rate_limit, enforce_pin_rate_limit, enforce_rate_limit,
            enforce_reaction_rate_limit,
        },
        replies::attach_replies,
    },
    ws::WsEvent,
    AppState,
};

#[derive(Debug, serde::Deserialize)]
struct PinMessageRequest {
    message_id: Uuid,
}

#[derive(Debug, serde::Deserialize)]
struct AddReactionRequest {
    emoji: String,
}

#[derive(Debug, serde::Deserialize)]
struct RemoveReactionQuery {
    emoji: String,
}

pub fn router(state: Arc<AppState>) -> Router<Arc<AppState>> {
    Router::new()
        .route(
            "/item/{message_id}",
            delete(delete_message).patch(edit_message),
        )
        .route(
            "/item/{message_id}/reactions",
            axum::routing::post(add_message_reaction).delete(remove_message_reaction),
        )
        .route(
            "/item/{message_id}/link-previews",
            delete(remove_link_previews),
        )
        .route("/{channel_id}/search", get(search_messages))
        .route("/servers/{server_id}/search", get(search_server_messages))
        .route(
            "/{channel_id}/pins",
            get(list_channel_pins).post(pin_channel_message),
        )
        .route(
            "/{channel_id}/pins/{message_id}",
            delete(unpin_channel_message),
        )
        .route("/{channel_id}", get(get_messages).post(send_message))
        .route_layer(middleware::from_fn_with_state(
            state,
            require_auth_and_current_legal_consent,
        ))
}

fn escape_ilike_pattern(input: &str) -> String {
    input
        .replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_")
}

fn is_mass_mention_boundary_char(ch: Option<char>) -> bool {
    match ch {
        None => true,
        Some(c) => !(c.is_ascii_alphanumeric() || c == '_'),
    }
}

fn mass_mention_token_len_at(content: &str, at_index: usize) -> Option<usize> {
    if !content[at_index..].starts_with('@') {
        return None;
    }
    let next_index = at_index + '@'.len_utf8();
    if next_index >= content.len() {
        return None;
    }

    let prev_char = content[..at_index].chars().next_back();
    if !is_mass_mention_boundary_char(prev_char) {
        return None;
    }

    for token in ["everyone", "here"] {
        let Some(candidate) = content[next_index..].get(..token.len()) else {
            continue;
        };
        if !candidate.eq_ignore_ascii_case(token) {
            continue;
        }
        let after_char = content[next_index + token.len()..].chars().next();
        if is_mass_mention_boundary_char(after_char) {
            return Some(token.len());
        }
    }

    None
}

fn neutralize_mass_mentions(content: &str) -> String {
    let mut result = String::with_capacity(content.len() + 8);
    let mut idx = 0usize;

    while idx < content.len() {
        let ch = content[idx..]
            .chars()
            .next()
            .expect("valid UTF-8 character boundary");
        let ch_len = ch.len_utf8();

        if ch == '@' {
            if let Some(token_len) = mass_mention_token_len_at(content, idx) {
                let start = idx + 1;
                let end = start + token_len;
                result.push('@');
                result.push('\u{200B}');
                result.push_str(&content[start..end]);
                idx = end;
                continue;
            }
        }

        result.push(ch);
        idx += ch_len;
    }

    result
}

/// Whether the text holds an `@everyone` or `@here` that was not neutralized.
fn contains_mass_mention(content: &str) -> bool {
    content
        .char_indices()
        .any(|(index, ch)| ch == '@' && mass_mention_token_len_at(content, index).is_some())
}

fn can_use_mass_mentions(perms: Permissions) -> bool {
    perms.contains(Permissions::MANAGE_SERVER) || perms.contains(Permissions::MANAGE_MESSAGES)
}

fn audit_content_preview(content: &str) -> (String, bool) {
    let mut out = String::new();
    let mut chars = content.chars();
    for _ in 0..160 {
        let Some(ch) = chars.next() else {
            return (out, false);
        };
        out.push(ch);
    }
    (out, chars.next().is_some())
}

#[derive(Debug, serde::Deserialize)]
pub(super) struct MessageSearchQuery {
    q: Option<String>,
    limit: Option<i64>,
    from: Option<String>,
    has_attachment: Option<bool>,
    /// Only messages of the last so many days.
    days: Option<i32>,
}

/// What a search asks for, ready for the query. Shared by channels, servers and DMs.
pub(super) struct MessageSearch {
    pattern: Option<String>,
    author_pattern: Option<String>,
    has_attachment: bool,
    days: Option<i32>,
    pub(super) limit: i64,
}

impl MessageSearchQuery {
    /// `None` when there is nothing to search for; a time span alone is not enough.
    pub(super) fn search(&self) -> Option<MessageSearch> {
        let term = self.q.as_deref().unwrap_or("").trim();
        let author = self.from.as_deref().unwrap_or("").trim();
        let author = author.trim_start_matches('@');
        let has_attachment = self.has_attachment.unwrap_or(false);
        if term.is_empty() && author.is_empty() && !has_attachment {
            return None;
        }
        let pattern =
            |text: &str| (!text.is_empty()).then(|| format!("%{}%", escape_ilike_pattern(text)));
        Some(MessageSearch {
            pattern: pattern(term),
            author_pattern: pattern(author),
            has_attachment,
            days: self.days.map(|days| days.clamp(1, 3650)),
            limit: self.limit.unwrap_or(100).clamp(1, 200),
        })
    }
}

/// Intermediate row type for JOIN query result
#[derive(sqlx::FromRow)]
struct MessageRow {
    id: Uuid,
    channel_id: Uuid,
    content: String,
    attachments: Option<serde_json::Value>,
    edited_at: Option<crate::timestamp::Timestamp>,
    created_at: crate::timestamp::Timestamp,
    user_id: Uuid,
    username: String,
    avatar_url: Option<String>,
    role_color: Option<String>,
}

async fn find_message_by_client_request_id(
    state: &Arc<AppState>,
    channel_id: Uuid,
    user_id: Uuid,
    client_request_id: &str,
) -> Result<Option<MessageRow>, AppError> {
    Ok(sqlx::query_as::<_, MessageRow>(
        r#"SELECT m.id, m.channel_id, m.content, m.attachments, m.edited_at, m.created_at,
                  u.id AS user_id, u.username, public_avatar_url(u.id, u.avatar_version, u.avatar_url) AS avatar_url,
                  (
                      SELECT sr.color
                      FROM server_roles sr
                      INNER JOIN server_member_roles smr ON sr.id = smr.role_id
                      INNER JOIN channels c ON c.server_id = sr.server_id
                      WHERE smr.user_id = m.user_id
                        AND c.id = m.channel_id
                        AND sr.color IS NOT NULL
                      ORDER BY sr.position ASC
                      LIMIT 1
                  ) AS role_color
           FROM messages m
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

impl From<MessageRow> for MessageWithAuthor {
    fn from(row: MessageRow) -> Self {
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
                role_color: row.role_color,
            },
            reactions: Vec::new(),
            reply_to: None,
            link_previews: Vec::new(),
        }
    }
}

#[derive(sqlx::FromRow)]
struct MessageReactionRow {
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
async fn attach_message_details(
    state: &AppState,
    messages: &mut [MessageWithAuthor],
    viewer_id: Uuid,
) -> Result<(), AppError> {
    if messages.is_empty() {
        return Ok(());
    }

    let message_ids: Vec<Uuid> = messages.iter().map(|m| m.id).collect();
    let rows = sqlx::query_as::<_, MessageReactionRow>(
        r#"SELECT mr.message_id,
                  mr.emoji,
                  COUNT(*)::BIGINT AS count,
                  BOOL_OR(mr.user_id = $2) AS reacted,
                  ARRAY_AGG(u.username ORDER BY mr.created_at ASC) AS usernames
           FROM message_reactions mr
           INNER JOIN users u ON u.id = mr.user_id
          WHERE mr.message_id = ANY($1)
           GROUP BY mr.message_id, mr.emoji
           ORDER BY mr.message_id ASC, MIN(mr.created_at) ASC"#,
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
    attach_replies(&state.db, messages, MessageSource::Channel).await?;
    attach_link_previews(state, messages, MessageSource::Channel).await
}

async fn hydrate_message_attachments(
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

/// Which page of a conversation a request asks for.
#[derive(Clone, Copy)]
pub(super) enum PagePosition {
    Latest,
    Before(Uuid),
    After(Uuid),
    Around(Uuid),
}

impl PagePosition {
    pub(super) fn from_query(query: &MessageQuery) -> Result<Self, AppError> {
        match (query.before, query.after, query.around) {
            (None, None, None) => Ok(Self::Latest),
            (Some(id), None, None) => Ok(Self::Before(id)),
            (None, Some(id), None) => Ok(Self::After(id)),
            (None, None, Some(id)) => Ok(Self::Around(id)),
            _ => Err(AppError::Validation(
                "Choose only one of before, after and around".into(),
            )),
        }
    }
}

/// The ids of one page of a channel (`messages`) or a direct conversation (`dm_messages`). A page
/// around a message has up to half of its messages before it, the rest from it on.
pub(super) async fn message_page_ids(
    db: &sqlx::PgPool,
    table: &'static str,
    channel_id: Uuid,
    position: PagePosition,
    limit: Option<i64>,
) -> Result<Vec<Uuid>, AppError> {
    let limit = limit.unwrap_or(50).clamp(1, 100);
    let (cursor_id, parts) = match position {
        PagePosition::Latest => (None, vec![("", "DESC", limit)]),
        PagePosition::Before(id) => (Some(id), vec![("<", "DESC", limit)]),
        PagePosition::After(id) => (Some(id), vec![(">", "ASC", limit)]),
        PagePosition::Around(id) => (
            Some(id),
            vec![("<", "DESC", limit / 2), (">=", "ASC", limit - limit / 2)],
        ),
    };
    let mut cursor: Option<(crate::timestamp::Timestamp, Uuid)> = None;
    if let Some(id) = cursor_id {
        let mut query = QueryBuilder::<Postgres>::new("SELECT created_at, id FROM ");
        query.push(table).push(" WHERE channel_id = ");
        query.push_bind(channel_id).push(" AND id = ").push_bind(id);
        cursor = query.build_query_as().fetch_optional(db).await?;
        if cursor.is_none() {
            return match position {
                PagePosition::Before(_) => Ok(Vec::new()),
                _ => Err(AppError::NotFound(
                    "Message not found in this channel".into(),
                )),
            };
        }
    }

    let mut query = QueryBuilder::<Postgres>::new("");
    for (index, (comparison, order, limit)) in parts.into_iter().enumerate() {
        query.push(if index > 0 { " UNION ALL " } else { "" });
        query.push("(SELECT id FROM ").push(table);
        query.push(" WHERE channel_id = ").push_bind(channel_id);
        if let Some((created_at, id)) = cursor {
            query.push(" AND (created_at, id) ").push(comparison);
            query.push(" (").push_bind(created_at);
            query.push(", ").push_bind(id).push(")");
        }
        query.push(" ORDER BY created_at ").push(order);
        query.push(", id ").push(order);
        query.push(" LIMIT ").push_bind(limit).push(")");
    }
    Ok(query.build_query_scalar().fetch_all(db).await?)
}

/// GET /api/messages/:channel_id?before=uuid|after=uuid|around=uuid&limit=50 — get paginated messages.
async fn get_messages(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(channel_id): Path<Uuid>,
    Query(query): Query<MessageQuery>,
) -> Result<Json<Vec<MessageWithAuthor>>, AppError> {
    check_channel_access(&state, channel_id, claims.sub).await?;

    let position = PagePosition::from_query(&query)?;
    let ids = message_page_ids(&state.db, "messages", channel_id, position, query.limit).await?;
    let rows = sqlx::query_as::<_, MessageRow>(
        r#"SELECT m.id, m.channel_id, m.content, m.attachments, m.edited_at, m.created_at,
                  u.id as user_id, u.username, public_avatar_url(u.id, u.avatar_version, u.avatar_url) AS avatar_url,
                  (
                      SELECT sr.color
                      FROM server_roles sr
                      INNER JOIN server_member_roles smr ON sr.id = smr.role_id
                      INNER JOIN channels c ON c.server_id = sr.server_id
                      WHERE smr.user_id = m.user_id
                        AND c.id = m.channel_id
                        AND sr.color IS NOT NULL
                      ORDER BY sr.position ASC
                      LIMIT 1
                  ) as role_color
           FROM messages m
           INNER JOIN users u ON m.user_id = u.id
           WHERE m.id = ANY($1)
           ORDER BY m.created_at ASC, m.id ASC"#,
    )
    .bind(&ids)
    .fetch_all(&state.db)
    .await?;

    let mut result: Vec<MessageWithAuthor> = rows.into_iter().map(Into::into).collect();
    attach_message_details(&state, &mut result, claims.sub).await?;
    hydrate_message_attachments(&state, &mut result).await?;

    Ok(Json(result))
}

/// Per user and conversation. The client spaces its searches to stay below this; see
/// `useMessageSearch.ts`.
pub(super) const SEARCH_RATE_LIMIT_PER_MINUTE: usize = 30;

/// Adds only the conditions a search uses: `ILIKE` on exactly this expression can use the trigram
/// index (migration 070), while a branch on an empty parameter would not. The expression makes the
/// Turkish I/ı and İ/i match each other in both directions.
pub(super) fn push_message_search_filters(
    builder: &mut QueryBuilder<Postgres>,
    search: &MessageSearch,
) {
    if let Some(pattern) = &search.pattern {
        builder.push(" AND translate(m.content, 'İIı', 'iii') ILIKE ");
        builder.push_bind(pattern.replace(['İ', 'I', 'ı'], "i"));
        builder.push(r" ESCAPE '\'");
    }
    if let Some(author_pattern) = &search.author_pattern {
        builder.push(" AND u.username ILIKE ");
        builder.push_bind(author_pattern.clone());
        builder.push(r" ESCAPE '\'");
    }
    if search.has_attachment {
        builder.push(
            " AND jsonb_typeof(m.attachments) = 'array' AND jsonb_array_length(m.attachments) > 0",
        );
    }
    if let Some(days) = search.days {
        builder.push(" AND m.created_at > NOW() - make_interval(days => ");
        builder.push_bind(days).push(")");
    }
}

/// GET /api/messages/:channel_id/search?q=...&limit=100 — search messages in a channel.
async fn search_messages(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(channel_id): Path<Uuid>,
    Query(query): Query<MessageSearchQuery>,
) -> Result<Json<Vec<MessageWithAuthor>>, AppError> {
    check_channel_access(&state, channel_id, claims.sub).await?;
    enforce_rate_limit(
        &state.redis,
        format!("messages:search:{}:{}", claims.sub, channel_id),
        SEARCH_RATE_LIMIT_PER_MINUTE,
        Duration::from_secs(60),
        "Search rate limit exceeded. Please slow down.",
    )
    .await?;

    let Some(search) = query.search() else {
        return Ok(Json(vec![]));
    };
    find_messages(&state, claims.sub, &[channel_id], &search).await
}

/// GET /api/messages/servers/:server_id/search?q=... — search the channels of a server that the
/// caller can see.
async fn search_server_messages(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(server_id): Path<Uuid>,
    Query(query): Query<MessageSearchQuery>,
) -> Result<Json<Vec<MessageWithAuthor>>, AppError> {
    let snapshot =
        ServerPermissionSnapshot::load(&state.db, server_id, Some(&[claims.sub])).await?;
    if !snapshot.is_member(claims.sub) {
        return Err(AppError::NotFound("Server not found".into()));
    }
    enforce_rate_limit(
        &state.redis,
        format!("messages:search:server:{}:{}", claims.sub, server_id),
        SEARCH_RATE_LIMIT_PER_MINUTE,
        Duration::from_secs(60),
        "Search rate limit exceeded. Please slow down.",
    )
    .await?;
    let Some(search) = query.search() else {
        return Ok(Json(vec![]));
    };
    let mut channels =
        sqlx::query_scalar::<_, Uuid>("SELECT id FROM channels WHERE server_id = $1")
            .bind(server_id)
            .fetch_all(&state.db)
            .await?;
    channels.retain(|channel_id| {
        snapshot
            .channel_permissions(*channel_id, claims.sub)
            .contains(Permissions::VIEW_SERVER)
    });
    find_messages(&state, claims.sub, &channels, &search).await
}

/// The newest matches of the channels, oldest first. The caller has checked who may see them.
///
/// Measured on 1.2 million messages, 1 million of them in the 40 channels of the searched server:
/// a rare word took under 1 ms, a word in every third message 0.45 s, and one or two letters,
/// which the trigram index cannot help with, 0.6 s (20 ms within the last 7 days).
async fn find_messages(
    state: &Arc<AppState>,
    user_id: Uuid,
    channel_ids: &[Uuid],
    search: &MessageSearch,
) -> Result<Json<Vec<MessageWithAuthor>>, AppError> {
    let mut builder = QueryBuilder::<Postgres>::new(
        r#"SELECT m.id, m.channel_id, m.content, m.attachments, m.edited_at, m.created_at,
                  u.id as user_id, u.username, public_avatar_url(u.id, u.avatar_version, u.avatar_url) AS avatar_url,
                  (
                      SELECT sr.color 
                      FROM server_roles sr 
                      INNER JOIN server_member_roles smr ON sr.id = smr.role_id 
                      INNER JOIN channels c ON c.server_id = sr.server_id
                      WHERE smr.user_id = m.user_id 
                        AND c.id = m.channel_id
                        AND sr.color IS NOT NULL 
                      ORDER BY sr.position ASC 
                      LIMIT 1
                  ) as role_color
           FROM messages m
           INNER JOIN users u ON m.user_id = u.id
           WHERE m.channel_id "#,
    );
    match channel_ids {
        // A plain comparison can read the channel's messages in order.
        [channel_id] => builder.push("= ").push_bind(*channel_id),
        _ => builder
            .push("= ANY(")
            .push_bind(channel_ids.to_vec())
            .push(")"),
    };
    push_message_search_filters(&mut builder, search);
    builder.push(" ORDER BY m.created_at DESC LIMIT ");
    builder.push_bind(search.limit);
    let rows = builder
        .build_query_as::<MessageRow>()
        .fetch_all(&state.db)
        .await?;

    let mut result: Vec<MessageWithAuthor> = rows.into_iter().rev().map(Into::into).collect();
    attach_message_details(state, &mut result, user_id).await?;
    hydrate_message_attachments(state, &mut result).await?;
    Ok(Json(result))
}

/// GET /api/messages/:channel_id/pins — list pinned messages.
async fn list_channel_pins(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(channel_id): Path<Uuid>,
) -> Result<Json<Vec<MessageWithAuthor>>, AppError> {
    check_channel_access(&state, channel_id, claims.sub).await?;

    let rows = sqlx::query_as::<_, MessageRow>(
        r#"SELECT m.id, m.channel_id, m.content, m.attachments, m.edited_at, m.created_at,
                  u.id as user_id, u.username, public_avatar_url(u.id, u.avatar_version, u.avatar_url) AS avatar_url,
                  (
                      SELECT sr.color 
                      FROM server_roles sr 
                      INNER JOIN server_member_roles smr ON sr.id = smr.role_id 
                      INNER JOIN channels c ON c.server_id = sr.server_id
                      WHERE smr.user_id = m.user_id 
                        AND c.id = m.channel_id
                        AND sr.color IS NOT NULL 
                      ORDER BY sr.position ASC 
                      LIMIT 1
                  ) as role_color
           FROM channel_pins p
           INNER JOIN messages m ON p.message_id = m.id
           INNER JOIN users u ON m.user_id = u.id
           WHERE p.channel_id = $1
           ORDER BY p.pinned_at DESC
           LIMIT 50"#,
    )
    .bind(channel_id)
    .fetch_all(&state.db)
    .await?;

    let mut result: Vec<MessageWithAuthor> = rows.into_iter().map(Into::into).collect();
    attach_message_details(&state, &mut result, claims.sub).await?;
    hydrate_message_attachments(&state, &mut result).await?;
    Ok(Json(result))
}

/// POST /api/messages/:channel_id/pins — pin a message (server owner/admin only).
async fn pin_channel_message(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(channel_id): Path<Uuid>,
    Json(body): Json<PinMessageRequest>,
) -> Result<Json<MessageWithAuthor>, AppError> {
    enforce_pin_rate_limit(&state.redis, claims.sub).await?;
    check_channel_access(&state, channel_id, claims.sub).await?;
    permissions::ensure_channel_permission(
        &state.db,
        channel_id,
        claims.sub,
        Permissions::MANAGE_PINS,
    )
    .await?;

    let mut tx = state.db.begin().await?;
    let server_id: Uuid =
        sqlx::query_scalar("SELECT server_id FROM channels WHERE id = $1 FOR UPDATE")
            .bind(channel_id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::NotFound("Channel not found".into()))?;

    let msg_channel: Option<Uuid> =
        sqlx::query_scalar("SELECT channel_id FROM messages WHERE id = $1")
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
               FROM channel_pins
               WHERE channel_id = $1 AND message_id = $2
           )"#,
    )
    .bind(channel_id)
    .bind(body.message_id)
    .fetch_one(&mut *tx)
    .await?;

    if !already_pinned {
        let pin_count =
            sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM channel_pins WHERE channel_id = $1")
                .bind(channel_id)
                .fetch_one(&mut *tx)
                .await?;
        if pin_count >= 50 {
            return Err(AppError::Validation(
                "This channel already has the maximum of 50 pinned messages".into(),
            ));
        }
    }

    let inserted = sqlx::query(
        r#"INSERT INTO channel_pins (channel_id, message_id, pinned_by_id)
           VALUES ($1, $2, $3)
           ON CONFLICT (channel_id, message_id) DO NOTHING"#,
    )
    .bind(channel_id)
    .bind(body.message_id)
    .bind(claims.sub)
    .execute(&mut *tx)
    .await?;

    if inserted.rows_affected() > 0 {
        crate::services::audit::log_in_transaction(
            &mut tx,
            claims.sub,
            Some(server_id),
            "message_pin",
            "message",
            Some(body.message_id),
            Some(serde_json::json!({ "channel_id": channel_id })),
        )
        .await?;
    }
    tx.commit().await?;

    if inserted.rows_affected() > 0 {
        crate::ws::publish_event(
            &state,
            WsEvent::MessagePinUpdated {
                channel_id,
                message_id: body.message_id,
                pinned: true,
            },
        )
        .await;
    }

    let row = sqlx::query_as::<_, MessageRow>(
        r#"SELECT m.id, m.channel_id, m.content, m.attachments, m.edited_at, m.created_at,
                  u.id as user_id, u.username, public_avatar_url(u.id, u.avatar_version, u.avatar_url) AS avatar_url,
                  (
                      SELECT sr.color 
                      FROM server_roles sr 
                      INNER JOIN server_member_roles smr ON sr.id = smr.role_id 
                      INNER JOIN channels c ON c.server_id = sr.server_id
                      WHERE smr.user_id = m.user_id 
                        AND c.id = m.channel_id
                        AND sr.color IS NOT NULL 
                      ORDER BY sr.position ASC 
                      LIMIT 1
                  ) as role_color
           FROM messages m
           INNER JOIN users u ON m.user_id = u.id
           WHERE m.id = $1"#,
    )
    .bind(body.message_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("Message not found".into()))?;

    let mut msg_with_author: MessageWithAuthor = row.into();
    attach_message_details(
        &state,
        std::slice::from_mut(&mut msg_with_author),
        claims.sub,
    )
    .await?;
    msg_with_author.attachments = state
        .attachment_service
        .hydrate_attachments_for_output(
            &state.db,
            &state.jwt_secret,
            msg_with_author.attachments.clone(),
        )
        .await?;

    Ok(Json(msg_with_author))
}

/// DELETE /api/messages/:channel_id/pins/:message_id — unpin a message (server owner/admin only).
async fn unpin_channel_message(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path((channel_id, message_id)): Path<(Uuid, Uuid)>,
) -> Result<Json<serde_json::Value>, AppError> {
    enforce_pin_rate_limit(&state.redis, claims.sub).await?;
    check_channel_access(&state, channel_id, claims.sub).await?;
    permissions::ensure_channel_permission(
        &state.db,
        channel_id,
        claims.sub,
        Permissions::MANAGE_PINS,
    )
    .await?;

    let deleted = sqlx::query("DELETE FROM channel_pins WHERE channel_id = $1 AND message_id = $2")
        .bind(channel_id)
        .bind(message_id)
        .execute(&state.db)
        .await?;

    if deleted.rows_affected() == 0 {
        return Err(AppError::NotFound("Pinned message not found".into()));
    }

    let server_id: Uuid = sqlx::query_scalar("SELECT server_id FROM channels WHERE id = $1")
        .bind(channel_id)
        .fetch_one(&state.db)
        .await?;

    crate::services::audit::log(
        &state.db,
        claims.sub,
        Some(server_id),
        "message_unpin",
        "message",
        Some(message_id),
        Some(serde_json::json!({ "channel_id": channel_id })),
    )
    .await?;

    crate::ws::publish_event(
        &state,
        WsEvent::MessagePinUpdated {
            channel_id,
            message_id,
            pinned: false,
        },
    )
    .await;

    Ok(Json(serde_json::json!({ "ok": true })))
}

/// POST /api/messages/:channel_id — send a message.
async fn send_message(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(channel_id): Path<Uuid>,
    Json(body): Json<SendMessageRequest>,
) -> Result<Json<MessageWithAuthor>, AppError> {
    check_channel_access(&state, channel_id, claims.sub).await?;
    let channel_perms =
        permissions::get_user_channel_permissions(&state.db, channel_id, claims.sub).await?;
    if !channel_perms.contains(Permissions::SEND_MESSAGES) {
        return Err(AppError::Forbidden("Missing required permission".into()));
    }
    let server_id = server_id_for_channel(&state.db, channel_id).await?;
    moderation::ensure_not_timed_out(&state.db, server_id, claims.sub).await?;

    let client_request_id = normalize_client_request_id(body.client_request_id.as_deref())?;
    let raw_content = body.content.unwrap_or_default();
    let content = if can_use_mass_mentions(channel_perms) {
        raw_content
    } else {
        neutralize_mass_mentions(&raw_content)
    };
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
        find_message_by_client_request_id(&state, channel_id, claims.sub, request_id).await?
    } else {
        None
    };
    if let Some(row) = replayed_row {
        if row.content != content || row.attachments != normalized_attachments {
            return Err(AppError::Conflict(
                "client_request_id was already used for a different message".into(),
            ));
        }
        let mut message: MessageWithAuthor = row.into();
        attach_message_details(&state, std::slice::from_mut(&mut message), claims.sub).await?;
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
        format!("message:channel:{}:{}", channel_id, claims.sub),
        state.message_rate_limit_max,
        Duration::from_secs(state.message_rate_limit_window_secs),
        "Message rate limit exceeded. Please slow down.",
    )
    .await?;

    if let Some(matched) =
        automod::evaluate_message(&state.db, server_id, channel_id, claims.sub, &content).await?
    {
        automod::log_blocked_message(
            &state.db, claims.sub, server_id, channel_id, &matched, &content,
        )
        .await?;
        return Err(AppError::Forbidden(format!(
            "Message blocked by AutoMod rule: {}",
            matched.rule_name
        )));
    }
    moderation::enforce_message_raid_protection(
        &state.redis,
        &state.db,
        server_id,
        channel_id,
        claims.sub,
        &content,
    )
    .await?;

    let mention_everyone = can_use_mass_mentions(channel_perms) && contains_mass_mention(&content);
    let mentioned_ids = crate::services::mentions::resolve_mentions(
        &state.db, server_id, channel_id, claims.sub, &content,
    )
    .await?;

    let mut tx = state.db.begin().await?;
    crate::services::attachment_release::lock_uploads_for_message(
        &mut tx,
        claims.sub,
        normalized_attachments.as_ref(),
    )
    .await?;

    // Insert and fetch with author in one round-trip using CTE. The answered message must be in
    // the same channel; one that is gone leaves a reply to a deleted message, so nothing is lost.
    let inserted_row = sqlx::query_as::<_, MessageRow>(
        r#"WITH new_msg AS (
               INSERT INTO messages (
                   id, channel_id, user_id, content, attachments, client_request_id, created_at,
                   mention_everyone, is_reply, reply_to_message_id, link_previews_hidden
               )
               VALUES ($1, $2, $3, $4, $5, $6, NOW(), $7, $8::uuid IS NOT NULL,
                       (SELECT id FROM messages WHERE id = $8 AND channel_id = $2 FOR KEY SHARE),
                       $9)
               ON CONFLICT (channel_id, user_id, client_request_id)
                   WHERE client_request_id IS NOT NULL
               DO NOTHING
               RETURNING *
           )
           SELECT nm.id, nm.channel_id, nm.content, nm.attachments, nm.edited_at, nm.created_at,
                  u.id as user_id, u.username, public_avatar_url(u.id, u.avatar_version, u.avatar_url) AS avatar_url,
                  (
                      SELECT sr.color 
                      FROM server_roles sr 
                      INNER JOIN server_member_roles smr ON sr.id = smr.role_id 
                      INNER JOIN channels c ON c.server_id = sr.server_id
                      WHERE smr.user_id = nm.user_id 
                        AND c.id = nm.channel_id
                        AND sr.color IS NOT NULL 
                      ORDER BY sr.position ASC 
                      LIMIT 1
                  ) as role_color
           FROM new_msg nm
           INNER JOIN users u ON nm.user_id = u.id"#,
    )
    .bind(Uuid::new_v4())
    .bind(channel_id)
    .bind(claims.sub)
    .bind(&content)
    .bind(&normalized_attachments)
    .bind(&client_request_id)
    .bind(mention_everyone)
    .bind(body.reply_to_message_id)
    .bind(body.link_previews == Some(false))
    .fetch_optional(&mut *tx)
    .await?;
    if let Some(row) = inserted_row.as_ref() {
        crate::services::mentions::store_mentions(
            &mut tx,
            row.id,
            channel_id,
            row.created_at,
            &mentioned_ids,
        )
        .await?;
    }
    tx.commit().await?;

    let (row, inserted) = if let Some(row) = inserted_row {
        (row, true)
    } else {
        let request_id = client_request_id.as_deref().ok_or_else(|| {
            AppError::Internal("Message insert returned no row without an idempotency key".into())
        })?;
        let row = find_message_by_client_request_id(&state, channel_id, claims.sub, request_id)
            .await?
            .ok_or_else(|| AppError::Internal("Idempotent message replay was not found".into()))?;
        if row.content != content || row.attachments != normalized_attachments {
            return Err(AppError::Conflict(
                "client_request_id was already used for a different message".into(),
            ));
        }
        (row, false)
    };

    let mut msg_with_author: MessageWithAuthor = row.into();
    attach_message_details(
        &state,
        std::slice::from_mut(&mut msg_with_author),
        claims.sub,
    )
    .await?;
    msg_with_author.attachments = state
        .attachment_service
        .hydrate_attachments_for_output(
            &state.db,
            &state.jwt_secret,
            msg_with_author.attachments.clone(),
        )
        .await?;

    // Replayed requests return the original message without broadcasting it twice.
    if inserted {
        crate::ws::publish_event(
            &state,
            WsEvent::NewMessage {
                channel_id,
                channel_type: "text".to_string(), // Text channel messages
                message: msg_with_author.clone(),
                client_request_id: client_request_id.clone(),
            },
        )
        .await;
        prepare_link_previews(&state, msg_with_author.id, claims.sub, &content);
        if state.web_push.is_some() && (mention_everyone || !mentioned_ids.is_empty()) {
            let state = state.clone();
            let sender = msg_with_author.author.username.clone();
            let author_id = claims.sub;
            tokio::spawn(async move {
                let recipients = if mention_everyone {
                    crate::services::mentions::members_who_can_see(
                        &state.db, server_id, channel_id, author_id,
                    )
                    .await
                    .unwrap_or_default()
                } else {
                    mentioned_ids
                };
                crate::services::web_push::notify_users(
                    state,
                    author_id,
                    recipients,
                    crate::services::web_push::PushPayload::Mention {
                        sender,
                        server_id,
                        channel_id,
                    },
                );
            });
        }
    }

    Ok(Json(msg_with_author))
}

/// DELETE /api/messages/item/:message_id — delete a server channel message (author or server admin/owner).
async fn delete_message(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(message_id): Path<Uuid>,
) -> Result<Json<serde_json::Value>, AppError> {
    enforce_message_delete_rate_limit(&state.redis, claims.sub).await?;
    let row =
        sqlx::query_as::<_, (Uuid, Uuid)>("SELECT channel_id, user_id FROM messages WHERE id = $1")
            .bind(message_id)
            .fetch_optional(&state.db)
            .await?
            .ok_or(AppError::NotFound("Message not found".into()))?;

    let (channel_id, author_id) = row;
    check_channel_access(&state, channel_id, claims.sub).await?;

    if claims.sub != author_id {
        // Non-authors must have MANAGE_MESSAGES on this channel.
        permissions::ensure_channel_permission(
            &state.db,
            channel_id,
            claims.sub,
            Permissions::MANAGE_MESSAGES,
        )
        .await?;
    }

    let server_id = server_id_for_channel(&state.db, channel_id).await?;

    // The edit records of the message lose their quoted text in the same transaction.
    let mut tx = state.db.begin().await?;
    crate::services::audit::clear_message_edit_previews(&mut tx, message_id).await?;
    let deleted = sqlx::query_scalar::<_, Option<serde_json::Value>>(
        "DELETE FROM messages WHERE id = $1 RETURNING attachments",
    )
    .bind(message_id)
    .fetch_optional(&mut *tx)
    .await?;
    if deleted.is_some() && claims.sub != author_id {
        crate::services::audit::log_message_deletion(
            &mut tx, claims.sub, server_id, author_id, channel_id, message_id,
        )
        .await?;
    }
    tx.commit().await?;
    let attachments = deleted.flatten();

    crate::ws::publish_event(
        &state,
        WsEvent::MessageDeleted {
            channel_id,
            message_id,
        },
    )
    .await;
    release_deleted_message_uploads(&state, attachments.as_ref()).await;

    Ok(Json(
        serde_json::json!({ "message": "Deleted", "id": message_id }),
    ))
}

/// Frees the files of a deleted message right away when nothing else uses them; anything
/// skipped here is picked up by the periodic release.
pub(crate) async fn release_deleted_message_uploads(
    state: &AppState,
    attachments: Option<&serde_json::Value>,
) {
    let ids = crate::services::attachment_release::attachment_ids(attachments);
    if ids.is_empty() {
        return;
    }
    if let Err(error) = crate::services::attachment_release::release_unused_uploads(
        &state.db,
        &state.attachment_service,
        Some(&ids),
    )
    .await
    {
        tracing::warn!("Releasing a deleted message's uploads failed: {error}");
    }
}

/// PATCH /api/messages/item/:message_id — edit a server channel message (author only).
async fn edit_message(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(message_id): Path<Uuid>,
    Json(body): Json<EditMessageRequest>,
) -> Result<Json<MessageWithAuthor>, AppError> {
    let row = sqlx::query_as::<_, (Uuid, Uuid, String)>(
        "SELECT channel_id, user_id, content FROM messages WHERE id = $1",
    )
    .bind(message_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or(AppError::NotFound("Message not found".into()))?;

    let (channel_id, author_id, previous_content) = row;
    if claims.sub != author_id {
        return Err(AppError::Forbidden(
            "Only the author can edit this message".into(),
        ));
    }
    check_channel_access(&state, channel_id, claims.sub).await?;
    // An edit publishes text just like a new message, so it passes the same gates.
    let channel_perms =
        permissions::get_user_channel_permissions(&state.db, channel_id, claims.sub).await?;
    if !channel_perms.contains(Permissions::SEND_MESSAGES) {
        return Err(AppError::Forbidden("Missing required permission".into()));
    }
    let server_id = server_id_for_channel(&state.db, channel_id).await?;
    moderation::ensure_not_timed_out(&state.db, server_id, claims.sub).await?;

    let raw_content = body.content.trim();
    if !has_visible_text(raw_content) {
        return Err(AppError::Validation(
            "Message content cannot be empty".into(),
        ));
    }
    let content = if can_use_mass_mentions(channel_perms) {
        raw_content.to_string()
    } else {
        neutralize_mass_mentions(raw_content)
    };
    if exceeds_message_limit(&content) {
        return Err(AppError::Validation(
            "Message must be 1-4000 characters".into(),
        ));
    }
    enforce_rate_limit(
        &state.redis,
        format!("message:channel:{}:{}", channel_id, claims.sub),
        state.message_rate_limit_max,
        Duration::from_secs(state.message_rate_limit_window_secs),
        "Message rate limit exceeded. Please slow down.",
    )
    .await?;
    if let Some(matched) =
        automod::evaluate_message(&state.db, server_id, channel_id, claims.sub, &content).await?
    {
        automod::log_blocked_message(
            &state.db, claims.sub, server_id, channel_id, &matched, &content,
        )
        .await?;
        return Err(AppError::Forbidden(format!(
            "Message blocked by AutoMod rule: {}",
            matched.rule_name
        )));
    }
    moderation::enforce_message_raid_protection(
        &state.redis,
        &state.db,
        server_id,
        channel_id,
        claims.sub,
        &content,
    )
    .await?;

    // Mentions follow the edited text; they keep the message's own time, so an edit never
    // turns an old message into a new mention.
    let mention_everyone = can_use_mass_mentions(channel_perms) && contains_mass_mention(&content);
    let mentioned_ids = crate::services::mentions::resolve_mentions(
        &state.db, server_id, channel_id, claims.sub, &content,
    )
    .await?;
    // The cards belong to the links; an edit of the text around them keeps them.
    let links_changed = previewable_links(&previous_content) != previewable_links(&content);
    let mut tx = state.db.begin().await?;
    let created_at: Option<crate::timestamp::Timestamp> = sqlx::query_scalar(
        r#"UPDATE messages
           SET content = $1, edited_at = NOW(), mention_everyone = $2,
               link_previews = CASE WHEN $4 THEN NULL ELSE link_previews END
           WHERE id = $3
           RETURNING created_at"#,
    )
    .bind(&content)
    .bind(mention_everyone)
    .bind(message_id)
    .bind(links_changed)
    .fetch_optional(&mut *tx)
    .await?;
    if let Some(created_at) = created_at {
        crate::services::mentions::store_mentions(
            &mut tx,
            message_id,
            channel_id,
            created_at,
            &mentioned_ids,
        )
        .await?;
    }
    tx.commit().await?;

    let (before_preview, before_truncated) = audit_content_preview(&previous_content);
    let (after_preview, after_truncated) = audit_content_preview(&content);
    crate::services::audit::log(
        &state.db,
        claims.sub,
        Some(server_id),
        "message_edit",
        "message",
        Some(message_id),
        Some(serde_json::json!({
            "channel_id": channel_id,
            "changed": previous_content != content,
            "before_preview": before_preview,
            "after_preview": after_preview,
            "before_truncated": before_truncated,
            "after_truncated": after_truncated
        })),
    )
    .await?;

    let row = sqlx::query_as::<_, MessageRow>(
        r#"SELECT m.id, m.channel_id, m.content, m.attachments, m.edited_at, m.created_at,
                  u.id as user_id, u.username, public_avatar_url(u.id, u.avatar_version, u.avatar_url) AS avatar_url,
                  (
                      SELECT sr.color 
                      FROM server_roles sr 
                      INNER JOIN server_member_roles smr ON sr.id = smr.role_id 
                      INNER JOIN channels c ON c.server_id = sr.server_id
                      WHERE smr.user_id = m.user_id 
                        AND c.id = m.channel_id
                        AND sr.color IS NOT NULL 
                      ORDER BY sr.position ASC 
                      LIMIT 1
                  ) as role_color
           FROM messages m
           INNER JOIN users u ON m.user_id = u.id
           WHERE m.id = $1"#,
    )
    .bind(message_id)
    .fetch_one(&state.db)
    .await?;

    let mut msg_with_author: MessageWithAuthor = row.into();
    attach_message_details(
        &state,
        std::slice::from_mut(&mut msg_with_author),
        claims.sub,
    )
    .await?;
    msg_with_author.attachments = state
        .attachment_service
        .hydrate_attachments_for_output(
            &state.db,
            &state.jwt_secret,
            msg_with_author.attachments.clone(),
        )
        .await?;

    crate::ws::publish_event(
        &state,
        WsEvent::MessageUpdated {
            channel_id,
            message: msg_with_author.clone(),
            viewer_id: claims.sub,
        },
    )
    .await;

    if links_changed {
        prepare_link_previews(&state, message_id, claims.sub, &content);
    }

    Ok(Json(msg_with_author))
}

/// Reads the pages the message links to in the background and shows their cards to everyone.
fn prepare_link_previews(state: &Arc<AppState>, message_id: Uuid, author_id: Uuid, content: &str) {
    let (state, content) = (state.clone(), content.to_string());
    tokio::spawn(async move {
        let source = MessageSource::Channel;
        let shown = match store_link_previews(&state, source, message_id, author_id, &content).await
        {
            Ok(true) => publish_message(&state, message_id, author_id)
                .await
                .map(|_| ()),
            Ok(false) => Ok(()),
            Err(error) => Err(error),
        };
        if let Err(error) = shown {
            tracing::warn!("Adding link previews to a message failed: {error}");
        }
    });
}

/// Sends the message as it is now to everyone who can see it.
async fn publish_message(
    state: &Arc<AppState>,
    message_id: Uuid,
    viewer_id: Uuid,
) -> Result<MessageWithAuthor, AppError> {
    let mut message = load_message_with_author(&state.db, message_id).await?;
    attach_message_details(state, std::slice::from_mut(&mut message), viewer_id).await?;
    hydrate_message_attachments(state, std::slice::from_mut(&mut message)).await?;
    crate::ws::publish_event(
        state,
        WsEvent::MessageUpdated {
            channel_id: message.channel_id,
            message: message.clone(),
            viewer_id,
        },
    )
    .await;
    Ok(message)
}

/// DELETE /api/messages/item/:message_id/link-previews — the author takes the cards off a message.
async fn remove_link_previews(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(message_id): Path<Uuid>,
) -> Result<Json<MessageWithAuthor>, AppError> {
    let (channel_id, author_id): (Uuid, Uuid) =
        sqlx::query_as("SELECT channel_id, user_id FROM messages WHERE id = $1")
            .bind(message_id)
            .fetch_optional(&state.db)
            .await?
            .ok_or(AppError::NotFound("Message not found".into()))?;
    if claims.sub != author_id {
        return Err(AppError::Forbidden(
            "Only the author can remove link previews".into(),
        ));
    }
    check_channel_access(&state, channel_id, claims.sub).await?;
    hide_link_previews(&state.db, MessageSource::Channel, message_id).await?;
    Ok(Json(publish_message(&state, message_id, claims.sub).await?))
}

async fn load_message_with_author(
    db: &sqlx::PgPool,
    message_id: Uuid,
) -> Result<MessageWithAuthor, AppError> {
    let row = sqlx::query_as::<_, MessageRow>(
        r#"SELECT m.id, m.channel_id, m.content, m.attachments, m.edited_at, m.created_at,
                  u.id as user_id, u.username, public_avatar_url(u.id, u.avatar_version, u.avatar_url) AS avatar_url,
                  (
                      SELECT sr.color
                      FROM server_roles sr
                      INNER JOIN server_member_roles smr ON sr.id = smr.role_id
                      INNER JOIN channels c ON c.server_id = sr.server_id
                      WHERE smr.user_id = m.user_id
                        AND c.id = m.channel_id
                        AND sr.color IS NOT NULL
                      ORDER BY sr.position ASC
                      LIMIT 1
                  ) as role_color
           FROM messages m
           INNER JOIN users u ON m.user_id = u.id
           WHERE m.id = $1"#,
    )
    .bind(message_id)
    .fetch_optional(db)
    .await?
    .ok_or(AppError::NotFound("Message not found".into()))?;

    Ok(row.into())
}

/// POST /api/messages/item/:message_id/reactions — add emoji reaction.
async fn add_message_reaction(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(message_id): Path<Uuid>,
    Json(body): Json<AddReactionRequest>,
) -> Result<Json<MessageWithAuthor>, AppError> {
    let emoji = normalize_reaction_emoji(&body.emoji)?;
    enforce_reaction_rate_limit(&state.redis, claims.sub).await?;
    let channel_id: Uuid = sqlx::query_scalar("SELECT channel_id FROM messages WHERE id = $1")
        .bind(message_id)
        .fetch_optional(&state.db)
        .await?
        .ok_or(AppError::NotFound("Message not found".into()))?;

    check_channel_access(&state, channel_id, claims.sub).await?;
    let server_id = server_id_for_channel(&state.db, channel_id).await?;
    moderation::ensure_not_timed_out(&state.db, server_id, claims.sub).await?;
    permissions::ensure_channel_permission(
        &state.db,
        channel_id,
        claims.sub,
        Permissions::SEND_MESSAGES,
    )
    .await?;

    let mut tx = state.db.begin().await?;
    let locked_channel_id: Uuid =
        sqlx::query_scalar("SELECT channel_id FROM messages WHERE id = $1 FOR UPDATE")
            .bind(message_id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or(AppError::NotFound("Message not found".into()))?;
    if locked_channel_id != channel_id {
        return Err(AppError::Forbidden("Message channel changed".into()));
    }

    let emoji_already_present = sqlx::query_scalar::<_, bool>(
        r#"SELECT EXISTS (
               SELECT 1
               FROM message_reactions
               WHERE message_id = $1 AND emoji = $2
           )"#,
    )
    .bind(message_id)
    .bind(&emoji)
    .fetch_one(&mut *tx)
    .await?;

    if !emoji_already_present {
        let distinct_emoji_count = sqlx::query_scalar::<_, i64>(
            "SELECT COUNT(DISTINCT emoji) FROM message_reactions WHERE message_id = $1",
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
        r#"INSERT INTO message_reactions (message_id, user_id, emoji)
           VALUES ($1, $2, $3)
           ON CONFLICT (message_id, user_id, emoji) DO NOTHING"#,
    )
    .bind(message_id)
    .bind(claims.sub)
    .bind(&emoji)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    let mut msg_with_author = load_message_with_author(&state.db, message_id).await?;
    attach_message_details(
        &state,
        std::slice::from_mut(&mut msg_with_author),
        claims.sub,
    )
    .await?;
    msg_with_author.attachments = state
        .attachment_service
        .hydrate_attachments_for_output(
            &state.db,
            &state.jwt_secret,
            msg_with_author.attachments.clone(),
        )
        .await?;

    crate::ws::publish_event(
        &state,
        WsEvent::MessageUpdated {
            channel_id,
            message: msg_with_author.clone(),
            viewer_id: claims.sub,
        },
    )
    .await;

    Ok(Json(msg_with_author))
}

/// DELETE /api/messages/item/:message_id/reactions?emoji=... — remove emoji reaction.
async fn remove_message_reaction(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(message_id): Path<Uuid>,
    Query(query): Query<RemoveReactionQuery>,
) -> Result<Json<MessageWithAuthor>, AppError> {
    let emoji = normalize_reaction_emoji(&query.emoji)?;
    enforce_reaction_rate_limit(&state.redis, claims.sub).await?;
    let channel_id: Uuid = sqlx::query_scalar("SELECT channel_id FROM messages WHERE id = $1")
        .bind(message_id)
        .fetch_optional(&state.db)
        .await?
        .ok_or(AppError::NotFound("Message not found".into()))?;

    check_channel_access(&state, channel_id, claims.sub).await?;
    permissions::ensure_channel_permission(
        &state.db,
        channel_id,
        claims.sub,
        Permissions::SEND_MESSAGES,
    )
    .await?;

    sqlx::query(
        r#"DELETE FROM message_reactions
           WHERE message_id = $1 AND user_id = $2 AND emoji = $3"#,
    )
    .bind(message_id)
    .bind(claims.sub)
    .bind(&emoji)
    .execute(&state.db)
    .await?;

    let mut msg_with_author = load_message_with_author(&state.db, message_id).await?;
    attach_message_details(
        &state,
        std::slice::from_mut(&mut msg_with_author),
        claims.sub,
    )
    .await?;
    msg_with_author.attachments = state
        .attachment_service
        .hydrate_attachments_for_output(
            &state.db,
            &state.jwt_secret,
            msg_with_author.attachments.clone(),
        )
        .await?;

    crate::ws::publish_event(
        &state,
        WsEvent::MessageUpdated {
            channel_id,
            message: msg_with_author.clone(),
            viewer_id: claims.sub,
        },
    )
    .await;

    Ok(Json(msg_with_author))
}

async fn server_id_for_channel(db: &sqlx::PgPool, channel_id: Uuid) -> Result<Uuid, AppError> {
    sqlx::query_scalar("SELECT server_id FROM channels WHERE id = $1")
        .bind(channel_id)
        .fetch_optional(db)
        .await?
        .ok_or(AppError::NotFound("Channel not found".into()))
}

/// Check if a user has access to a channel (via server membership).
async fn check_channel_access(
    state: &AppState,
    channel_id: Uuid,
    user_id: Uuid,
) -> Result<(), AppError> {
    // Single query: check channel exists AND user is member of its server
    let has_access = sqlx::query_scalar::<_, i64>(
        r#"SELECT COUNT(*) FROM channels c
           INNER JOIN server_members sm ON c.server_id = sm.server_id
           WHERE c.id = $1 AND sm.user_id = $2"#,
    )
    .bind(channel_id)
    .bind(user_id)
    .fetch_one(&state.db)
    .await?;

    if has_access == 0 {
        return Err(AppError::Forbidden("No access to this channel".into()));
    }

    crate::services::permissions::ensure_channel_permission(
        &state.db,
        channel_id,
        user_id,
        crate::services::permissions::Permissions::VIEW_SERVER,
    )
    .await?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::neutralize_mass_mentions;

    #[test]
    fn neutralizes_everyone_and_here_mentions() {
        let content = "@everyone please check. Also @here now.";
        let out = neutralize_mass_mentions(content);
        assert!(out.contains("@\u{200B}everyone"));
        assert!(out.contains("@\u{200B}here"));
    }

    #[test]
    fn keeps_non_mass_mentions_unchanged() {
        let content = "@emircan can you review this?";
        assert_eq!(neutralize_mass_mentions(content), content);
    }

    #[test]
    fn keeps_embedded_words_unchanged() {
        let content = "email@everyone.example should not be touched";
        assert_eq!(neutralize_mass_mentions(content), content);
    }
}
