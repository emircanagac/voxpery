//! Handing a server over to another member: the owner offers it, the member accepts.
use super::*;
use crate::{models::User, services::auth::verify_password_async};
use sqlx::PgConnection;

const OFFER_LIMIT: usize = 5;
const OFFER_WINDOW: Duration = Duration::from_secs(60 * 60);
const OFFER_DAYS: i32 = 7;
/// An account without a password confirms with a Google sign-in at most this old.
const GOOGLE_SIGN_IN_MAX_AGE_SECS: usize = 10 * 60;

#[derive(Debug, serde::Serialize, sqlx::FromRow)]
pub(super) struct OwnershipTransfer {
    to_user_id: Uuid,
    to_username: String,
    created_at: Timestamp,
    expires_at: Timestamp,
}

#[derive(Debug, serde::Serialize, sqlx::FromRow)]
pub(super) struct OwnershipOffer {
    server_id: Uuid,
    server_name: String,
    server_icon_url: Option<String>,
    from_user_id: Uuid,
    from_username: String,
    created_at: Timestamp,
    expires_at: Timestamp,
}

#[derive(Debug, serde::Deserialize)]
pub(super) struct OfferOwnershipRequest {
    user_id: Uuid,
    password: Option<String>,
}

/// The owner, held for the transaction so no second transfer, leave or kick passes meanwhile.
async fn lock_owner_for_change(conn: &mut PgConnection, server_id: Uuid) -> Result<Uuid, AppError> {
    sqlx::query_scalar("SELECT owner_id FROM servers WHERE id = $1 FOR UPDATE")
        .bind(server_id)
        .fetch_optional(&mut *conn)
        .await?
        .ok_or_else(|| AppError::NotFound("Server not found".into()))
}

/// Both sides reload the offer; nobody else hears about it.
async fn publish_offer_change(state: &Arc<AppState>, server_id: Uuid, user_ids: [Uuid; 2]) {
    for user_id in user_ids {
        crate::ws::publish_user_event(
            state,
            user_id,
            WsEvent::OwnershipTransferUpdated { server_id },
        )
        .await;
    }
}

/// GET /api/servers/ownership-offers — servers other people offer to the caller.
pub(super) async fn list_ownership_offers(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
) -> Result<Json<Vec<OwnershipOffer>>, AppError> {
    let offers = sqlx::query_as::<_, OwnershipOffer>(
        r#"SELECT o.server_id, s.name AS server_name, s.icon_url AS server_icon_url,
                  o.from_user_id, u.username AS from_username, o.created_at, o.expires_at
           FROM server_ownership_transfers o
           INNER JOIN servers s ON s.id = o.server_id AND s.owner_id = o.from_user_id
           INNER JOIN users u ON u.id = o.from_user_id
           WHERE o.to_user_id = $1 AND o.expires_at > NOW()
           ORDER BY o.created_at DESC"#,
    )
    .bind(claims.sub)
    .fetch_all(&state.db)
    .await?;
    Ok(Json(offers))
}

/// GET /api/servers/:server_id/ownership-transfer — the owner's open offer, or null.
pub(super) async fn get_ownership_transfer(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(server_id): Path<Uuid>,
) -> Result<Json<Option<OwnershipTransfer>>, AppError> {
    let owner_id = sqlx::query_scalar::<_, Uuid>("SELECT owner_id FROM servers WHERE id = $1")
        .bind(server_id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("Server not found".into()))?;
    if owner_id != claims.sub {
        return Err(AppError::Forbidden(
            "Only the owner can transfer the server".into(),
        ));
    }
    let transfer = sqlx::query_as::<_, OwnershipTransfer>(
        r#"SELECT o.to_user_id, u.username AS to_username, o.created_at, o.expires_at
           FROM server_ownership_transfers o
           INNER JOIN users u ON u.id = o.to_user_id
           WHERE o.server_id = $1 AND o.from_user_id = $2 AND o.expires_at > NOW()"#,
    )
    .bind(server_id)
    .bind(claims.sub)
    .fetch_optional(&state.db)
    .await?;
    Ok(Json(transfer))
}

