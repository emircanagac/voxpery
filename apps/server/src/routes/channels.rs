use axum::{
    extract::{Path, Query, State},
    middleware,
    routing::{delete, get, patch, post, put},
    Extension, Json, Router,
};
use std::{sync::Arc, time::Duration};
use uuid::Uuid;

use crate::{
    errors::AppError,
    middleware::{
        auth::{require_auth_and_current_legal_consent, Claims},
        change_limit::limit_community_changes,
    },
    models::Channel,
    services::audit,
    services::permissions::{self, Permissions, ServerPermissionSnapshot},
    services::rate_limit::enforce_rate_limit,
    services::voice_revoke,
    ws::WsEvent,
    AppState,
};

const MAX_CHANNEL_NAME_CHARS: usize = 32;
const MAX_CATEGORY_NAME_CHARS: usize = 32;
const MAX_CHANNEL_DESCRIPTION_CHARS: usize = 120;

pub fn router(state: Arc<AppState>) -> Router<Arc<AppState>> {
    Router::new()
        .route(
            "/server/{server_id}/categories",
            get(list_categories).post(create_category),
        )
        .route(
            "/server/{server_id}/categories/{category}",
            delete(delete_category).patch(rename_category),
        )
        .route(
            "/server/{server_id}/categories/{category}/overrides",
            get(list_category_overrides),
        )
        .route(
            "/server/{server_id}/categories/{category}/overrides/{role_id}",
            put(update_category_override).delete(delete_category_override),
        )
        .route(
            "/server/{server_id}/categories/reorder",
            patch(reorder_categories),
        )
        .route("/{channel_id}", delete(delete_channel))
        .route("/{channel_id}", patch(rename_channel))
        .route("/{channel_id}/friends", get(list_channel_friends))
        .route("/{channel_id}/overrides", get(list_channel_overrides))
        .route(
            "/{channel_id}/overrides/{role_id}",
            put(update_channel_override).delete(delete_channel_override),
        )
        .route("/reorder", patch(reorder_channels))
        .route("/", post(create_channel))
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            limit_community_changes,
        ))
        .route_layer(middleware::from_fn_with_state(
            state,
            require_auth_and_current_legal_consent,
        ))
}

/// POST /api/channels — create a channel in a server.
/// Per-server caps; servers already above a cap keep their data, only new items are refused.
const MAX_CHANNELS_PER_SERVER: i64 = 200;
const MAX_CATEGORIES_PER_SERVER: i64 = 50;
/// Channel and category creations allowed per user in each window.
const STRUCTURE_CREATE_LIMIT: usize = 30;
const STRUCTURE_CREATE_WINDOW: Duration = Duration::from_secs(10 * 60);

async fn create_channel(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Json(body): Json<CreateChannelWithServer>,
) -> Result<Json<Channel>, AppError> {
    // Require MANAGE_CHANNELS permission to create channels.
    permissions::ensure_server_permission(
        &state.db,
        body.server_id,
        claims.sub,
        Permissions::MANAGE_CHANNELS,
    )
    .await?;
    enforce_rate_limit(
        &state.redis,
        format!("channels:create:user:{}", claims.sub),
        STRUCTURE_CREATE_LIMIT,
        STRUCTURE_CREATE_WINDOW,
        "Too many channels created. Please wait a few minutes and try again.",
    )
    .await?;

    let trimmed_name = body.name.trim();
    validate_channel_name(trimmed_name)?;
    let description = normalize_channel_description(body.description.as_deref())?;

    let channel_type = body.channel_type.unwrap_or_else(|| "text".to_string());
    if channel_type != "text" && channel_type != "voice" {
        return Err(AppError::Validation(
            "Channel type must be 'text' or 'voice'".into(),
        ));
    }
    let category_input = body
        .category
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .unwrap_or("General")
        .to_string();
    ensure_category_manageable(&state.db, body.server_id, &category_input, claims.sub).await?;
    let category =
        ensure_category_exists(&state.db, body.server_id, &category_input, claims.sub).await?;
    ensure_channel_name_unique(
        &state.db,
        body.server_id,
        &channel_type,
        Some(&category),
        trimmed_name,
        None,
    )
    .await?;

    let mut tx = state.db.begin().await?;
    let locked_server_id =
        sqlx::query_scalar::<_, Uuid>("SELECT id FROM servers WHERE id = $1 FOR NO KEY UPDATE")
            .bind(body.server_id)
            .fetch_optional(&mut *tx)
            .await?;
    if locked_server_id.is_none() {
        return Err(AppError::NotFound("Server not found".into()));
    }

    let channel_count =
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM channels WHERE server_id = $1")
            .bind(body.server_id)
            .fetch_one(&mut *tx)
            .await?;
    if channel_count >= MAX_CHANNELS_PER_SERVER {
        return Err(AppError::Validation(format!(
            "This server already has the maximum of {MAX_CHANNELS_PER_SERVER} channels"
        )));
    }

    // Get next position under the same server row lock.
    let max_pos = sqlx::query_scalar::<_, Option<i32>>(
        "SELECT MAX(position) FROM channels WHERE server_id = $1 AND category = $2",
    )
    .bind(body.server_id)
    .bind(&category)
    .fetch_one(&mut *tx)
    .await?
    .unwrap_or(-1);

    let channel = sqlx::query_as::<_, Channel>(
        r#"INSERT INTO channels (id, server_id, name, description, channel_type, category, position, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
           RETURNING *"#,
    )
    .bind(Uuid::new_v4())
    .bind(body.server_id)
    .bind(trimmed_name)
    .bind(&description)
    .bind(&channel_type)
    .bind(&category)
    .bind(max_pos + 1)
    .fetch_one(&mut *tx)
    .await
    .map_err(channel_name_taken_meanwhile)?;
    tx.commit().await?;

    if let Err(e) = crate::services::audit::log(
        &state.db,
        claims.sub,
        Some(body.server_id),
        "channel_create",
        "channel",
        Some(channel.id),
        Some(serde_json::json!({ "name": channel.name, "description": channel.description, "type": channel.channel_type, "category": channel.category })),
    )
    .await
    {
        tracing::warn!("channel_create audit log failed: {}", e);
    }

    crate::ws::publish_event(
        &state,
        WsEvent::ServerChannelsUpdated {
            server_id: body.server_id,
        },
    )
    .await;

    Ok(Json(channel))
}

