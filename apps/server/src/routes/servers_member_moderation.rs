//! Audit log, bans, kicks, timeouts and raid events.
use super::*;

#[derive(Debug, serde::Serialize, sqlx::FromRow)]
pub(super) struct AuditLogEntry {
    pub(super) id: Uuid,
    pub(super) at: crate::timestamp::Timestamp,
    pub(super) actor_id: Uuid,
    pub(super) server_id: Option<Uuid>,
    pub(super) action: String,
    pub(super) resource_type: String,
    pub(super) resource_id: Option<Uuid>,
    pub(super) channel_id: Option<Uuid>,
    pub(super) reason: Option<String>,
    pub(super) details: Option<serde_json::Value>,
    /// Who performed the action (from users.username).
    pub(super) actor_username: Option<String>,
    pub(super) actor_avatar_url: Option<String>,
    /// Target user display name when resource is a user (e.g. kicked member, role change target).
    pub(super) resource_username: Option<String>,
    /// Channel display name captured through the current channel relationship.
    pub(super) channel_name: Option<String>,
}

#[derive(Debug, serde::Serialize)]
pub(super) struct AuditLogPage {
    pub(super) entries: Vec<AuditLogEntry>,
    pub(super) next_before: Option<Uuid>,
}

#[derive(Debug, Default, serde::Deserialize)]
pub(super) struct AuditLogQuery {
    pub(super) action: Option<String>,
    pub(super) actor_id: Option<Uuid>,
    pub(super) target_id: Option<Uuid>,
    pub(super) channel_id: Option<Uuid>,
    pub(super) before: Option<Uuid>,
    pub(super) limit: Option<i64>,
}

#[derive(Debug, serde::Deserialize)]
pub(super) struct BanMemberRequest {
    pub(super) reason: Option<String>,
}

#[derive(Debug, serde::Deserialize)]
pub(super) struct KickMemberRequest {
    pub(super) reason: Option<String>,
}

#[derive(Debug, serde::Deserialize)]
pub(super) struct TimeoutMemberRequest {
    pub(super) duration_minutes: Option<i64>,
    pub(super) reason: Option<String>,
}

#[derive(Debug, serde::Serialize, sqlx::FromRow)]
pub(super) struct ServerBanEntry {
    pub(super) user_id: Uuid,
    pub(super) banned_by: Uuid,
    pub(super) reason: Option<String>,
    pub(super) created_at: crate::timestamp::Timestamp,
    pub(super) username: String,
    pub(super) avatar_url: Option<String>,
    pub(super) banned_by_username: String,
}

pub(super) async fn ensure_moderation_view_permission(
    state: &AppState,
    server_id: Uuid,
    user_id: Uuid,
) -> Result<(), AppError> {
    let perms = permissions::get_user_server_permissions(&state.db, server_id, user_id).await?;
    if perms.intersects(
        Permissions::VIEW_AUDIT_LOG | Permissions::BAN_MEMBERS | Permissions::MANAGE_MESSAGES,
    ) {
        Ok(())
    } else {
        Err(AppError::Forbidden(
            "Missing permission to view moderation activity".into(),
        ))
    }
}

pub(super) async fn ensure_timeout_permission(
    state: &AppState,
    server_id: Uuid,
    user_id: Uuid,
) -> Result<(), AppError> {
    permissions::ensure_server_permission(
        &state.db,
        server_id,
        user_id,
        Permissions::MANAGE_MESSAGES,
    )
    .await
}