/// POST /api/servers/:server_id/ownership-transfer — offer the server to a member. The owner
/// confirms with their password, or with a fresh Google sign-in when the account has none.
pub(super) async fn offer_ownership(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(server_id): Path<Uuid>,
    Json(body): Json<OfferOwnershipRequest>,
) -> Result<Json<OwnershipTransfer>, AppError> {
    enforce_rate_limit(
        &state.redis,
        format!("servers:ownership_offer:user:{}", claims.sub),
        OFFER_LIMIT,
        OFFER_WINDOW,
        "Too many ownership transfer attempts. Please try again later.",
    )
    .await?;
    let owner_id = sqlx::query_scalar::<_, Uuid>("SELECT owner_id FROM servers WHERE id = $1")
        .bind(server_id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("Server not found".into()))?;
    if owner_id != claims.sub {
        return Err(AppError::Forbidden(
            "Only the owner can transfer the server".into(),
        ));
    }
    if body.user_id == claims.sub {
        return Err(AppError::Validation("You already own this server".into()));
    }

    let user = sqlx::query_as::<_, User>("SELECT * FROM users WHERE id = $1")
        .bind(claims.sub)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("User not found".into()))?;
    if user.password_hash == "oauth" {
        let now = Timestamp::now().timestamp().max(0) as usize;
        if now.saturating_sub(claims.iat) > GOOGLE_SIGN_IN_MAX_AGE_SECS {
            return Err(AppError::ReauthenticationRequired(
                "Sign in with Google again before transferring the server".into(),
            ));
        }
    } else {
        let password = body
            .password
            .as_deref()
            .ok_or_else(|| AppError::Validation("Password is required".into()))?;
        if !verify_password_async(password, &user.password_hash).await? {
            return Err(AppError::Forbidden("Current password is incorrect".into()));
        }
    }

    let mut tx = state.db.begin().await?;
    server_membership::lock_membership(&mut tx, server_id, body.user_id).await?;
    if lock_owner_for_change(&mut tx, server_id).await? != claims.sub {
        return Err(AppError::Forbidden(
            "Only the owner can transfer the server".into(),
        ));
    }
    let target_username = sqlx::query_scalar::<_, String>(
        r#"SELECT u.username FROM server_members sm
           INNER JOIN users u ON u.id = sm.user_id
           WHERE sm.server_id = $1 AND sm.user_id = $2 AND NOT u.is_system AND NOT u.is_bot"#,
    )
    .bind(server_id)
    .bind(body.user_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::NotFound("Member not found".into()))?;
    sqlx::query(
        r#"DELETE FROM server_ownership_transfers
           WHERE server_id = $1 AND (expires_at <= NOW() OR from_user_id <> $2)"#,
    )
    .bind(server_id)
    .bind(claims.sub)
    .execute(&mut *tx)
    .await?;
    let transfer = sqlx::query_as::<_, OwnershipTransfer>(
        r#"INSERT INTO server_ownership_transfers (server_id, from_user_id, to_user_id, expires_at)
           VALUES ($1, $2, $3, NOW() + make_interval(days => $4))
           ON CONFLICT (server_id) DO NOTHING
           RETURNING to_user_id, $5::text AS to_username, created_at, expires_at"#,
    )
    .bind(server_id)
    .bind(claims.sub)
    .bind(body.user_id)
    .bind(OFFER_DAYS)
    .bind(&target_username)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| {
        AppError::Conflict(
            "This server is already offered to someone. Withdraw that offer first.".into(),
        )
    })?;
    audit::log_in_transaction(
        &mut tx,
        claims.sub,
        Some(server_id),
        "ownership_offer",
        "user",
        Some(body.user_id),
        None,
    )
    .await?;
    tx.commit().await?;

    publish_offer_change(&state, server_id, [claims.sub, body.user_id]).await;
    Ok(Json(transfer))
}

