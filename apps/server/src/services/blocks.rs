//! Who blocked whom. A block stops direct messages and friend requests in both directions; in
//! shared servers and groups it only changes what the blocker sees and is notified of.

use sqlx::PgExecutor;
use uuid::Uuid;

use crate::errors::AppError;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Block {
    /// The person asking blocked the other one.
    Mine,
    /// The other one blocked the person asking, who is never told so.
    Theirs,
}

pub async fn between(
    db: impl PgExecutor<'_>,
    user_id: Uuid,
    other_id: Uuid,
) -> Result<Option<Block>, sqlx::Error> {
    // Someone who blocked back hears of their own block only.
    let mine = sqlx::query_scalar::<_, bool>(
        r#"SELECT blocker_id = $1
           FROM user_blocks
           WHERE (blocker_id = $1 AND blocked_id = $2) OR (blocker_id = $2 AND blocked_id = $1)
           ORDER BY blocker_id = $1 DESC
           LIMIT 1"#,
    )
    .bind(user_id)
    .bind(other_id)
    .fetch_optional(db)
    .await?;
    Ok(mine.map(|mine| if mine { Block::Mine } else { Block::Theirs }))
}

pub async fn ensure_can_write(
    db: impl PgExecutor<'_>,
    sender_id: Uuid,
    peer_id: Uuid,
) -> Result<(), AppError> {
    match between(db, sender_id, peer_id).await? {
        None => Ok(()),
        Some(Block::Mine) => Err(AppError::Forbidden(
            "You blocked this person. Unblock them to write to them.".into(),
        )),
        Some(Block::Theirs) => Err(AppError::Forbidden(
            "This could not be sent to this person.".into(),
        )),
    }
}

pub async fn ensure_can_befriend(
    db: impl PgExecutor<'_>,
    requester_id: Uuid,
    receiver_id: Uuid,
) -> Result<(), AppError> {
    match between(db, requester_id, receiver_id).await? {
        None => Ok(()),
        Some(Block::Mine) => Err(AppError::Forbidden(
            "You blocked this person. Unblock them to add them as a friend.".into(),
        )),
        Some(Block::Theirs) => Err(AppError::Forbidden(
            "A friend request could not be sent to this person.".into(),
        )),
    }
}

/// Serializes blocking and friend requests between two people, so that a request sent at the
/// moment of a block does not outlive it. Held until the transaction ends.
pub async fn lock_pair(
    tx: &mut sqlx::PgConnection,
    user_id: Uuid,
    other_id: Uuid,
) -> Result<(), sqlx::Error> {
    let (low, high) = (user_id.min(other_id), user_id.max(other_id));
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
        .bind(format!("people:{low}:{high}"))
        .execute(tx)
        .await?;
    Ok(())
}