pub(super) async fn ensure_member_timeout_target(
    state: &AppState,
    server_id: Uuid,
    actor_id: Uuid,
    target_id: Uuid,
) -> Result<Server, AppError> {
    if actor_id == target_id {
        return Err(AppError::Validation("Cannot timeout yourself".into()));
    }

    let server = sqlx::query_as::<_, Server>("SELECT * FROM servers WHERE id = $1")
        .bind(server_id)
        .fetch_optional(&state.db)
        .await?
        .ok_or(AppError::NotFound("Server not found".into()))?;

    if server.owner_id == target_id {
        return Err(AppError::Forbidden(
            "Cannot timeout the server owner".into(),
        ));
    }

    let is_member = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM server_members WHERE server_id = $1 AND user_id = $2",
    )
    .bind(server_id)
    .bind(target_id)
    .fetch_one(&state.db)
    .await?;
    if is_member == 0 {
        return Err(AppError::NotFound("Member not found".into()));
    }

    let caller_pos =
        permissions::get_user_highest_role_position(&state.db, server_id, actor_id).await?;
    let target_pos =
        permissions::get_user_highest_role_position(&state.db, server_id, target_id).await?;
    if caller_pos >= target_pos {
        return Err(AppError::Forbidden(
            "You cannot timeout a member with an equal or higher role than yourself".into(),
        ));
    }

    Ok(server)
}

/// Trims a moderation reason (`action` names it in the error: "Timeout", "Kick", "Ban").
pub(super) fn normalize_moderation_reason(
    reason: Option<&str>,
    action: &str,
) -> Result<Option<String>, AppError> {
    let trimmed = reason.map(str::trim).filter(|value| !value.is_empty());
    if let Some(value) = trimmed {
        if value.chars().count() > 500 {
            return Err(AppError::Validation(format!(
                "{action} reason must be at most 500 characters"
            )));
        }
        return Ok(Some(value.to_string()));
    }
    Ok(None)
}

/// Stored action names an audit filter value covers. Channel edits were written as
/// `channel_rename` before v0.8.0, so the `channel_update` filter still finds them.
fn audit_action_aliases(action: &str) -> Vec<String> {
    match action {
        "channel_update" => vec!["channel_update".into(), "channel_rename".into()],
        other => vec![other.to_string()],
    }
}

