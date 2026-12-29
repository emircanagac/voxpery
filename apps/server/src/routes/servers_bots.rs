//! Bot management. Owner-only, like role management: a bot can hold any role, so whoever can read
//! its token has that role's permissions.
use super::*;
use crate::{
    routes::auth::ensure_deleted_placeholder_user,
    services::{
        auth::hash_password_async,
        bots::{generate_bot_token, hash_bot_token, MAX_BOTS_PER_SERVER},
        registration::{validate_username, RESERVED_SYSTEM_EMAIL_DOMAIN},
    },
    timestamp::Timestamp,
};

#[derive(Debug, serde::Serialize, sqlx::FromRow)]
pub(super) struct ServerBot {
    pub(super) user_id: Uuid,
    pub(super) username: String,
    pub(super) created_at: Timestamp,
    pub(super) token_created_at: Timestamp,
    /// False once the bot was kicked or banned; its token no longer works then.
    pub(super) is_member: bool,
}

#[derive(Debug, serde::Deserialize)]
pub(super) struct CreateBotRequest {
    pub(super) username: String,
}

/// The only response that carries the token.
#[derive(Debug, serde::Serialize)]
pub(super) struct BotWithToken {
    #[serde(flatten)]
    pub(super) bot: ServerBot,
    pub(super) token: String,
}

async fn load_bot(
    conn: &mut sqlx::PgConnection,
    server_id: Uuid,
    bot_id: Uuid,
) -> Result<ServerBot, AppError> {
    sqlx::query_as::<_, ServerBot>(
        r#"SELECT b.user_id, u.username, b.created_at, b.token_created_at,
                  EXISTS (
                      SELECT 1 FROM server_members sm
                      WHERE sm.server_id = b.server_id AND sm.user_id = b.user_id
                  ) AS is_member
           FROM server_bots b
           INNER JOIN users u ON u.id = b.user_id
           WHERE b.server_id = $1 AND b.user_id = $2"#,
    )
    .bind(server_id)
    .bind(bot_id)
    .fetch_optional(&mut *conn)
    .await?
    .ok_or(AppError::NotFound("Bot not found".into()))
}

/// Locks the server row, so ownership and the bot limit hold until the transaction ends.
async fn lock_owned_server(
    conn: &mut sqlx::PgConnection,
    server_id: Uuid,
    user_id: Uuid,
) -> Result<(), AppError> {
    let owner_id = sqlx::query_scalar::<_, Uuid>(
        "SELECT owner_id FROM servers WHERE id = $1 FOR NO KEY UPDATE",
    )
    .bind(server_id)
    .fetch_optional(&mut *conn)
    .await?
    .ok_or(AppError::NotFound("Server not found".into()))?;
    if owner_id != user_id {
        return Err(AppError::Forbidden(
            "Only the server owner can manage bots".into(),
        ));
    }
    Ok(())
}

/// GET /api/servers/:server_id/bots — list the server's bots (owner only).
pub(super) async fn list_bots(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(server_id): Path<Uuid>,
) -> Result<Json<Vec<ServerBot>>, AppError> {
    permissions::ensure_server_owner(&state.db, server_id, claims.sub).await?;
    let bots = sqlx::query_as::<_, ServerBot>(
        r#"SELECT b.user_id, u.username, b.created_at, b.token_created_at,
                  sm.user_id IS NOT NULL AS is_member
           FROM server_bots b
           INNER JOIN users u ON u.id = b.user_id
           LEFT JOIN server_members sm ON sm.server_id = b.server_id AND sm.user_id = b.user_id
           WHERE b.server_id = $1
           ORDER BY b.created_at ASC, b.user_id ASC"#,
    )
    .bind(server_id)
    .fetch_all(&state.db)
    .await?;
    Ok(Json(bots))
}