/// DELETE /api/servers/:server_id/ownership-transfer — the owner withdraws the offer, or the
/// member it was made to declines it.
pub(super) async fn cancel_ownership_transfer(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(server_id): Path<Uuid>,
) -> Result<Json<serde_json::Value>, AppError> {
    let mut tx = state.db.begin().await?;
    let (from_user_id, to_user_id) = sqlx::query_as::<_, (Uuid, Uuid)>(
        r#"DELETE FROM server_ownership_transfers
           WHERE server_id = $1 AND (from_user_id = $2 OR to_user_id = $2)
           RETURNING from_user_id, to_user_id"#,
    )
    .bind(server_id)
    .bind(claims.sub)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::NotFound("This offer is no longer open".into()))?;
    let action = if claims.sub == from_user_id {
        "ownership_offer_withdraw"
    } else {
        "ownership_offer_decline"
    };
    audit::log_in_transaction(
        &mut tx,
        claims.sub,
        Some(server_id),
        action,
        "user",
        Some(to_user_id),
        None,
    )
    .await?;
    tx.commit().await?;

    publish_offer_change(&state, server_id, [from_user_id, to_user_id]).await;
    Ok(Json(serde_json::json!({ "message": "Offer closed" })))
}

/// POST /api/servers/:server_id/ownership-transfer/accept — the member takes the server over.
/// The former owner stays as a regular member.
pub(super) async fn accept_ownership_transfer(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(server_id): Path<Uuid>,
) -> Result<Json<serde_json::Value>, AppError> {
    let mut tx = state.db.begin().await?;
    // Held first, as account deletion does: a server never passes to an account that is going.
    sqlx::query("SELECT 1 FROM users WHERE id = $1 FOR KEY SHARE")
        .bind(claims.sub)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::NotFound("User not found".into()))?;
    acquire_transaction_lock(&mut tx, &format!("server-create-owner:{}", claims.sub)).await?;
    server_membership::lock_membership(&mut tx, server_id, claims.sub).await?;
    let owner_id = lock_owner_for_change(&mut tx, server_id).await?;
    let accepted = sqlx::query(
        r#"DELETE FROM server_ownership_transfers
           WHERE server_id = $1 AND to_user_id = $2 AND from_user_id = $3 AND expires_at > NOW()"#,
    )
    .bind(server_id)
    .bind(claims.sub)
    .bind(owner_id)
    .execute(&mut *tx)
    .await?;
    if accepted.rows_affected() == 0 {
        return Err(AppError::NotFound("This offer is no longer open".into()));
    }
    let owned_servers: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM servers WHERE owner_id = $1")
        .bind(claims.sub)
        .fetch_one(&mut *tx)
        .await?;
    if owned_servers >= MAX_OWNED_SERVERS_PER_USER {
        return Err(AppError::Validation(format!(
            "You can own at most {MAX_OWNED_SERVERS_PER_USER} servers. Delete one you no longer need to accept this one."
        )));
    }
    sqlx::query("UPDATE servers SET owner_id = $2 WHERE id = $1")
        .bind(server_id)
        .bind(claims.sub)
        .execute(&mut *tx)
        .await?;
    // An owner cannot be timed out, nor lift their own timeout.
    let timeout_cleared =
        sqlx::query("DELETE FROM server_member_timeouts WHERE server_id = $1 AND user_id = $2")
            .bind(server_id)
            .bind(claims.sub)
            .execute(&mut *tx)
            .await?
            .rows_affected()
            > 0;
    audit::log_in_transaction(
        &mut tx,
        claims.sub,
        Some(server_id),
        "ownership_transfer",
        "user",
        Some(owner_id),
        None,
    )
    .await?;
    tx.commit().await?;

    if timeout_cleared {
        crate::ws::publish_event(
            &state,
            WsEvent::MemberTimeoutUpdated {
                server_id,
                user_id: claims.sub,
                timed_out_until: None,
            },
        )
        .await;
    }
    crate::ws::publish_event(&state, WsEvent::ServerRolesUpdated { server_id }).await;
    publish_offer_change(&state, server_id, [owner_id, claims.sub]).await;
    // The former owner may be in a voice channel that only owners could enter.
    if let Err(error) = voice_revoke::revoke_invalid_voice_sessions_for_server(
        &state,
        server_id,
        "server ownership transferred",
    )
    .await
    {
        tracing::warn!("Voice recheck after transferring server {server_id} failed: {error}");
    }

    Ok(Json(serde_json::json!({ "message": "Server transferred" })))
}