/// GET /api/servers/:server_id/audit-log — list audit log for server (owner/admin only).
pub(super) async fn get_audit_log(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(server_id): Path<Uuid>,
    Query(query): Query<AuditLogQuery>,
) -> Result<Json<AuditLogPage>, AppError> {
    // Require VIEW_AUDIT_LOG permission for audit log access.
    permissions::ensure_server_permission(
        &state.db,
        server_id,
        claims.sub,
        Permissions::VIEW_AUDIT_LOG,
    )
    .await?;

    let action = query
        .action
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    if action.is_some_and(|value| {
        value.len() > 50
            || !value
                .bytes()
                .all(|byte| byte.is_ascii_lowercase() || byte == b'_')
    }) {
        return Err(AppError::Validation("Invalid audit action filter".into()));
    }

    let limit = query.limit.unwrap_or(50).clamp(1, 100);
    let mut builder = QueryBuilder::<Postgres>::new(
        r#"SELECT a.id, a.at, a.actor_id, a.server_id, a.action, a.resource_type,
                  a.resource_id, place.channel_id, a.reason, a.details,
                  u_actor.username AS actor_username,
                  public_avatar_url(u_actor.id, u_actor.avatar_version, u_actor.avatar_url) AS actor_avatar_url,
                  u_resource.username AS resource_username,
                  c.name AS channel_name
           FROM audit_log a
           LEFT JOIN users u_actor ON u_actor.id = a.actor_id
           LEFT JOIN users u_resource ON u_resource.id = a.resource_id
           CROSS JOIN LATERAL (
               -- Edits and pins of messages keep their channel in the details.
               SELECT COALESCE(
                   a.channel_id,
                   CASE
                       WHEN a.action IN ('message_edit', 'message_pin', 'message_unpin')
                            AND a.details->>'channel_id' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
                       THEN (a.details->>'channel_id')::uuid
                   END
               ) AS channel_id
           ) place
           LEFT JOIN channels c ON c.id = place.channel_id
           WHERE a.server_id = "#,
    );
    builder.push_bind(server_id);

    if let Some(action) = action {
        builder
            .push(" AND a.action = ANY(")
            .push_bind(audit_action_aliases(action))
            .push(")");
    }
    if let Some(actor_id) = query.actor_id {
        builder.push(" AND a.actor_id = ").push_bind(actor_id);
    }
    if let Some(target_id) = query.target_id {
        builder.push(" AND a.resource_id = ").push_bind(target_id);
    }
    if let Some(channel_id) = query.channel_id {
        builder
            .push(" AND place.channel_id = ")
            .push_bind(channel_id);
    }
    if let Some(before) = query.before {
        builder.push(
            " AND (a.at, a.id) < (SELECT cursor.at, cursor.id FROM audit_log cursor WHERE cursor.id = ",
        );
        builder.push_bind(before);
        builder.push(" AND cursor.server_id = ");
        builder.push_bind(server_id);
        builder.push(")");
    }
    builder.push(" ORDER BY a.at DESC, a.id DESC LIMIT ");
    builder.push_bind(limit + 1);

    let mut entries = builder
        .build_query_as::<AuditLogEntry>()
        .fetch_all(&state.db)
        .await?;
    let has_more = entries.len() > limit as usize;
    entries.truncate(limit as usize);
    let mut access = ChannelReadAccess::new(claims.sub);
    for entry in &mut entries {
        let channel_id = entry.channel_id.or_else(|| {
            entry
                .details
                .as_ref()
                .and_then(|details| details.get("channel_id"))
                .and_then(|value| value.as_str())
                .and_then(|value| Uuid::parse_str(value).ok())
        });
        // Quotes whose channel is gone or unknown stay hidden: access can no longer be checked.
        if let Some(channel_id) = channel_id {
            if access.allows(&state.db, channel_id).await {
                continue;
            }
        }
        if let Some(serde_json::Value::Object(details)) = entry.details.as_mut() {
            let mut hidden = false;
            for key in QUOTED_CONTENT_KEYS {
                hidden |= details.remove(key).is_some();
            }
            if hidden {
                details.insert("content_hidden".into(), serde_json::Value::Bool(true));
            }
        }
    }
    let next_before = if has_more {
        entries.last().map(|entry| entry.id)
    } else {
        None
    };

    Ok(Json(AuditLogPage {
        entries,
        next_before,
    }))
}

