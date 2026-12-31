//! Where an account is signed in. Every sign-in has a row named by its token's id, so the account
//! can see its sign-ins and end one of them. A row holds a coarse name of the browser and system
//! and when it was used, never the full browser text, an address or a place.

use axum::http::{header, HeaderMap};
use sha2::{Digest, Sha256};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

use crate::{errors::AppError, middleware::auth::Claims, models::User, timestamp::Timestamp};

/// The last use is written at most this often: every request and connection check reads it.
const TOUCH_INTERVAL_SECS: i64 = 5 * 60;
/// A sign-in used this recently counts as active. An open connection keeps it younger than
/// `TOUCH_INTERVAL_SECS` plus one connection check.
const ACTIVE_WITHIN_SECS: i64 = TOUCH_INTERVAL_SECS + 2 * 60;

/// Coarse names of the browser and system, shown in the list of sign-ins.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Device {
    pub client: &'static str,
    pub platform: &'static str,
}

impl Device {
    pub const UNKNOWN: Self = Self {
        client: "unknown",
        platform: "unknown",
    };

    pub fn from_headers(headers: &HeaderMap) -> Self {
        let text = |name| {
            headers
                .get(name)
                .and_then(|value| value.to_str().ok())
                .unwrap_or_default()
        };
        let agent = text(header::USER_AGENT);
        let has = |names: &[&str]| names.iter().any(|name| agent.contains(name));
        // Browsers built on another one carry its name too, so the most specific comes first.
        let client = if crate::is_desktop_app_origin(text(header::ORIGIN)) {
            "app"
        } else if has(&["Edg/", "EdgA/", "EdgiOS/"]) {
            "edge"
        } else if has(&["OPR/", "OPiOS/", "OPT/"]) {
            "opera"
        } else if has(&["SamsungBrowser/"]) {
            "samsung"
        } else if has(&["Firefox/", "FxiOS/"]) {
            "firefox"
        } else if has(&["Chrome/", "CriOS/"]) {
            "chrome"
        } else if has(&["Safari/"]) {
            "safari"
        } else {
            Self::UNKNOWN.client
        };
        let platform = if has(&["iPhone"]) {
            "iphone"
        } else if has(&["iPad"]) {
            "ipad"
        } else if has(&["Android"]) {
            "android"
        } else if has(&["Windows"]) {
            "windows"
        } else if has(&["Macintosh"]) {
            "macos"
        } else if has(&["CrOS"]) {
            "chromeos"
        } else if has(&["Linux", "X11"]) {
            "linux"
        } else {
            Self::UNKNOWN.platform
        };
        Self { client, platform }
    }
}

/// What names a sign-in in the database.
#[derive(Debug, Clone, Copy)]
pub struct SessionKey {
    pub user_id: Uuid,
    pub token_version: i64,
    pub id: Uuid,
    /// Unix seconds. Decides whether a sign-in without a row was ended with the others.
    pub issued_at: i64,
}

impl SessionKey {
    pub fn from_claims(claims: &Claims) -> Self {
        Self {
            user_id: claims.sub,
            token_version: claims.ver,
            id: session_id(claims),
            issued_at: claims.iat as i64,
        }
    }
}

/// The token's own id, or one derived from the token when it has none that is a UUID.
pub fn session_id(claims: &Claims) -> Uuid {
    if let Some(id) = claims
        .jti
        .as_deref()
        .and_then(|jti| Uuid::try_parse(jti).ok())
    {
        return id;
    }
    let digest = Sha256::digest(format!(
        "session:{}:{}:{}:{}",
        claims.sub,
        claims.ver,
        claims.iat,
        claims.jti.as_deref().unwrap_or_default()
    ));
    let mut bytes = [0u8; 16];
    bytes.copy_from_slice(&digest[..16]);
    Uuid::from_bytes(bytes)
}

