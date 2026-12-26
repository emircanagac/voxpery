//! Invite links with an expiry and a limit on how many people they admit.
use super::*;

const MAX_INVITES_PER_SERVER: i64 = 25;
const INVITE_CREATE_LIMIT: usize = 30;
const INVITE_CREATE_WINDOW: Duration = Duration::from_secs(60 * 60);
const MAX_INVITE_MINUTES: i32 = 30 * 24 * 60;
const MAX_INVITE_USES: i32 = 1000;

#[derive(Debug, serde::Serialize, sqlx::FromRow)]
pub(super) struct ServerInvite {
    code: String,
    created_at: Timestamp,
    expires_at: Option<Timestamp>,
    max_uses: Option<i32>,
    uses: i32,
}

#[derive(Debug, serde::Serialize)]
pub(super) struct ServerInvites {
    /// People who joined with the server's own code since it was last reset.
    invite_uses: i32,
    invites: Vec<ServerInvite>,
}

#[derive(Debug, serde::Deserialize)]
pub(super) struct CreateInviteRequest {
    /// Absent: the link does not expire.
    expires_in_minutes: Option<i32>,
    /// Absent: any number of people can use it.
    max_uses: Option<i32>,
}

/// GET /api/servers/:server_id/invites — the links that can still be shown to someone.
pub(super) async fn list_invites(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(server_id): Path<Uuid>,
) -> Result<Json<ServerInvites>, AppError> {
    permissions::ensure_server_permission(
        &state.db,
        server_id,
        claims.sub,
        Permissions::MANAGE_SERVER,
    )
    .await?;
    let invite_uses = sqlx::query_scalar::<_, i32>("SELECT invite_uses FROM servers WHERE id = $1")
        .bind(server_id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("Server not found".into()))?;
    let invites = sqlx::query_as::<_, ServerInvite>(
        r#"SELECT code, created_at, expires_at, max_uses, uses
           FROM server_invites
           WHERE server_id = $1 AND (expires_at IS NULL OR expires_at > NOW())
           ORDER BY created_at DESC, code"#,
    )
    .bind(server_id)
    .fetch_all(&state.db)
    .await?;
    Ok(Json(ServerInvites {
        invite_uses,
        invites,
    }))
}

/// POST /api/servers/:server_id/invites — create a link.
pub(super) async fn create_invite(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(server_id): Path<Uuid>,
    Json(body): Json<CreateInviteRequest>,
) -> Result<Json<ServerInvite>, AppError> {
    enforce_rate_limit(
        &state.redis,
        format!("servers:invite_create:user:{}", claims.sub),
        INVITE_CREATE_LIMIT,
        INVITE_CREATE_WINDOW,
        "Too many invite links created. Please try again later.",
    )
    .await?;
    permissions::ensure_server_permission(
        &state.db,
        server_id,
        claims.sub,
        Permissions::MANAGE_SERVER,
    )
    .await?;
    if body
        .expires_in_minutes
        .is_some_and(|minutes| !(1..=MAX_INVITE_MINUTES).contains(&minutes))
    {
        return Err(AppError::Validation(
            "An invite link can last from 1 minute to 30 days".into(),
        ));
    }
    if body
        .max_uses
        .is_some_and(|uses| !(1..=MAX_INVITE_USES).contains(&uses))
    {
        return Err(AppError::Validation(format!(
            "An invite link can admit 1 to {MAX_INVITE_USES} people"
        )));
    }

    let mut tx = state.db.begin().await?;
    // Held while counting, so parallel requests cannot pass the cap together.
    let own_code =
        sqlx::query_scalar::<_, String>("SELECT invite_code FROM servers WHERE id = $1 FOR UPDATE")
            .bind(server_id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::NotFound("Server not found".into()))?;
    if own_code == DEFAULT_SERVER_INVITE_CODE {
        return Err(AppError::Forbidden(
            "The Voxpery community server keeps its invite link".into(),
        ));
    }
    let open: i64 = sqlx::query_scalar(
        r#"SELECT COUNT(*) FROM server_invites
           WHERE server_id = $1 AND (expires_at IS NULL OR expires_at > NOW())"#,
    )
    .bind(server_id)
    .fetch_one(&mut *tx)
    .await?;
    if open >= MAX_INVITES_PER_SERVER {
        return Err(AppError::Validation(format!(
            "A server can have at most {MAX_INVITES_PER_SERVER} invite links. Remove one first."
        )));
    }
    let mut created = None;
    for _ in 0..INVITE_ROTATE_ATTEMPTS {
        created = sqlx::query_as::<_, ServerInvite>(
            r#"INSERT INTO server_invites (code, server_id, created_by, expires_at, max_uses)
               SELECT $1, $2, $3, NOW() + make_interval(mins => $4), $5
               WHERE NOT EXISTS (SELECT 1 FROM servers WHERE invite_code = $1)
               ON CONFLICT (code) DO NOTHING
               RETURNING code, created_at, expires_at, max_uses, uses"#,
        )
        .bind(generate_invite_code())
        .bind(server_id)
        .bind(claims.sub)
        .bind(body.expires_in_minutes)
        .bind(body.max_uses)
        .fetch_optional(&mut *tx)
        .await?;
        if created.is_some() {
            break;
        }
    }
    let invite =
        created.ok_or_else(|| AppError::Internal("Could not pick a free invite code".into()))?;
    // The code is not written to the audit log: it would let its readers join.
    audit::log_in_transaction(
        &mut tx,
        claims.sub,
        Some(server_id),
        "invite_create",
        "server",
        Some(server_id),
        Some(serde_json::json!({
            "expires_in_minutes": body.expires_in_minutes,
            "max_uses": body.max_uses,
        })),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(invite))
}

/// DELETE /api/servers/:server_id/invites/:code — the link stops working at once.
pub(super) async fn delete_invite(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path((server_id, code)): Path<(Uuid, String)>,
) -> Result<Json<serde_json::Value>, AppError> {
    permissions::ensure_server_permission(
        &state.db,
        server_id,
        claims.sub,
        Permissions::MANAGE_SERVER,
    )
    .await?;
    let mut tx = state.db.begin().await?;
    let removed = sqlx::query("DELETE FROM server_invites WHERE code = $1 AND server_id = $2")
        .bind(&code)
        .bind(server_id)
        .execute(&mut *tx)
        .await?;
    if removed.rows_affected() == 0 {
        return Err(AppError::NotFound("Invite link not found".into()));
    }
    audit::log_in_transaction(
        &mut tx,
        claims.sub,
        Some(server_id),
        "invite_delete",
        "server",
        Some(server_id),
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(
        serde_json::json!({ "message": "Invite link removed" }),
    ))
}