pub(super) async fn ban_member(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path((server_id, user_id)): Path<(Uuid, Uuid)>,
    Json(body): Json<BanMemberRequest>,
) -> Result<Json<serde_json::Value>, AppError> {
    if claims.sub == user_id {
        return Err(AppError::Validation("Cannot ban yourself".into()));
    }

    let server = sqlx::query_as::<_, Server>("SELECT * FROM servers WHERE id = $1")
        .bind(server_id)
        .fetch_optional(&state.db)
        .await?
        .ok_or(AppError::NotFound("Server not found".into()))?;

    permissions::ensure_server_permission(
        &state.db,
        server_id,
        claims.sub,
        Permissions::BAN_MEMBERS,
    )
    .await?;

    if server.owner_id == user_id {
        return Err(AppError::Forbidden("Cannot ban the server owner".into()));
    }

    let target_exists = sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM users WHERE id = $1")
        .bind(user_id)
        .fetch_one(&state.db)
        .await?;
    if target_exists == 0 {
        return Err(AppError::NotFound("User not found".into()));
    }

    let is_member = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM server_members WHERE server_id = $1 AND user_id = $2",
    )
    .bind(server_id)
    .bind(user_id)
    .fetch_one(&state.db)
    .await?;
    if is_member > 0 {
        let caller_pos =
            permissions::get_user_highest_role_position(&state.db, server_id, claims.sub).await?;
        let target_pos =
            permissions::get_user_highest_role_position(&state.db, server_id, user_id).await?;
        if caller_pos >= target_pos {
            return Err(AppError::Forbidden(
                "You cannot ban a member with an equal or higher role than yourself".into(),
            ));
        }
    }

    let reason = normalize_moderation_reason(body.reason.as_deref(), "Ban")?;

    let mut tx = state.db.begin().await?;
    server_membership::lock_membership(&mut tx, server_id, user_id).await?;
    if server_membership::lock_server_owner(&mut tx, server_id).await? == Some(user_id) {
        return Err(AppError::Forbidden("Cannot ban the server owner".into()));
    }

    sqlx::query(
        r#"INSERT INTO server_bans (server_id, user_id, banned_by, reason, created_at)
           VALUES ($1, $2, $3, $4, NOW())
           ON CONFLICT (server_id, user_id)
           DO UPDATE SET banned_by = EXCLUDED.banned_by, reason = EXCLUDED.reason"#,
    )
    .bind(server_id)
    .bind(user_id)
    .bind(claims.sub)
    .bind(&reason)
    .execute(&mut *tx)
    .await?;

    let removed_member = server_membership::remove_member(&mut tx, server_id, user_id).await?;

    tx.commit().await?;

    audit::log(
        &state.db,
        claims.sub,
        Some(server_id),
        "member_ban",
        "member",
        Some(user_id),
        Some(serde_json::json!({ "reason": reason })),
    )
    .await?;

    if removed_member {
        crate::ws::publish_event(
            &state,
            WsEvent::MemberLeft {
                server_id,
                user_id,
                reason: None,
            },
        )
        .await;
        // The removed account no longer passes the member check for broadcasts, so tell it directly
        // and let every open client drop the server instead of showing a dead channel.
        crate::ws::publish_user_event(
            &state,
            user_id,
            WsEvent::MemberLeft {
                server_id,
                user_id,
                reason: Some("banned".into()),
            },
        )
        .await;
        voice_revoke::revoke_user_voice_access_for_server(
            &state,
            server_id,
            user_id,
            "member banned",
        )
        .await?;
    }

    Ok(Json(serde_json::json!({
        "message": "Member banned",
        "removed_member": removed_member
    })))
}

pub(super) async fn timeout_member(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path((server_id, user_id)): Path<(Uuid, Uuid)>,
    Json(body): Json<TimeoutMemberRequest>,
) -> Result<Json<ServerTimeoutEntry>, AppError> {
    ensure_timeout_permission(&state, server_id, claims.sub).await?;
    ensure_member_timeout_target(&state, server_id, claims.sub, user_id).await?;

    let duration_minutes = body.duration_minutes.unwrap_or(60);
    if !(1..=10_080).contains(&duration_minutes) {
        return Err(AppError::Validation(
            "Timeout duration must be between 1 minute and 7 days".into(),
        ));
    }
    let reason = normalize_moderation_reason(body.reason.as_deref(), "Timeout")?;
    let until = Timestamp::now() + time::Duration::minutes(duration_minutes);

    // The target may have left, or become the owner, since the checks above.
    let entry = sqlx::query_as::<_, ServerTimeoutEntry>(
        r#"WITH upserted AS (
               INSERT INTO server_member_timeouts (
                   server_id, user_id, timed_out_until, timeout_by, reason, created_at, updated_at
               )
               SELECT $1, $2, $3, $4, $5, NOW(), NOW()
               WHERE EXISTS (
                         SELECT 1 FROM server_members WHERE server_id = $1 AND user_id = $2
                     )
                 AND NOT EXISTS (SELECT 1 FROM servers WHERE id = $1 AND owner_id = $2)
               ON CONFLICT (server_id, user_id)
               DO UPDATE SET
                   timed_out_until = EXCLUDED.timed_out_until,
                   timeout_by = EXCLUDED.timeout_by,
                   reason = EXCLUDED.reason,
                   updated_at = NOW()
               RETURNING server_id, user_id, timed_out_until, timeout_by, reason, created_at, updated_at
           )
           SELECT upserted.server_id,
                  upserted.user_id,
                  target.username,
                  public_avatar_url(target.id, target.avatar_version, target.avatar_url) AS avatar_url,
                  upserted.timed_out_until,
                  upserted.timeout_by,
                  moderator.username AS timeout_by_username,
                  upserted.reason,
                  upserted.created_at,
                  upserted.updated_at
           FROM upserted
           INNER JOIN users target ON target.id = upserted.user_id
           LEFT JOIN users moderator ON moderator.id = upserted.timeout_by"#,
    )
    .bind(server_id)
    .bind(user_id)
    .bind(until)
    .bind(claims.sub)
    .bind(&reason)
    .fetch_optional(&state.db)
    .await?
    .ok_or(AppError::NotFound("Member not found".into()))?;

    audit::log(
        &state.db,
        claims.sub,
        Some(server_id),
        "member_timeout_create",
        "member",
        Some(user_id),
        Some(serde_json::json!({
            "duration_minutes": duration_minutes,
            "timed_out_until": entry.timed_out_until,
            "reason": reason
        })),
    )
    .await?;

    crate::ws::publish_event(
        &state,
        WsEvent::MemberTimeoutUpdated {
            server_id,
            user_id,
            timed_out_until: Some(entry.timed_out_until),
        },
    )
    .await;
    // The timeout covers voice too: a member in a voice channel of this server is removed.
    if let Err(error) = voice_revoke::revoke_invalid_voice_sessions_for_server(
        &state,
        server_id,
        "member timed out",
    )
    .await
    {
        tracing::error!(
            "Voice removal after a timeout failed for server {}: {}",
            server_id,
            error
        );
    }

    Ok(Json(entry))
}