/// The rows that say whether sign-in `$3` (issued at `$4`) of account `$1` still counts, for a
/// `FROM users u` query. Use [`SessionKey::bind`] order: user, version, id, issue time.
macro_rules! active_session_sql {
    ($columns:literal) => {
        concat!(
            "SELECT ",
            $columns,
            ", s.last_used_at AS session_last_used_at
             FROM users u
             LEFT JOIN user_sessions s ON s.id = $3 AND s.user_id = u.id
             WHERE u.id = $1 AND u.token_version = $2 AND u.disabled_at IS NULL
               AND s.revoked_at IS NULL
               AND (s.id IS NOT NULL
                    OR u.unlisted_sessions_ended_at IS NULL
                    OR u.unlisted_sessions_ended_at < to_timestamp($4::float8))"
        )
    };
}
pub(crate) use active_session_sql;

/// A sign-in that still counts, with its last recorded use (`None` when it has no row yet).
#[derive(Debug, Clone, Copy)]
pub struct ActiveSession {
    pub last_used_at: Option<Timestamp>,
}

/// `None` when the account is gone or disabled, its sessions were ended (a changed password), or
/// this sign-in was ended.
pub async fn active_session(
    db: &PgPool,
    key: &SessionKey,
) -> Result<Option<ActiveSession>, sqlx::Error> {
    let row: Option<(bool, Option<Timestamp>)> =
        sqlx::query_as(active_session_sql!("TRUE AS active"))
            .bind(key.user_id)
            .bind(key.token_version)
            .bind(key.id)
            .bind(key.issued_at as f64)
            .fetch_optional(db)
            .await?;
    Ok(row.map(|(_, last_used_at)| ActiveSession { last_used_at }))
}

/// Records that a sign-in is in use. Sign-ins from before the list get their row here,
/// named after the headers of this request. Never fails a request: the list may lag instead.
pub async fn note_use(
    db: &PgPool,
    claims: &Claims,
    last_used_at: Option<Timestamp>,
    headers: Option<&HeaderMap>,
) {
    let now = Timestamp::now().timestamp();
    let result = match last_used_at {
        Some(at) if now - at.timestamp() < TOUCH_INTERVAL_SECS => return,
        Some(_) => {
            sqlx::query("UPDATE user_sessions SET last_used_at = NOW() WHERE id = $1")
                .bind(session_id(claims))
                .execute(db)
                .await
        }
        None => {
            let device = headers.map_or(Device::UNKNOWN, Device::from_headers);
            insert_unlisted(db, claims, device).await
        }
    };
    if let Err(error) = result {
        tracing::warn!("Recording the use of a sign-in failed: {error}");
    }
}

/// The row of a sign-in from before the list. Holds the account's row, so that it cannot slip past
/// "sign out all others" running at the same moment.
async fn insert_unlisted(
    db: &PgPool,
    claims: &Claims,
    device: Device,
) -> Result<sqlx::postgres::PgQueryResult, sqlx::Error> {
    sqlx::query(
        r#"WITH account AS (
               SELECT id FROM users
               WHERE id = $2 AND token_version = $3
                 AND (unlisted_sessions_ended_at IS NULL
                      OR unlisted_sessions_ended_at < to_timestamp($6::float8))
               FOR SHARE
           )
           INSERT INTO user_sessions
               (id, user_id, token_version, client, platform, created_at, expires_at)
           SELECT $1, id, $3, $4, $5, to_timestamp($6::float8), to_timestamp($7::float8)
           FROM account
           ON CONFLICT (id) DO NOTHING"#,
    )
    .bind(session_id(claims))
    .bind(claims.sub)
    .bind(claims.ver)
    .bind(device.client)
    .bind(device.platform)
    .bind(claims.iat as f64)
    .bind(claims.exp as f64)
    .execute(db)
    .await
}

async fn insert<'e>(
    executor: impl sqlx::PgExecutor<'e>,
    claims: &Claims,
    device: Device,
) -> Result<sqlx::postgres::PgQueryResult, sqlx::Error> {
    sqlx::query(
        r#"INSERT INTO user_sessions
               (id, user_id, token_version, client, platform, created_at, expires_at)
           VALUES ($1, $2, $3, $4, $5, to_timestamp($6::float8), to_timestamp($7::float8))
           ON CONFLICT (id) DO NOTHING"#,
    )
    .bind(session_id(claims))
    .bind(claims.sub)
    .bind(claims.ver)
    .bind(device.client)
    .bind(device.platform)
    .bind(claims.iat as f64)
    .bind(claims.exp as f64)
    .execute(executor)
    .await
}