/// DELETE /api/channels/:channel_id — delete a channel.
async fn delete_channel(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(channel_id): Path<Uuid>,
) -> Result<Json<serde_json::Value>, AppError> {
    let channel = sqlx::query_as::<_, Channel>("SELECT * FROM channels WHERE id = $1")
        .bind(channel_id)
        .fetch_optional(&state.db)
        .await?
        .ok_or(AppError::NotFound("Channel not found".into()))?;

    let mut tx = state.db.begin().await?;
    let locked_server_id =
        sqlx::query_scalar::<_, Uuid>("SELECT id FROM servers WHERE id = $1 FOR NO KEY UPDATE")
            .bind(channel.server_id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::NotFound("Server not found".into()))?;

    let channel = sqlx::query_as::<_, Channel>("SELECT * FROM channels WHERE id = $1 FOR UPDATE")
        .bind(channel_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::NotFound("Channel not found".into()))?;
    debug_assert_eq!(locked_server_id, channel.server_id);

    permissions::ensure_channel_permission_on_connection(
        &mut tx,
        channel_id,
        claims.sub,
        Permissions::MANAGE_CHANNELS,
    )
    .await?;

    let voice_scope = if channel.channel_type == "voice" {
        Some(voice_revoke::DeletedVoiceScope::load(&state, channel.server_id).await?)
    } else {
        None
    };

    // Keep at least one text channel in a server to avoid a broken server state.
    if channel.channel_type == "text" {
        let text_count = sqlx::query_scalar::<_, i64>(
            "SELECT COUNT(*) FROM channels WHERE server_id = $1 AND channel_type = 'text'",
        )
        .bind(channel.server_id)
        .fetch_one(&mut *tx)
        .await?;
        if text_count <= 1 {
            return Err(AppError::Validation(
                "Cannot delete the last text channel in a server".into(),
            ));
        }
    }

    audit::log_in_transaction(
        &mut tx,
        claims.sub,
        Some(channel.server_id),
        "channel_delete",
        "channel",
        Some(channel_id),
        Some(serde_json::json!({ "name": channel.name })),
    )
    .await?;

    sqlx::query("DELETE FROM channels WHERE id = $1")
        .bind(channel_id)
        .execute(&mut *tx)
        .await?;

    tx.commit().await?;

    if let Some(scope) = voice_scope {
        voice_revoke::close_voice_rooms(&state, &scope, &[channel_id], "channel deleted").await;
    }

    crate::ws::publish_event(
        &state,
        WsEvent::ServerChannelsUpdated {
            server_id: channel.server_id,
        },
    )
    .await;

    Ok(Json(serde_json::json!({ "message": "Channel deleted" })))
}

/// PATCH /api/channels/:channel_id — rename a channel.
async fn rename_channel(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(channel_id): Path<Uuid>,
    Json(body): Json<RenameChannelRequest>,
) -> Result<Json<Channel>, AppError> {
    let channel = sqlx::query_as::<_, Channel>("SELECT * FROM channels WHERE id = $1")
        .bind(channel_id)
        .fetch_optional(&state.db)
        .await?
        .ok_or(AppError::NotFound("Channel not found".into()))?;

    ensure_channel_manage_permission_for_channel(&state, channel_id, claims.sub).await?;

    let trimmed = body.name.trim();
    // Keep backwards compatibility with legacy channel names that may no longer satisfy
    // current rules when only moving categories.
    if trimmed != channel.name.trim() {
        validate_channel_name(trimmed)?;
    }
    let next_description = normalize_channel_description(body.description.as_deref())?;

    let mut next_category = body
        .category
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .map(str::to_string)
        .or_else(|| channel.category.clone());
    ensure_category_move_allowed(
        &state.db,
        channel.server_id,
        claims.sub,
        channel.category.as_deref(),
        next_category.as_deref(),
    )
    .await?;
    if let Some(category_name) = &next_category {
        if next_category != channel.category {
            ensure_category_manageable(&state.db, channel.server_id, category_name, claims.sub)
                .await?;
        }
        let canonical =
            ensure_category_exists(&state.db, channel.server_id, category_name, claims.sub).await?;
        next_category = Some(canonical);
    }
    ensure_channel_name_unique(
        &state.db,
        channel.server_id,
        &channel.channel_type,
        next_category.as_deref(),
        trimmed,
        Some(channel_id),
    )
    .await?;

    let updated = sqlx::query_as::<_, Channel>(
        "UPDATE channels SET name = $1, description = $2, category = $3 WHERE id = $4 RETURNING *",
    )
    .bind(trimmed)
    .bind(&next_description)
    .bind(&next_category)
    .bind(channel_id)
    .fetch_one(&state.db)
    .await
    .map_err(channel_name_taken_meanwhile)?;

    let changes: Vec<&str> = [
        ("name", updated.name != channel.name),
        ("description", updated.description != channel.description),
        ("category", updated.category != channel.category),
    ]
    .into_iter()
    .filter_map(|(field, changed)| changed.then_some(field))
    .collect();
    if !changes.is_empty() {
        crate::services::audit::log(
            &state.db,
            claims.sub,
            Some(channel.server_id),
            "channel_update",
            "channel",
            Some(channel_id),
            Some(serde_json::json!({
                "changes": changes,
                "old_name": channel.name,
                "new_name": updated.name,
                "old_description": channel.description,
                "new_description": updated.description,
                "old_category": channel.category,
                "new_category": updated.category,
            })),
        )
        .await?;
    }

    crate::ws::publish_event(
        &state,
        WsEvent::ServerChannelsUpdated {
            server_id: channel.server_id,
        },
    )
    .await;
    if updated.category != channel.category {
        voice_revoke::revoke_invalid_voice_sessions_for_server(
            &state,
            channel.server_id,
            "channel moved to another category",
        )
        .await?;
    }

    Ok(Json(updated))
}

/// PATCH /api/channels/reorder — update channel positions for a server.
async fn reorder_channels(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Json(body): Json<ReorderChannelsRequest>,
) -> Result<Json<serde_json::Value>, AppError> {
    ensure_channel_manage_permission(&state, body.server_id, claims.sub).await?;

    if body.channel_ids.is_empty() {
        return Err(AppError::Validation("channel_ids cannot be empty".into()));
    }

    let channels = sqlx::query_as::<_, Channel>(
        "SELECT * FROM channels WHERE server_id = $1 ORDER BY category, position",
    )
    .bind(body.server_id)
    .fetch_all(&state.db)
    .await?;

    if channels.len() != body.channel_ids.len() {
        return Err(AppError::Validation(
            "channel_ids must include every channel in the server".into(),
        ));
    }

    use std::collections::HashMap;
    let mut existing: HashMap<Uuid, String> = HashMap::new();
    let mut previous: HashMap<Uuid, (String, i32)> = HashMap::new();
    for ch in channels {
        previous.insert(ch.id, (ch.name, ch.position));
        existing.insert(ch.id, ch.category.unwrap_or_else(|| "General".to_string()));
    }

    for cid in &body.channel_ids {
        if !existing.contains_key(cid) {
            return Err(AppError::Validation(
                "channel_ids includes unknown channel id".into(),
            ));
        }
    }

    let mut tx = state.db.begin().await?;
    let mut position_map: HashMap<String, i32> = HashMap::new();
    let mut moved = Vec::new();
    for channel_id in &body.channel_ids {
        let category = existing
            .get(channel_id)
            .cloned()
            .unwrap_or_else(|| "General".to_string());
        let pos = position_map.entry(category.clone()).or_insert(0);
        sqlx::query("UPDATE channels SET position = $1 WHERE id = $2")
            .bind(*pos)
            .bind(channel_id)
            .execute(&mut *tx)
            .await?;
        if let Some((name, old_position)) = previous.get(channel_id) {
            if *old_position != *pos {
                moved.push(serde_json::json!({
                    "name": name,
                    "category": category,
                    "old_position": old_position,
                    "new_position": *pos,
                }));
            }
        }
        *pos += 1;
    }
    if !moved.is_empty() {
        audit::log_in_transaction(
            &mut tx,
            claims.sub,
            Some(body.server_id),
            "channel_reorder",
            "server",
            None,
            Some(serde_json::json!({ "channels": moved })),
        )
        .await?;
    }
    tx.commit().await?;

    crate::ws::publish_event(
        &state,
        WsEvent::ServerChannelsUpdated {
            server_id: body.server_id,
        },
    )
    .await;

    Ok(Json(serde_json::json!({ "message": "Channels reordered" })))
}