/// POST /api/servers/:server_id/bots — create a bot and add it to the server (owner only).
pub(super) async fn create_bot(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(server_id): Path<Uuid>,
    Json(body): Json<CreateBotRequest>,
) -> Result<Json<BotWithToken>, AppError> {
    permissions::ensure_server_owner(&state.db, server_id, claims.sub).await?;
    enforce_rate_limit(
        &state.redis,
        format!("bots:create:{}", claims.sub),
        10,
        Duration::from_secs(60 * 60),
        "Too many bots created recently. Please try again later.",
    )
    .await?;
    let username = body.username.trim();
    validate_username(username).map_err(|message| AppError::Validation(message.into()))?;

    // Nobody knows this password, so signing in with the bot's name fails like a wrong password.
    let password_hash = hash_password_async(&generate_bot_token()).await?;
    let bot_id = Uuid::new_v4();
    let token = generate_bot_token();

    let mut tx = state.db.begin().await?;
    lock_owned_server(&mut tx, server_id, claims.sub).await?;
    let bot_count =
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM server_bots WHERE server_id = $1")
            .bind(server_id)
            .fetch_one(&mut *tx)
            .await?;
    if bot_count >= MAX_BOTS_PER_SERVER {
        return Err(AppError::Validation(format!(
            "A server can have at most {MAX_BOTS_PER_SERVER} bots"
        )));
    }
    sqlx::query(
        r#"INSERT INTO users
           (id, username, email, password_hash, status, dm_privacy, email_verified, created_at, is_bot)
           VALUES ($1, $2, $3, $4, 'online', 'friends', TRUE, NOW(), TRUE)"#,
    )
    .bind(bot_id)
    .bind(username)
    .bind(format!(
        "bot-{}@{RESERVED_SYSTEM_EMAIL_DOMAIN}",
        Uuid::new_v4()
    ))
    .bind(password_hash)
    .execute(&mut *tx)
    .await
    .map_err(|error| match error.as_database_error() {
        Some(db_error) if db_error.is_unique_violation() => {
            AppError::Conflict("That username is already taken".into())
        }
        _ => error.into(),
    })?;
    sqlx::query(
        "INSERT INTO server_bots (user_id, server_id, token_hash, created_by) VALUES ($1, $2, $3, $4)",
    )
    .bind(bot_id)
    .bind(server_id)
    .bind(hash_bot_token(&token))
    .bind(claims.sub)
    .execute(&mut *tx)
    .await?;
    server_membership::add_member(&mut tx, server_id, bot_id).await?;
    audit::log_in_transaction(
        &mut tx,
        claims.sub,
        Some(server_id),
        "bot_create",
        "bot",
        Some(bot_id),
        Some(serde_json::json!({ "name": username })),
    )
    .await?;
    let bot = load_bot(&mut tx, server_id, bot_id).await?;
    tx.commit().await?;

    crate::ws::publish_event(
        &state,
        WsEvent::MemberJoined {
            server_id,
            user_id: bot_id,
            username: bot.username.clone(),
        },
    )
    .await;
    Ok(Json(BotWithToken { bot, token }))
}

/// POST /api/servers/:server_id/bots/:bot_id/token — replace the token (owner only). The old one
/// stops working at once; an open WebSocket closes at its next session check.
pub(super) async fn reset_bot_token(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path((server_id, bot_id)): Path<(Uuid, Uuid)>,
) -> Result<Json<BotWithToken>, AppError> {
    let token = generate_bot_token();
    let mut tx = state.db.begin().await?;
    lock_owned_server(&mut tx, server_id, claims.sub).await?;
    sqlx::query(
        r#"UPDATE server_bots SET token_hash = $1, token_created_at = NOW()
           WHERE server_id = $2 AND user_id = $3"#,
    )
    .bind(hash_bot_token(&token))
    .bind(server_id)
    .bind(bot_id)
    .execute(&mut *tx)
    .await?;
    let bot = load_bot(&mut tx, server_id, bot_id).await?;
    audit::log_in_transaction(
        &mut tx,
        claims.sub,
        Some(server_id),
        "bot_token_reset",
        "bot",
        Some(bot_id),
        Some(serde_json::json!({ "name": bot.username })),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(BotWithToken { bot, token }))
}

/// DELETE /api/servers/:server_id/bots/:bot_id — delete the bot and its messages (owner only).
pub(super) async fn delete_bot(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path((server_id, bot_id)): Path<(Uuid, Uuid)>,
) -> Result<Json<serde_json::Value>, AppError> {
    let mut tx = state.db.begin().await?;
    lock_owned_server(&mut tx, server_id, claims.sub).await?;
    let bot = load_bot(&mut tx, server_id, bot_id).await?;
    audit::log_in_transaction(
        &mut tx,
        claims.sub,
        Some(server_id),
        "bot_delete",
        "bot",
        Some(bot_id),
        Some(serde_json::json!({ "name": bot.username })),
    )
    .await?;
    delete_bot_accounts(&mut tx, &[bot_id]).await?;
    tx.commit().await?;

    crate::ws::publish_event(
        &state,
        WsEvent::MemberLeft {
            server_id,
            user_id: bot_id,
            reason: None,
        },
    )
    .await;
    Ok(Json(serde_json::json!({ "message": "Bot deleted" })))
}

/// Deletes bot accounts with what they wrote, like account deletion does. What they did in the
/// audit log and in pins stays, under the deleted-account placeholder.
pub(super) async fn delete_bot_accounts(
    tx: &mut sqlx::Transaction<'_, Postgres>,
    bot_ids: &[Uuid],
) -> Result<(), AppError> {
    if bot_ids.is_empty() {
        return Ok(());
    }
    let placeholder_id = ensure_deleted_placeholder_user(tx).await?;
    for statement in [
        "UPDATE audit_log SET actor_id = $1 WHERE actor_id = ANY($2)",
        "UPDATE channel_pins SET pinned_by_id = $1 WHERE pinned_by_id = ANY($2)",
    ] {
        sqlx::query(statement)
            .bind(placeholder_id)
            .bind(bot_ids)
            .execute(&mut **tx)
            .await?;
    }
    for statement in [
        "DELETE FROM messages WHERE user_id = ANY($1)",
        "DELETE FROM users WHERE id = ANY($1) AND is_bot",
    ] {
        sqlx::query(statement)
            .bind(bot_ids)
            .execute(&mut **tx)
            .await?;
    }
    Ok(())
}