/// Signs the account in on `device`: a new token and its row. Returns the token and its session.
pub async fn start(
    conn: &mut PgConnection,
    user: &User,
    device: Device,
    secret: &str,
    expiration_secs: i64,
) -> Result<(String, Uuid), AppError> {
    let (token, claims) = crate::services::auth::issue_token(
        user.id,
        &user.username,
        user.token_version,
        secret,
        expiration_secs,
    )?;
    insert(&mut *conn, &claims, device).await?;
    Ok((token, session_id(&claims)))
}

#[derive(Debug, serde::Serialize)]
pub struct SessionView {
    pub id: Uuid,
    pub client: String,
    pub platform: String,
    pub created_at: Timestamp,
    pub last_used_at: Timestamp,
    /// The sign-in that asks.
    pub current: bool,
    /// In use now or a few minutes ago.
    pub active: bool,
}

/// The account's sign-ins, the asking one first, then by last use.
pub async fn list(db: &PgPool, claims: &Claims) -> Result<Vec<SessionView>, sqlx::Error> {
    let current = session_id(claims);
    let now = Timestamp::now().timestamp();
    let rows: Vec<(Uuid, String, String, Timestamp, Timestamp)> = sqlx::query_as(
        r#"SELECT id, client, platform, created_at, last_used_at
           FROM user_sessions
           WHERE user_id = $1 AND token_version = $2
             AND revoked_at IS NULL AND expires_at > NOW()
           ORDER BY id = $3 DESC, last_used_at DESC, id"#,
    )
    .bind(claims.sub)
    .bind(claims.ver)
    .bind(current)
    .fetch_all(db)
    .await?;
    Ok(rows
        .into_iter()
        .map(
            |(id, client, platform, created_at, last_used_at)| SessionView {
                current: id == current,
                active: id == current || now - last_used_at.timestamp() < ACTIVE_WITHIN_SECS,
                id,
                client,
                platform,
                created_at,
                last_used_at,
            },
        )
        .collect())
}

/// Ends one sign-in of the account and the notifications of its browser. False when the account
/// has no such open sign-in.
pub async fn end_one(db: &PgPool, user_id: Uuid, id: Uuid) -> Result<bool, sqlx::Error> {
    let mut tx = db.begin().await?;
    let ended = sqlx::query(
        "UPDATE user_sessions SET revoked_at = NOW()
         WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL AND expires_at > NOW()",
    )
    .bind(id)
    .bind(user_id)
    .execute(&mut *tx)
    .await?
    .rows_affected()
        > 0;
    if ended {
        sqlx::query("DELETE FROM push_subscriptions WHERE session_id = $1")
            .bind(id)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    Ok(ended)
}

/// Ends every sign-in of the account but the asking one, with the notifications of their
/// browsers. Sign-ins that have no row are ended too. Returns how many listed ones ended.
pub async fn end_others(db: &PgPool, claims: &Claims) -> Result<u64, sqlx::Error> {
    let current = session_id(claims);
    let mut tx = db.begin().await?;
    // The asking sign-in is told from the unlisted ones by its row, so make sure it has one.
    insert(&mut *tx, claims, Device::UNKNOWN).await?;
    sqlx::query("UPDATE users SET unlisted_sessions_ended_at = NOW() WHERE id = $1")
        .bind(claims.sub)
        .execute(&mut *tx)
        .await?;
    let ended = sqlx::query(
        "UPDATE user_sessions SET revoked_at = NOW()
         WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL AND expires_at > NOW()",
    )
    .bind(claims.sub)
    .bind(current)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    sqlx::query(
        "DELETE FROM push_subscriptions WHERE user_id = $1 AND session_id IS DISTINCT FROM $2",
    )
    .bind(claims.sub)
    .bind(current)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(ended)
}

/// Forgets every sign-in of the account but `keep`. Call it in the transaction that raises the
/// token version, which is what ends them; signed-out browsers must not go on receiving message
/// notifications. A browser that signs in again registers its subscription again.
pub(crate) async fn forget_all(
    conn: &mut PgConnection,
    user_id: Uuid,
    keep: Option<Uuid>,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "DELETE FROM push_subscriptions
         WHERE user_id = $1 AND ($2::uuid IS NULL OR session_id IS DISTINCT FROM $2)",
    )
    .bind(user_id)
    .bind(keep)
    .execute(&mut *conn)
    .await?;
    sqlx::query("DELETE FROM user_sessions WHERE user_id = $1 AND id IS DISTINCT FROM $2")
        .bind(user_id)
        .bind(keep)
        .execute(&mut *conn)
        .await?;
    Ok(())
}