#[derive(Debug, serde::Serialize, sqlx::FromRow)]
struct ChannelOverride {
    role_id: Uuid,
    allow: i64,
    deny: i64,
}

#[derive(Debug, serde::Deserialize)]
struct UpdateChannelOverrideRequest {
    allow: i64,
    deny: i64,
}

/// Name of `role_id` when it belongs to `server_id`; `404` otherwise.
async fn role_name_in_server(
    db: &sqlx::PgPool,
    server_id: Uuid,
    role_id: Uuid,
) -> Result<String, AppError> {
    sqlx::query_scalar("SELECT name FROM server_roles WHERE id = $1 AND server_id = $2")
        .bind(role_id)
        .bind(server_id)
        .fetch_optional(db)
        .await?
        .ok_or_else(|| AppError::NotFound("Role not found in this server".into()))
}

/// Audit details for a role override change: the role and the allow/deny flags before and
/// after (`null` when the override did not exist or was removed).
fn override_audit_details(
    scope_key: &str,
    scope_name: &str,
    role_name: &str,
    role_id: Uuid,
    previous: Option<(i64, i64)>,
    next: Option<(i64, i64)>,
) -> serde_json::Value {
    let names = |bits: Option<(i64, i64)>, allow: bool| {
        bits.map(|(allow_bits, deny_bits)| {
            audit::permission_names(if allow { allow_bits } else { deny_bits })
        })
    };
    let mut details = serde_json::json!({
        "role_id": role_id,
        "role_name": role_name,
        "old_allow": names(previous, true),
        "old_deny": names(previous, false),
        "allow": names(next, true),
        "deny": names(next, false),
    });
    details[scope_key] = serde_json::json!(scope_name);
    details
}

/// GET /api/channels/:channel_id/friends — which of the caller's friends could come here: members
/// of the server who see the channel and, for a voice channel, may join it.
async fn list_channel_friends(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(channel_id): Path<Uuid>,
) -> Result<Json<Vec<Uuid>>, AppError> {
    let not_found = || AppError::NotFound("Channel not found".into());
    let (server_id, channel_type): (Uuid, String) =
        sqlx::query_as("SELECT server_id, channel_type FROM channels WHERE id = $1")
            .bind(channel_id)
            .fetch_optional(&state.db)
            .await?
            .ok_or_else(not_found)?;
    let snapshot = ServerPermissionSnapshot::load(&state.db, server_id, None).await?;
    let sees = |user_id: Uuid, needed: Permissions| {
        snapshot
            .channel_permissions(channel_id, user_id)
            .contains(needed)
    };
    if !sees(claims.sub, Permissions::VIEW_SERVER) {
        return Err(not_found());
    }
    let needed = if channel_type == "voice" {
        Permissions::VIEW_SERVER | Permissions::CONNECT_VOICE
    } else {
        Permissions::VIEW_SERVER
    };
    let mut friends: Vec<Uuid> = sqlx::query_scalar(
        r#"SELECT sm.user_id
           FROM friendships f
           INNER JOIN server_members sm
             ON sm.user_id = CASE WHEN f.user_a = $1 THEN f.user_b ELSE f.user_a END
            AND sm.server_id = $2
           WHERE f.user_a = $1 OR f.user_b = $1"#,
    )
    .bind(claims.sub)
    .bind(server_id)
    .fetch_all(&state.db)
    .await?;
    friends.retain(|friend_id| sees(*friend_id, needed));
    Ok(Json(friends))
}

/// GET /api/channels/:channel_id/overrides — list role overrides for a channel.
async fn list_channel_overrides(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(channel_id): Path<Uuid>,
) -> Result<Json<Vec<ChannelOverride>>, AppError> {
    let _channel = sqlx::query_as::<_, Channel>("SELECT * FROM channels WHERE id = $1")
        .bind(channel_id)
        .fetch_optional(&state.db)
        .await?
        .ok_or(AppError::NotFound("Channel not found".into()))?;

    ensure_channel_manage_permission_for_channel(&state, channel_id, claims.sub).await?;

    let overrides = sqlx::query_as::<_, ChannelOverride>(
        "SELECT role_id, allow, deny FROM channel_role_overrides WHERE channel_id = $1",
    )
    .bind(channel_id)
    .fetch_all(&state.db)
    .await?;

    Ok(Json(overrides))
}

/// PUT /api/channels/:channel_id/overrides/:role_id — update or create a role override for a channel.
async fn update_channel_override(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path((channel_id, role_id)): Path<(Uuid, Uuid)>,
    Json(body): Json<UpdateChannelOverrideRequest>,
) -> Result<Json<ChannelOverride>, AppError> {
    let channel = sqlx::query_as::<_, Channel>("SELECT * FROM channels WHERE id = $1")
        .bind(channel_id)
        .fetch_optional(&state.db)
        .await?
        .ok_or(AppError::NotFound("Channel not found".into()))?;

    // Permission overrides are owner-only; channel managers can still edit the channel itself.
    permissions::ensure_server_owner(&state.db, channel.server_id, claims.sub).await?;
    permissions::validate_override_bits(body.allow, body.deny)?;

    let role_name = role_name_in_server(&state.db, channel.server_id, role_id).await?;

    let mut tx = state.db.begin().await?;
    let previous = sqlx::query_as::<_, ChannelOverride>(
        r#"SELECT role_id, allow, deny
           FROM channel_role_overrides
           WHERE channel_id = $1 AND role_id = $2
           FOR UPDATE"#,
    )
    .bind(channel_id)
    .bind(role_id)
    .fetch_optional(&mut *tx)
    .await?;
    let ov = sqlx::query_as::<_, ChannelOverride>(
        r#"INSERT INTO channel_role_overrides (channel_id, role_id, allow, deny)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (channel_id, role_id)
           DO UPDATE SET allow = EXCLUDED.allow, deny = EXCLUDED.deny
           RETURNING role_id, allow, deny"#,
    )
    .bind(channel_id)
    .bind(role_id)
    .bind(body.allow)
    .bind(body.deny)
    .fetch_one(&mut *tx)
    .await?;
    let previous_bits = previous.map(|row| (row.allow, row.deny));
    if previous_bits != Some((ov.allow, ov.deny)) {
        audit::log_in_transaction(
            &mut tx,
            claims.sub,
            Some(channel.server_id),
            "channel_override_update",
            "channel",
            Some(channel_id),
            Some(override_audit_details(
                "channel_name",
                &channel.name,
                &role_name,
                role_id,
                previous_bits,
                Some((ov.allow, ov.deny)),
            )),
        )
        .await?;
    }
    tx.commit().await?;

    crate::ws::publish_event(
        &state,
        WsEvent::ServerChannelsUpdated {
            server_id: channel.server_id,
        },
    )
    .await;
    voice_revoke::revoke_invalid_voice_sessions_for_server(
        &state,
        channel.server_id,
        "channel permissions updated",
    )
    .await?;

    Ok(Json(ov))
}