pub(super) async fn clear_member_timeout(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path((server_id, user_id)): Path<(Uuid, Uuid)>,
) -> Result<Json<serde_json::Value>, AppError> {
    ensure_timeout_permission(&state, server_id, claims.sub).await?;
    ensure_member_timeout_target(&state, server_id, claims.sub, user_id).await?;

    let deleted = sqlx::query(
        r#"DELETE FROM server_member_timeouts
           WHERE server_id = $1 AND user_id = $2"#,
    )
    .bind(server_id)
    .bind(user_id)
    .execute(&state.db)
    .await?;

    if deleted.rows_affected() == 0 {
        return Err(AppError::NotFound("Timeout not found".into()));
    }

    audit::log(
        &state.db,
        claims.sub,
        Some(server_id),
        "member_timeout_clear",
        "member",
        Some(user_id),
        None,
    )
    .await?;

    crate::ws::publish_event(
        &state,
        WsEvent::MemberTimeoutUpdated {
            server_id,
            user_id,
            timed_out_until: None,
        },
    )
    .await;

    Ok(Json(serde_json::json!({ "message": "Timeout cleared" })))
}

#[derive(Debug, serde::Deserialize)]
pub(super) struct ClearVoiceModerationQuery {
    #[serde(default)]
    muted: bool,
    #[serde(default)]
    deafened: bool,
}

/// DELETE /api/servers/:server_id/members/:user_id/voice-moderation?muted=true&deafened=true
/// Lifts a stored server mute and/or deafen from a member who is not in voice. In voice, the
/// voice participant menu (WebSocket `SetVoiceControl`) changes it with the channel's permissions.
pub(super) async fn clear_member_voice_moderation(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path((server_id, user_id)): Path<(Uuid, Uuid)>,
    Query(query): Query<ClearVoiceModerationQuery>,
) -> Result<Json<serde_json::Value>, AppError> {
    if !query.muted && !query.deafened {
        return Err(AppError::Validation(
            "Choose server mute, server deafen or both to remove".into(),
        ));
    }
    let perms = permissions::get_user_server_permissions(&state.db, server_id, claims.sub).await?;
    let admin = perms.contains(Permissions::MANAGE_SERVER);
    if (query.muted && !admin && !perms.contains(Permissions::MUTE_MEMBERS))
        || (query.deafened && !admin && !perms.contains(Permissions::DEAFEN_MEMBERS))
    {
        return Err(AppError::Forbidden(
            "Missing permission to change this member's voice restrictions".into(),
        ));
    }
    // Voice in another server does not count: this server's restrictions apply only here.
    if crate::ws::voice_channel_in_server(&state, user_id, server_id)
        .await?
        .is_some()
    {
        return Err(AppError::Conflict(
            "This member is in voice; change it from the voice participant menu".into(),
        ));
    }

    let (next, changed) = voice_moderation::clear_out_of_voice(
        &state.db,
        claims.sub,
        server_id,
        user_id,
        query.muted,
        query.deafened,
    )
    .await?
    .ok_or_else(|| AppError::NotFound("Member not found".into()))?;
    if changed {
        // A join that was under way read the previous state.
        crate::ws::sync_voice_moderation_after_out_of_voice_change(&state, server_id, user_id)
            .await;
    }

    Ok(Json(serde_json::json!({
        "voice_server_muted": next.muted,
        "voice_server_deafened": next.deafened,
    })))
}

