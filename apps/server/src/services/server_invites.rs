//! Which server an invite code leads to, and counting the people who join with it. A code is
//! either a server's own lasting one or a link that may expire or run out.
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

use crate::{errors::AppError, timestamp::Timestamp};

/// Expired links keep saying that they expired for this long.
const EXPIRED_KEPT_DAYS: i32 = 30;

fn unknown_invite() -> AppError {
    AppError::NotFound("Invalid invite code".into())
}

#[derive(sqlx::FromRow)]
struct LimitedInvite {
    server_id: Uuid,
    expires_at: Option<Timestamp>,
    used_up: bool,
}

/// The server a code admits to. The error says whether the link is unknown, expired or used up.
pub async fn resolve(db: &PgPool, code: &str) -> Result<Uuid, AppError> {
    let mut connection = db.acquire().await?;
    let server_id = sqlx::query_scalar::<_, Uuid>("SELECT id FROM servers WHERE invite_code = $1")
        .bind(code)
        .fetch_optional(&mut *connection)
        .await?;
    match server_id {
        Some(server_id) => Ok(server_id),
        None => resolve_limited(&mut connection, code).await,
    }
}

async fn resolve_limited(connection: &mut PgConnection, code: &str) -> Result<Uuid, AppError> {
    let invite = sqlx::query_as::<_, LimitedInvite>(
        r#"SELECT server_id, expires_at, COALESCE(uses >= max_uses, FALSE) AS used_up
           FROM server_invites WHERE code = $1"#,
    )
    .bind(code)
    .fetch_optional(&mut *connection)
    .await?
    .ok_or_else(unknown_invite)?;
    if invite.expires_at.is_some_and(|at| at <= Timestamp::now()) {
        return Err(AppError::NotFound(
            "This invite link has expired. Ask for a new one.".into(),
        ));
    }
    if invite.used_up {
        return Err(AppError::NotFound(
            "This invite link has been used by as many people as it allows. Ask for a new one."
                .into(),
        ));
    }
    Ok(invite.server_id)
}

/// Counts one person who joins `server_id` with `code`, in the transaction that adds them. Fails
/// when the link expired, ran out or was removed since [`resolve`]; the join must not happen then.
pub async fn use_once(
    connection: &mut PgConnection,
    server_id: Uuid,
    code: &str,
) -> Result<(), AppError> {
    // The row lock makes simultaneous joins count one after another, so none passes the limit.
    let used = sqlx::query(
        r#"UPDATE server_invites SET uses = uses + 1
           WHERE code = $1 AND server_id = $2
             AND (max_uses IS NULL OR uses < max_uses)
             AND (expires_at IS NULL OR expires_at > NOW())"#,
    )
    .bind(code)
    .bind(server_id)
    .execute(&mut *connection)
    .await?;
    if used.rows_affected() > 0 {
        return Ok(());
    }
    let own_code = sqlx::query(
        "UPDATE servers SET invite_uses = invite_uses + 1 WHERE id = $1 AND invite_code = $2",
    )
    .bind(server_id)
    .bind(code)
    .execute(&mut *connection)
    .await?;
    if own_code.rows_affected() > 0 {
        return Ok(());
    }
    // Says why; a code that was reset or removed meanwhile is simply unknown.
    resolve_limited(connection, code).await?;
    Err(unknown_invite())
}

/// Deletes links that expired long enough ago.
pub async fn purge_expired(db: &PgPool) -> Result<u64, sqlx::Error> {
    let purged = sqlx::query(
        "DELETE FROM server_invites WHERE expires_at < NOW() - make_interval(days => $1)",
    )
    .bind(EXPIRED_KEPT_DAYS)
    .execute(db)
    .await?;
    Ok(purged.rows_affected())
}