/// DELETE /api/channels/:channel_id/overrides/:role_id — delete a role override for a channel.
async fn delete_channel_override(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path((channel_id, role_id)): Path<(Uuid, Uuid)>,
) -> Result<Json<serde_json::Value>, AppError> {
    let channel = sqlx::query_as::<_, Channel>("SELECT * FROM channels WHERE id = $1")
        .bind(channel_id)
        .fetch_optional(&state.db)
        .await?
        .ok_or(AppError::NotFound("Channel not found".into()))?;

    // Permission overrides are owner-only; channel managers can still edit the channel itself.
    permissions::ensure_server_owner(&state.db, channel.server_id, claims.sub).await?;

    let server_id = channel.server_id;
    let mut tx = state.db.begin().await?;
    let deleted: Option<(i64, i64)> = sqlx::query_as(
        r#"DELETE FROM channel_role_overrides
           WHERE channel_id = $1 AND role_id = $2
           RETURNING allow, deny"#,
    )
    .bind(channel_id)
    .bind(role_id)
    .fetch_optional(&mut *tx)
    .await?;
    if deleted.is_some() {
        let role_name: Option<String> =
            sqlx::query_scalar("SELECT name FROM server_roles WHERE id = $1 AND server_id = $2")
                .bind(role_id)
                .bind(server_id)
                .fetch_optional(&mut *tx)
                .await?;
        audit::log_in_transaction(
            &mut tx,
            claims.sub,
            Some(server_id),
            "channel_override_delete",
            "channel",
            Some(channel_id),
            Some(override_audit_details(
                "channel_name",
                &channel.name,
                role_name.as_deref().unwrap_or_default(),
                role_id,
                deleted,
                None,
            )),
        )
        .await?;
    }
    tx.commit().await?;

    crate::ws::publish_event(&state, WsEvent::ServerChannelsUpdated { server_id }).await;
    voice_revoke::revoke_invalid_voice_sessions_for_server(
        &state,
        server_id,
        "channel permissions deleted",
    )
    .await?;

    Ok(Json(serde_json::json!({ "message": "Override deleted" })))
}

#[derive(Debug, serde::Serialize)]
struct CategoryNameResponse {
    name: String,
}

#[derive(Debug, serde::Deserialize)]
struct CreateCategoryRequest {
    name: String,
}

#[derive(Debug, serde::Deserialize)]
struct RenameCategoryRequest {
    name: String,
}

#[derive(Debug, serde::Serialize, sqlx::FromRow)]
struct CategoryOverride {
    role_id: Uuid,
    allow: i64,
    deny: i64,
}

#[derive(Debug, serde::Deserialize)]
struct UpdateCategoryOverrideRequest {
    allow: i64,
    deny: i64,
}

#[derive(Debug, serde::Deserialize)]
struct ReorderCategoriesRequest {
    category_names: Vec<String>,
}

#[derive(Debug, serde::Deserialize)]
struct DeleteCategoryQuery {
    move_to: Option<String>,
}

async fn list_categories(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(server_id): Path<Uuid>,
) -> Result<Json<Vec<CategoryNameResponse>>, AppError> {
    permissions::ensure_server_permission(
        &state.db,
        server_id,
        claims.sub,
        Permissions::VIEW_SERVER,
    )
    .await?;

    backfill_category_rows(&state.db, server_id).await?;

    let rows: Vec<String> = sqlx::query_scalar(
        "SELECT name FROM server_channel_categories WHERE server_id = $1 ORDER BY position, name",
    )
    .bind(server_id)
    .fetch_all(&state.db)
    .await?;

    let visible_categories =
        visible_category_names(&state.db, server_id, claims.sub, &rows).await?;

    Ok(Json(
        rows.into_iter()
            .filter(|name| visible_categories.contains(name))
            .map(|name| CategoryNameResponse { name })
            .collect(),
    ))
}

/// The categories the user can see by effective category-level permission, including empty
/// ones (important for newly created categories). Channel management grants no view of them.
async fn visible_category_names(
    db: &sqlx::PgPool,
    server_id: Uuid,
    user_id: Uuid,
    categories: &[String],
) -> Result<std::collections::HashSet<String>, AppError> {
    let snapshot =
        permissions::ServerPermissionSnapshot::load(db, server_id, Some(&[user_id])).await?;
    Ok(categories
        .iter()
        .filter(|name| {
            snapshot
                .category_permissions(name, user_id)
                .contains(Permissions::VIEW_SERVER)
        })
        .cloned()
        .collect())
}

async fn create_category(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(server_id): Path<Uuid>,
    Json(body): Json<CreateCategoryRequest>,
) -> Result<Json<CategoryNameResponse>, AppError> {
    permissions::ensure_server_permission(
        &state.db,
        server_id,
        claims.sub,
        Permissions::MANAGE_CHANNELS,
    )
    .await?;

    let name = body.name.trim();
    validate_category_name(name)?;
    enforce_rate_limit(
        &state.redis,
        format!("categories:create:user:{}", claims.sub),
        STRUCTURE_CREATE_LIMIT,
        STRUCTURE_CREATE_WINDOW,
        "Too many categories created. Please wait a few minutes and try again.",
    )
    .await?;

    backfill_category_rows(&state.db, server_id).await?;

    let exists = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM server_channel_categories WHERE server_id = $1 AND LOWER(name) = LOWER($2)",
    )
    .bind(server_id)
    .bind(name)
    .fetch_one(&state.db)
    .await?;
    if exists > 0 {
        return Err(AppError::Validation("Category already exists".into()));
    }

    let canonical = ensure_category_exists(&state.db, server_id, name, claims.sub).await?;

    crate::ws::publish_event(&state, WsEvent::ServerChannelsUpdated { server_id }).await;

    Ok(Json(CategoryNameResponse { name: canonical }))
}