/// GET /api/servers/:server_id/voice-restrictions — members with a stored server mute or deafen.
pub(super) async fn list_voice_restrictions(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(server_id): Path<Uuid>,
) -> Result<Json<Vec<ServerVoiceRestrictionEntry>>, AppError> {
    let perms = permissions::get_user_server_permissions(&state.db, server_id, claims.sub).await?;
    if !perms.intersects(
        Permissions::MANAGE_SERVER | Permissions::MUTE_MEMBERS | Permissions::DEAFEN_MEMBERS,
    ) {
        return Err(AppError::Forbidden(
            "Missing permission to view voice restrictions".into(),
        ));
    }
    let rows = sqlx::query_as::<_, ServerVoiceRestrictionEntry>(
        r#"SELECT sm.user_id, u.username, sm.voice_server_muted, sm.voice_server_deafened
           FROM server_members sm
           INNER JOIN users u ON u.id = sm.user_id
           WHERE sm.server_id = $1
             AND (sm.voice_server_muted OR sm.voice_server_deafened)
           ORDER BY u.username ASC"#,
    )
    .bind(server_id)
    .fetch_all(&state.db)
    .await?;
    Ok(Json(rows))
}

pub(super) async fn list_active_timeouts(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(server_id): Path<Uuid>,
) -> Result<Json<Vec<ServerTimeoutEntry>>, AppError> {
    ensure_moderation_view_permission(&state, server_id, claims.sub).await?;
    let rows = moderation::list_active_timeouts(&state.db, server_id).await?;
    Ok(Json(rows))
}

pub(super) async fn list_raid_events(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(server_id): Path<Uuid>,
) -> Result<Json<Vec<RaidEventEntry>>, AppError> {
    ensure_moderation_view_permission(&state, server_id, claims.sub).await?;
    let rows = moderation::list_raid_events(&state.db, server_id).await?;
    Ok(Json(rows))
}

pub(super) async fn list_bans(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(server_id): Path<Uuid>,
) -> Result<Json<Vec<ServerBanEntry>>, AppError> {
    permissions::ensure_server_permission(
        &state.db,
        server_id,
        claims.sub,
        Permissions::BAN_MEMBERS,
    )
    .await?;

    let rows = sqlx::query_as::<_, ServerBanEntry>(
        r#"SELECT sb.user_id, sb.banned_by, sb.reason, sb.created_at,
                  u.username AS username,
                  public_avatar_url(u.id, u.avatar_version, u.avatar_url) AS avatar_url,
                  ub.username AS banned_by_username
           FROM server_bans sb
           INNER JOIN users u ON u.id = sb.user_id
           INNER JOIN users ub ON ub.id = sb.banned_by
           WHERE sb.server_id = $1
           ORDER BY sb.created_at DESC"#,
    )
    .bind(server_id)
    .fetch_all(&state.db)
    .await?;

    Ok(Json(rows))
}