/// Removes sign-ins whose token no longer works: expired, or from before a password change. An
/// hour of grace outlasts the clock leeway of the token check.
pub async fn purge_ended(db: &PgPool) -> Result<u64, sqlx::Error> {
    Ok(sqlx::query(
        r#"DELETE FROM user_sessions s USING users u
           WHERE u.id = s.user_id
             AND (s.expires_at < NOW() - INTERVAL '1 hour' OR s.token_version <> u.token_version)"#,
    )
    .execute(db)
    .await?
    .rows_affected())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn device(origin: Option<&str>, agent: &str) -> (&'static str, &'static str) {
        let mut headers = HeaderMap::new();
        headers.insert(header::USER_AGENT, agent.parse().unwrap());
        if let Some(origin) = origin {
            headers.insert(header::ORIGIN, origin.parse().unwrap());
        }
        let device = Device::from_headers(&headers);
        (device.client, device.platform)
    }

    #[test]
    fn names_the_browser_and_system_coarsely() {
        let chrome = "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
        let web = Some("https://voxpery.com");
        for (agent, expected) in [
            (
                format!("Mozilla/5.0 (Windows NT 10.0; Win64; x64) {chrome}"),
                ("chrome", "windows"),
            ),
            (
                format!("Mozilla/5.0 (Windows NT 10.0; Win64; x64) {chrome} Edg/140.0"),
                ("edge", "windows"),
            ),
            (
                format!("Mozilla/5.0 (X11; Linux x86_64) {chrome} OPR/120.0"),
                ("opera", "linux"),
            ),
            (
                format!("Mozilla/5.0 (Linux; Android 10; K) {chrome}"),
                ("chrome", "android"),
            ),
            (
                format!("Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) {chrome}"),
                ("chrome", "chromeos"),
            ),
            (
                "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0".into(),
                ("firefox", "linux"),
            ),
            (
                "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1".into(),
                ("safari", "iphone"),
            ),
            (
                "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0 Mobile/15E148 Safari/604.1".into(),
                ("chrome", "iphone"),
            ),
            (
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15".into(),
                ("safari", "macos"),
            ),
            ("curl/8.5".into(), ("unknown", "unknown")),
            (String::new(), ("unknown", "unknown")),
        ] {
            assert_eq!(device(web, &agent), expected, "{agent}");
        }
        for origin in ["http://tauri.localhost", "tauri://localhost"] {
            assert_eq!(
                device(
                    Some(origin),
                    &format!("Mozilla/5.0 (Windows NT 10.0; Win64; x64) {chrome} Edg/140.0"),
                ),
                ("app", "windows")
            );
        }
    }

    #[test]
    fn a_token_without_an_id_still_names_one_session() {
        let claims = Claims {
            sub: Uuid::new_v4(),
            username: "someone".into(),
            exp: 2_000,
            iat: 1_000,
            ver: 0,
            jti: None,
        };
        assert_eq!(session_id(&claims), session_id(&claims.clone()));
        let later = Claims {
            iat: 1_001,
            ..claims.clone()
        };
        assert_ne!(session_id(&claims), session_id(&later));
        let id = Uuid::new_v4();
        let named = Claims {
            jti: Some(id.simple().to_string()),
            ..claims
        };
        assert_eq!(session_id(&named), id);
    }
}