async fn delete_category(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path((server_id, category)): Path<(Uuid, String)>,
    Query(query): Query<DeleteCategoryQuery>,
) -> Result<Json<serde_json::Value>, AppError> {
    permissions::ensure_server_permission(
        &state.db,
        server_id,
        claims.sub,
        Permissions::MANAGE_CHANNELS,
    )
    .await?;

    let category = category.trim();
    if category.is_empty() {
        return Err(AppError::Validation("Category name is required".into()));
    }
    let canonical = ensure_category_manageable(&state.db, server_id, category, claims.sub).await?;
    let category = canonical.as_str();

    let mut tx = state.db.begin().await?;

    // Move channels out of this category into uncategorized space.
    // They must remain in the server and appear at the top of uncategorized list.
    let moving_channel_ids: Vec<Uuid> = sqlx::query_scalar(
        "SELECT id FROM channels WHERE server_id = $1 AND category = $2 ORDER BY position",
    )
    .bind(server_id)
    .bind(category)
    .fetch_all(&mut *tx)
    .await?;

    let mut move_to = query
        .move_to
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .map(str::to_string)
        .filter(|target| !target.eq_ignore_ascii_case(category))
        .unwrap_or_else(|| "General".to_string());

    // Never move channels back into the same category being deleted.
    // If no alternative category exists and the category still has channels,
    // block deletion instead of silently creating legacy fallback categories.
    if !moving_channel_ids.is_empty() && move_to.eq_ignore_ascii_case(category) {
        let alternative: Option<String> = sqlx::query_scalar(
            "SELECT name FROM server_channel_categories WHERE server_id = $1 AND LOWER(name) <> LOWER($2) ORDER BY position, name LIMIT 1",
        )
        .bind(server_id)
        .bind(category)
        .fetch_optional(&mut *tx)
        .await?;

        if let Some(name) = alternative {
            move_to = name;
        } else {
            return Err(AppError::Validation(
                "Cannot delete this category while it still has channels".into(),
            ));
        }
    }

    let mut moved_to: Option<String> = None;
    if moving_channel_ids.is_empty() {
        // Deleting a category deletes its overrides, and those are owner-only.
        if !category_override_rows(&state.db, server_id, Some(category))
            .await?
            .is_empty()
        {
            permissions::ensure_server_owner(&state.db, server_id, claims.sub).await?;
        }
    } else {
        ensure_category_move_allowed(
            &state.db,
            server_id,
            claims.sub,
            Some(category),
            Some(&move_to),
        )
        .await?;
        ensure_category_manageable(&state.db, server_id, &move_to, claims.sub).await?;
        let move_to = ensure_category_exists(&state.db, server_id, &move_to, claims.sub).await?;

        let max_target_pos = sqlx::query_scalar::<_, Option<i32>>(
            "SELECT MAX(position) FROM channels WHERE server_id = $1 AND category = $2",
        )
        .bind(server_id)
        .bind(&move_to)
        .fetch_one(&mut *tx)
        .await?
        .unwrap_or(-1);

        for (idx, channel_id) in moving_channel_ids.iter().enumerate() {
            sqlx::query("UPDATE channels SET category = $1, position = $2 WHERE id = $3")
                .bind(&move_to)
                .bind(max_target_pos + idx as i32 + 1)
                .bind(channel_id)
                .execute(&mut *tx)
                .await
                .map_err(|error| match error {
                    sqlx::Error::Database(database) if database.is_unique_violation() => {
                        AppError::Conflict(
                            "The target category already has a channel with the same name and type"
                                .into(),
                        )
                    }
                    other => other.into(),
                })?;
        }
        moved_to = Some(move_to);
    }

    sqlx::query("DELETE FROM server_channel_categories WHERE server_id = $1 AND name = $2")
        .bind(server_id)
        .bind(category)
        .execute(&mut *tx)
        .await?;
    // Overrides are keyed by name; left behind they would apply to a new category of that name.
    sqlx::query(
        "DELETE FROM channel_category_role_overrides WHERE server_id = $1 AND category = $2",
    )
    .bind(server_id)
    .bind(category)
    .execute(&mut *tx)
    .await?;
    audit::log_in_transaction(
        &mut tx,
        claims.sub,
        Some(server_id),
        "category_delete",
        "category",
        None,
        Some(serde_json::json!({
            "name": category,
            "moved_channels": moving_channel_ids.len(),
            "moved_to": moved_to,
        })),
    )
    .await?;

    tx.commit().await?;

    crate::ws::publish_event(&state, WsEvent::ServerChannelsUpdated { server_id }).await;
    if !moving_channel_ids.is_empty() {
        voice_revoke::revoke_invalid_voice_sessions_for_server(
            &state,
            server_id,
            "category deleted",
        )
        .await?;
    }

    Ok(Json(serde_json::json!({ "message": "Category deleted" })))
}

async fn rename_category(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path((server_id, category)): Path<(Uuid, String)>,
    Json(body): Json<RenameCategoryRequest>,
) -> Result<Json<CategoryNameResponse>, AppError> {
    permissions::ensure_server_permission(
        &state.db,
        server_id,
        claims.sub,
        Permissions::MANAGE_CHANNELS,
    )
    .await?;

    let old_name = category.trim();
    if old_name.is_empty() {
        return Err(AppError::Validation("Category name is required".into()));
    }
    let canonical_old =
        ensure_category_manageable(&state.db, server_id, old_name, claims.sub).await?;
    let old_name = canonical_old.as_str();

    let new_name = body.name.trim();
    validate_category_name(new_name)?;
    if new_name == old_name {
        return Ok(Json(CategoryNameResponse {
            name: new_name.to_string(),
        }));
    }

    backfill_category_rows(&state.db, server_id).await?;

    let old_exists = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM server_channel_categories WHERE server_id = $1 AND name = $2",
    )
    .bind(server_id)
    .bind(old_name)
    .fetch_one(&state.db)
    .await?;

    if old_exists == 0 {
        return Err(AppError::NotFound("Category not found".into()));
    }

    let new_exists = sqlx::query_scalar::<_, i64>(
        r#"SELECT COUNT(*)
           FROM server_channel_categories
           WHERE server_id = $1
             AND LOWER(name) = LOWER($2)
             AND name <> $3"#,
    )
    .bind(server_id)
    .bind(new_name)
    .bind(old_name)
    .fetch_one(&state.db)
    .await?;

    if new_exists > 0 {
        return Err(AppError::Validation("Category already exists".into()));
    }

    let mut tx = state.db.begin().await?;

    sqlx::query(
        "UPDATE server_channel_categories SET name = $1 WHERE server_id = $2 AND name = $3",
    )
    .bind(new_name)
    .bind(server_id)
    .bind(old_name)
    .execute(&mut *tx)
    .await?;

    sqlx::query("UPDATE channels SET category = $1 WHERE server_id = $2 AND category = $3")
        .bind(new_name)
        .bind(server_id)
        .bind(old_name)
        .execute(&mut *tx)
        .await?;

    sqlx::query(
        "UPDATE channel_category_role_overrides SET category = $1 WHERE server_id = $2 AND category = $3",
    )
    .bind(new_name)
    .bind(server_id)
    .bind(old_name)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;

    audit::log(
        &state.db,
        claims.sub,
        Some(server_id),
        "category_rename",
        "category",
        None,
        Some(serde_json::json!({
            "old_name": old_name,
            "new_name": new_name
        })),
    )
    .await?;

    crate::ws::publish_event(&state, WsEvent::ServerChannelsUpdated { server_id }).await;

    Ok(Json(CategoryNameResponse {
        name: new_name.to_string(),
    }))
}