pub(super) async fn unban_member(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path((server_id, user_id)): Path<(Uuid, Uuid)>,
) -> Result<Json<serde_json::Value>, AppError> {
    permissions::ensure_server_permission(
        &state.db,
        server_id,
        claims.sub,
        Permissions::BAN_MEMBERS,
    )
    .await?;

    let result = sqlx::query("DELETE FROM server_bans WHERE server_id = $1 AND user_id = $2")
        .bind(server_id)
        .bind(user_id)
        .execute(&state.db)
        .await?;

    if result.rows_affected() == 0 {
        return Err(AppError::NotFound("Ban entry not found".into()));
    }

    audit::log(
        &state.db,
        claims.sub,
        Some(server_id),
        "member_unban",
        "member",
        Some(user_id),
        None,
    )
    .await?;

    Ok(Json(serde_json::json!({ "message": "Member unbanned" })))
}

/// DELETE /api/servers/:server_id/members/:user_id — kick a member (requires KICK_MEMBERS).
pub(super) async fn kick_member(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path((server_id, user_id)): Path<(Uuid, Uuid)>,
    body: Option<Json<KickMemberRequest>>,
) -> Result<Json<serde_json::Value>, AppError> {
    if claims.sub == user_id {
        return Err(AppError::Validation("Cannot kick yourself".into()));
    }
    let reason = normalize_moderation_reason(
        body.as_ref().and_then(|Json(body)| body.reason.as_deref()),
        "Kick",
    )?;

    let server = sqlx::query_as::<_, Server>("SELECT * FROM servers WHERE id = $1")
        .bind(server_id)
        .fetch_optional(&state.db)
        .await?
        .ok_or(AppError::NotFound("Server not found".into()))?;

    permissions::ensure_server_permission(
        &state.db,
        server_id,
        claims.sub,
        Permissions::KICK_MEMBERS,
    )
    .await?;

    // Target must be a member.
    let is_member: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM server_members WHERE server_id = $1 AND user_id = $2)",
    )
    .bind(server_id)
    .bind(user_id)
    .fetch_one(&state.db)
    .await?;
    if !is_member {
        return Err(AppError::NotFound("Member not found".into()));
    }

    if server.owner_id == user_id {
        return Err(AppError::Forbidden("Cannot kick the server owner".into()));
    }

    // Role Hierarchy Security:
    // A user can only kick someone if their highest role position is lower (higher rank)
    // than the target's highest role position.
    let caller_pos =
        permissions::get_user_highest_role_position(&state.db, server_id, claims.sub).await?;
    let target_pos =
        permissions::get_user_highest_role_position(&state.db, server_id, user_id).await?;

    if caller_pos >= target_pos {
        return Err(AppError::Forbidden(
            "You cannot kick a member with an equal or higher role than yourself".into(),
        ));
    }

    let mut tx = state.db.begin().await?;
    server_membership::lock_membership(&mut tx, server_id, user_id).await?;
    if server_membership::lock_server_owner(&mut tx, server_id).await? == Some(user_id) {
        return Err(AppError::Forbidden("Cannot kick the server owner".into()));
    }
    if !server_membership::remove_member(&mut tx, server_id, user_id).await? {
        return Err(AppError::NotFound("Member not found".into()));
    }
    tx.commit().await?;

    crate::services::audit::log(
        &state.db,
        claims.sub,
        Some(server_id),
        "member_kick",
        "member",
        Some(user_id),
        Some(serde_json::json!({ "reason": reason })),
    )
    .await?;

    crate::ws::publish_event(
        &state,
        WsEvent::MemberLeft {
            server_id,
            user_id,
            reason: None,
        },
    )
    .await;
    // The removed account no longer passes the member check for broadcasts, so tell it directly
    // and let every open client drop the server instead of showing a dead channel.
    crate::ws::publish_user_event(
        &state,
        user_id,
        WsEvent::MemberLeft {
            server_id,
            user_id,
            reason: Some("kicked".into()),
        },
    )
    .await;
    voice_revoke::revoke_user_voice_access_for_server(&state, server_id, user_id, "member kicked")
        .await?;

    Ok(Json(serde_json::json!({ "message": "Member kicked" })))
}