async fn list_category_overrides(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path((server_id, category)): Path<(Uuid, String)>,
) -> Result<Json<Vec<CategoryOverride>>, AppError> {
    permissions::ensure_server_permission(
        &state.db,
        server_id,
        claims.sub,
        Permissions::MANAGE_CHANNELS,
    )
    .await?;

    let category = category.trim();
    if category.is_empty() {
        return Err(AppError::Validation("Category name is required".into()));
    }
    ensure_category_manageable(&state.db, server_id, category, claims.sub).await?;

    let overrides = sqlx::query_as::<_, CategoryOverride>(
        r#"SELECT role_id, allow, deny
           FROM channel_category_role_overrides
           WHERE server_id = $1 AND category = $2"#,
    )
    .bind(server_id)
    .bind(category)
    .fetch_all(&state.db)
    .await?;

    Ok(Json(overrides))
}

async fn update_category_override(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path((server_id, category, role_id)): Path<(Uuid, String, Uuid)>,
    Json(body): Json<UpdateCategoryOverrideRequest>,
) -> Result<Json<CategoryOverride>, AppError> {
    // Permission overrides are owner-only; channel managers can still edit the category itself.
    permissions::ensure_server_owner(&state.db, server_id, claims.sub).await?;
    permissions::validate_override_bits(body.allow, body.deny)?;

    let category = category.trim();
    if category.is_empty() {
        return Err(AppError::Validation("Category name is required".into()));
    }
    // Check the role first: a request for an unknown role must not leave a new category behind.
    let role_name = role_name_in_server(&state.db, server_id, role_id).await?;
    let category = ensure_category_exists(&state.db, server_id, category, claims.sub).await?;

    let mut tx = state.db.begin().await?;
    let previous = sqlx::query_as::<_, CategoryOverride>(
        r#"SELECT role_id, allow, deny
           FROM channel_category_role_overrides
           WHERE server_id = $1 AND category = $2 AND role_id = $3
           FOR UPDATE"#,
    )
    .bind(server_id)
    .bind(&category)
    .bind(role_id)
    .fetch_optional(&mut *tx)
    .await?;
    let ov = sqlx::query_as::<_, CategoryOverride>(
        r#"INSERT INTO channel_category_role_overrides (server_id, category, role_id, allow, deny)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (server_id, category, role_id)
           DO UPDATE SET allow = EXCLUDED.allow, deny = EXCLUDED.deny
           RETURNING role_id, allow, deny"#,
    )
    .bind(server_id)
    .bind(&category)
    .bind(role_id)
    .bind(body.allow)
    .bind(body.deny)
    .fetch_one(&mut *tx)
    .await?;
    let previous_bits = previous.map(|row| (row.allow, row.deny));
    if previous_bits != Some((ov.allow, ov.deny)) {
        audit::log_in_transaction(
            &mut tx,
            claims.sub,
            Some(server_id),
            "category_override_update",
            "category",
            None,
            Some(override_audit_details(
                "category",
                &category,
                &role_name,
                role_id,
                previous_bits,
                Some((ov.allow, ov.deny)),
            )),
        )
        .await?;
    }
    tx.commit().await?;

    crate::ws::publish_event(&state, WsEvent::ServerChannelsUpdated { server_id }).await;
    voice_revoke::revoke_invalid_voice_sessions_for_server(
        &state,
        server_id,
        "category permissions updated",
    )
    .await?;

    Ok(Json(ov))
}

async fn delete_category_override(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path((server_id, category, role_id)): Path<(Uuid, String, Uuid)>,
) -> Result<Json<serde_json::Value>, AppError> {
    // Permission overrides are owner-only; channel managers can still edit the category itself.
    permissions::ensure_server_owner(&state.db, server_id, claims.sub).await?;

    let category = category.trim();
    if category.is_empty() {
        return Err(AppError::Validation("Category name is required".into()));
    }

    let mut tx = state.db.begin().await?;
    let deleted: Option<(String, i64, i64)> = sqlx::query_as(
        r#"DELETE FROM channel_category_role_overrides
           WHERE server_id = $1 AND category = $2 AND role_id = $3
           RETURNING category, allow, deny"#,
    )
    .bind(server_id)
    .bind(category)
    .bind(role_id)
    .fetch_optional(&mut *tx)
    .await?;
    if let Some((deleted_category, allow, deny)) = deleted {
        let role_name: Option<String> =
            sqlx::query_scalar("SELECT name FROM server_roles WHERE id = $1 AND server_id = $2")
                .bind(role_id)
                .bind(server_id)
                .fetch_optional(&mut *tx)
                .await?;
        audit::log_in_transaction(
            &mut tx,
            claims.sub,
            Some(server_id),
            "category_override_delete",
            "category",
            None,
            Some(override_audit_details(
                "category",
                &deleted_category,
                role_name.as_deref().unwrap_or_default(),
                role_id,
                Some((allow, deny)),
                None,
            )),
        )
        .await?;
    }
    tx.commit().await?;

    crate::ws::publish_event(&state, WsEvent::ServerChannelsUpdated { server_id }).await;
    voice_revoke::revoke_invalid_voice_sessions_for_server(
        &state,
        server_id,
        "category permissions deleted",
    )
    .await?;

    Ok(Json(serde_json::json!({ "message": "Override deleted" })))
}

async fn reorder_categories(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(server_id): Path<Uuid>,
    Json(body): Json<ReorderCategoriesRequest>,
) -> Result<Json<serde_json::Value>, AppError> {
    permissions::ensure_server_permission(
        &state.db,
        server_id,
        claims.sub,
        Permissions::MANAGE_CHANNELS,
    )
    .await?;

    if body.category_names.is_empty() {
        return Err(AppError::Validation(
            "category_names cannot be empty".into(),
        ));
    }

    backfill_category_rows(&state.db, server_id).await?;

    let existing: Vec<String> = sqlx::query_scalar(
        "SELECT name FROM server_channel_categories WHERE server_id = $1 ORDER BY position, name",
    )
    .bind(server_id)
    .fetch_all(&state.db)
    .await?;
    // Reordering covers what the caller can see; hidden categories keep their places.
    let visible = visible_category_names(&state.db, server_id, claims.sub, &existing).await?;

    if visible.len() != body.category_names.len() {
        return Err(AppError::Validation(
            "category_names must include every category in the server".into(),
        ));
    }

    let mut set = std::collections::HashSet::new();
    for name in &body.category_names {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err(AppError::Validation("Category name cannot be empty".into()));
        }
        if !set.insert(trimmed.to_string()) {
            return Err(AppError::Validation(
                "Duplicate category names are not allowed".into(),
            ));
        }
    }

    if set != visible {
        return Err(AppError::Validation(
            "category_names includes unknown category names".into(),
        ));
    }

    let old_order: Vec<&str> = existing
        .iter()
        .filter(|name| visible.contains(name.as_str()))
        .map(String::as_str)
        .collect();
    let new_order: Vec<&str> = body.category_names.iter().map(|name| name.trim()).collect();
    let mut requested = body.category_names.iter().map(|name| name.trim());
    let mut tx = state.db.begin().await?;
    for (idx, current) in existing.iter().enumerate() {
        let name = if visible.contains(current) {
            requested.next().unwrap_or(current)
        } else {
            current
        };
        sqlx::query(
            "UPDATE server_channel_categories SET position = $1 WHERE server_id = $2 AND name = $3",
        )
        .bind(idx as i32)
        .bind(server_id)
        .bind(name)
        .execute(&mut *tx)
        .await?;
    }
    if old_order != new_order {
        audit::log_in_transaction(
            &mut tx,
            claims.sub,
            Some(server_id),
            "category_reorder",
            "server",
            None,
            Some(serde_json::json!({
                "old_order": old_order,
                "new_order": new_order,
            })),
        )
        .await?;
    }
    tx.commit().await?;

    crate::ws::publish_event(&state, WsEvent::ServerChannelsUpdated { server_id }).await;

    Ok(Json(
        serde_json::json!({ "message": "Categories reordered" }),
    ))
}

async fn ensure_channel_manage_permission(
    state: &AppState,
    server_id: Uuid,
    user_id: Uuid,
) -> Result<(), AppError> {
    permissions::ensure_server_permission(
        &state.db,
        server_id,
        user_id,
        Permissions::MANAGE_CHANNELS,
    )
    .await
}

async fn ensure_channel_manage_permission_for_channel(
    state: &AppState,
    channel_id: Uuid,
    user_id: Uuid,
) -> Result<(), AppError> {
    permissions::ensure_channel_permission(
        &state.db,
        channel_id,
        user_id,
        Permissions::MANAGE_CHANNELS,
    )
    .await
}

/// Server-wide channel management stops at a category's overrides: the caller must be able to
/// see the category (a hidden one looks missing) and manage channels in it.
///
/// Checks that the caller may manage the category and returns its stored name, matched
/// case-insensitively, so later queries use the exact spelling saved in the database.
async fn ensure_category_manageable(
    db: &sqlx::PgPool,
    server_id: Uuid,
    category: &str,
    user_id: Uuid,
) -> Result<String, AppError> {
    let canonical: Option<String> = sqlx::query_scalar(
        "SELECT name FROM server_channel_categories WHERE server_id = $1 AND LOWER(name) = LOWER($2) ORDER BY name LIMIT 1",
    )
    .bind(server_id)
    .bind(category.trim())
    .fetch_optional(db)
    .await?;
    let perms = permissions::get_user_category_permissions(
        db,
        server_id,
        canonical.as_deref().unwrap_or(category),
        user_id,
    )
    .await?;
    if !perms.contains(Permissions::VIEW_SERVER) {
        return Err(AppError::NotFound("Category not found".into()));
    }
    if !perms.contains(Permissions::MANAGE_CHANNELS) {
        return Err(AppError::Forbidden("Missing required permission".into()));
    }
    Ok(canonical.unwrap_or_else(|| category.trim().to_string()))
}

/// Role overrides of a category as sorted `(role_id, allow, deny)` rows; none for no category.
/// A name that matches no existing category resolves to an empty set, like a new category.
async fn category_override_rows(
    db: &sqlx::PgPool,
    server_id: Uuid,
    category: Option<&str>,
) -> Result<Vec<(Uuid, i64, i64)>, AppError> {
    let Some(category) = category.map(str::trim).filter(|v| !v.is_empty()) else {
        return Ok(Vec::new());
    };
    let canonical: Option<String> = sqlx::query_scalar(
        "SELECT name FROM server_channel_categories WHERE server_id = $1 AND LOWER(name) = LOWER($2) ORDER BY name LIMIT 1",
    )
    .bind(server_id)
    .bind(category)
    .fetch_optional(db)
    .await?;
    let rows = sqlx::query_as::<_, (Uuid, i64, i64)>(
        r#"SELECT role_id, allow, deny
           FROM channel_category_role_overrides
           WHERE server_id = $1 AND category = $2
           ORDER BY role_id"#,
    )
    .bind(server_id)
    .bind(canonical.as_deref().unwrap_or(category))
    .fetch_all(db)
    .await?;
    Ok(rows)
}

/// Moving channels to a category with different role overrides changes who can see and use
/// them. Permission overrides are owner-only, so such a move is too; moves between categories
/// with identical overrides stay open to channel managers.
async fn ensure_category_move_allowed(
    db: &sqlx::PgPool,
    server_id: Uuid,
    user_id: Uuid,
    from: Option<&str>,
    to: Option<&str>,
) -> Result<(), AppError> {
    let from = from.map(str::trim).filter(|v| !v.is_empty());
    let to = to.map(str::trim).filter(|v| !v.is_empty());
    if from == to {
        return Ok(());
    }
    if category_override_rows(db, server_id, from).await?
        == category_override_rows(db, server_id, to).await?
    {
        return Ok(());
    }
    permissions::ensure_server_owner(db, server_id, user_id)
        .await
        .map_err(|error| match error {
            AppError::Forbidden(_) => AppError::Forbidden(
                "Only the server owner can move channels between categories with different permissions"
                    .into(),
            ),
            other => other,
        })
}

/// Returns the stored name of `category`, creating it (and its audit entry, attributed to
/// `actor_id`) when the server does not have it yet.
async fn ensure_category_exists(
    db: &sqlx::PgPool,
    server_id: Uuid,
    category: &str,
    actor_id: Uuid,
) -> Result<String, AppError> {
    let name = category.trim();
    validate_category_name(name)?;

    backfill_category_rows(db, server_id).await?;

    let existing: Option<String> = sqlx::query_scalar(
        "SELECT name FROM server_channel_categories WHERE server_id = $1 AND LOWER(name) = LOWER($2) ORDER BY name LIMIT 1",
    )
    .bind(server_id)
    .bind(name)
    .fetch_optional(db)
    .await?;
    if let Some(existing_name) = existing {
        return Ok(existing_name);
    }

    // New categories are added under the server row lock, so parallel requests cannot pass
    // the cap together. Every caller passes the pool, never an open transaction.
    let mut tx = db.begin().await?;
    let locked_server_id =
        sqlx::query_scalar::<_, Uuid>("SELECT id FROM servers WHERE id = $1 FOR NO KEY UPDATE")
            .bind(server_id)
            .fetch_optional(&mut *tx)
            .await?;
    if locked_server_id.is_none() {
        return Err(AppError::NotFound("Server not found".into()));
    }
    let existing: Option<String> = sqlx::query_scalar(
        "SELECT name FROM server_channel_categories WHERE server_id = $1 AND LOWER(name) = LOWER($2) ORDER BY name LIMIT 1",
    )
    .bind(server_id)
    .bind(name)
    .fetch_optional(&mut *tx)
    .await?;
    if let Some(existing_name) = existing {
        tx.commit().await?;
        return Ok(existing_name);
    }
    let category_count = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM server_channel_categories WHERE server_id = $1",
    )
    .bind(server_id)
    .fetch_one(&mut *tx)
    .await?;
    if category_count >= MAX_CATEGORIES_PER_SERVER {
        return Err(AppError::Validation(format!(
            "This server already has the maximum of {MAX_CATEGORIES_PER_SERVER} categories"
        )));
    }

    let max_pos = sqlx::query_scalar::<_, Option<i32>>(
        "SELECT MAX(position) FROM server_channel_categories WHERE server_id = $1",
    )
    .bind(server_id)
    .fetch_one(&mut *tx)
    .await?
    .unwrap_or(-1);

    let inserted = sqlx::query(
        r#"INSERT INTO server_channel_categories (server_id, name, position)
           VALUES ($1, $2, $3)
           ON CONFLICT (server_id, name) DO NOTHING"#,
    )
    .bind(server_id)
    .bind(name)
    .bind(max_pos + 1)
    .execute(&mut *tx)
    .await?;
    if inserted.rows_affected() > 0 {
        audit::log_in_transaction(
            &mut tx,
            actor_id,
            Some(server_id),
            "category_create",
            "category",
            None,
            Some(serde_json::json!({ "name": name })),
        )
        .await?;
    }
    tx.commit().await?;

    Ok(name.to_string())
}

async fn backfill_category_rows(db: &sqlx::PgPool, server_id: Uuid) -> Result<(), AppError> {
    sqlx::query(
        r#"
        WITH base AS (
            SELECT COALESCE(MAX(position), -1) AS max_pos
            FROM server_channel_categories
            WHERE server_id = $1
        ),
        missing AS (
            SELECT c.category AS name, MIN(c.position) AS min_pos
            FROM channels c
            LEFT JOIN server_channel_categories scc
              ON scc.server_id = $1
             AND scc.name = c.category
            WHERE c.server_id = $1
              AND c.category IS NOT NULL
              AND BTRIM(c.category) <> ''
              AND scc.name IS NULL
            GROUP BY c.category
        ),
        ranked AS (
            SELECT name, ROW_NUMBER() OVER (ORDER BY min_pos, name) AS rn
            FROM missing
        )
        INSERT INTO server_channel_categories (server_id, name, position)
        SELECT $1, r.name, (SELECT max_pos FROM base) + r.rn
        FROM ranked r
        ON CONFLICT (server_id, name) DO NOTHING
        "#,
    )
    .bind(server_id)
    .execute(db)
    .await?;

    Ok(())
}

fn validate_channel_name(name: &str) -> Result<(), AppError> {
    let len = name.chars().count();
    if len == 0 || len > MAX_CHANNEL_NAME_CHARS {
        return Err(AppError::Validation(format!(
            "Channel name must be 1-{} characters",
            MAX_CHANNEL_NAME_CHARS
        )));
    }

    let mut last_was_space = false;
    for c in name.chars() {
        let allowed = c.is_alphanumeric() || c == ' ' || c == '#' || c == '-' || c == '_';
        if !allowed {
            return Err(AppError::Validation(
                "Channel name can only include letters, numbers, spaces, '#', '-' and '_'".into(),
            ));
        }
        if c == ' ' {
            if last_was_space {
                return Err(AppError::Validation(
                    "Channel name cannot contain consecutive spaces".into(),
                ));
            }
            last_was_space = true;
        } else {
            last_was_space = false;
        }
    }

    Ok(())
}

fn normalize_channel_description(raw: Option<&str>) -> Result<Option<String>, AppError> {
    let Some(value) = raw.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(None);
    };

    let len = value.chars().count();
    if len > MAX_CHANNEL_DESCRIPTION_CHARS {
        return Err(AppError::Validation(format!(
            "Channel description must be {} characters or fewer",
            MAX_CHANNEL_DESCRIPTION_CHARS
        )));
    }

    Ok(Some(value.to_string()))
}

fn validate_category_name(name: &str) -> Result<(), AppError> {
    let len = name.chars().count();
    if len == 0 || len > MAX_CATEGORY_NAME_CHARS {
        return Err(AppError::Validation(format!(
            "Category name must be 1-{} characters",
            MAX_CATEGORY_NAME_CHARS
        )));
    }

    let mut last_was_space = false;
    for c in name.chars() {
        let allowed = c.is_alphanumeric() || c == ' ' || c == '#' || c == '-' || c == '_';
        if !allowed {
            return Err(AppError::Validation(
                "Category name can only include letters, numbers, spaces, '#', '-' and '_'".into(),
            ));
        }
        if c == ' ' {
            if last_was_space {
                return Err(AppError::Validation(
                    "Category name cannot contain consecutive spaces".into(),
                ));
            }
            last_was_space = true;
        } else {
            last_was_space = false;
        }
    }

    Ok(())
}

async fn ensure_channel_name_unique(
    db: &sqlx::PgPool,
    server_id: Uuid,
    channel_type: &str,
    category: Option<&str>,
    name: &str,
    exclude_channel_id: Option<Uuid>,
) -> Result<(), AppError> {
    let exists = sqlx::query_scalar::<_, i64>(
        r#"
        SELECT COUNT(*)
        FROM channels
        WHERE server_id = $1
          AND channel_type = $2
          AND LOWER(COALESCE(category, '')) = LOWER(COALESCE($3, ''))
          AND LOWER(name) = LOWER($4)
          AND ($5::UUID IS NULL OR id <> $5)
        "#,
    )
    .bind(server_id)
    .bind(channel_type)
    .bind(category)
    .bind(name)
    .bind(exclude_channel_id)
    .fetch_one(db)
    .await?;

    if exists > 0 {
        return Err(channel_name_taken());
    }

    Ok(())
}

fn channel_name_taken() -> AppError {
    AppError::Validation(
        "A channel with this name already exists in this category and channel type".into(),
    )
}

/// Another request may take the name after `ensure_channel_name_unique` looked; the unique index
/// refuses the second one then.
fn channel_name_taken_meanwhile(error: sqlx::Error) -> AppError {
    match error {
        sqlx::Error::Database(database) if database.is_unique_violation() => channel_name_taken(),
        other => other.into(),
    }
}

/// Extended request that includes server_id.
#[derive(Debug, serde::Deserialize)]
struct CreateChannelWithServer {
    pub server_id: Uuid,
    pub name: String,
    pub description: Option<String>,
    pub channel_type: Option<String>,
    pub category: Option<String>,
}

#[derive(Debug, serde::Deserialize)]
struct RenameChannelRequest {
    pub name: String,
    pub description: Option<String>,
    pub category: Option<String>,
}

#[derive(Debug, serde::Deserialize)]
struct ReorderChannelsRequest {
    pub server_id: Uuid,
    pub channel_ids: Vec<Uuid>,
}

#[cfg(test)]
mod tests {
    use super::{validate_category_name, validate_channel_name};

    #[test]
    fn channel_and_category_names_allow_hashes_and_unicode_letters() {
        for name in [
            "#general",
            "voice #1",
            "#Topics",
            "#\u{15f}ehir-2_test",
            &"#".repeat(32),
        ] {
            assert!(validate_channel_name(name).is_ok(), "channel: {name}");
            assert!(validate_category_name(name).is_ok(), "category: {name}");
        }
    }

    #[test]
    fn channel_and_category_names_keep_length_and_character_guards() {
        for name in [
            "",
            "two  spaces",
            "bad/name",
            "@everyone",
            "line\nbreak",
            "bad\u{0}name",
            "\u{1f600}",
            &"#".repeat(33),
        ] {
            assert!(validate_channel_name(name).is_err(), "channel: {name}");
            assert!(validate_category_name(name).is_err(), "category: {name}");
        }
    }
}
