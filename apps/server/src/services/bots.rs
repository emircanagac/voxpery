//! Bot accounts: token format, storage and authentication.
//!
//! A bot belongs to one server. Its token is a random secret, not a JWT, so every route that does
//! not explicitly accept bots (see `middleware::auth::require_member_or_bot`) rejects it.
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rand::RngExt;
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use uuid::Uuid;

use crate::middleware::auth::Claims;

/// Marks bot tokens, so they are recognizable in requests and by secret scanners.
pub const BOT_TOKEN_PREFIX: &str = "vxb_";
pub const MAX_BOTS_PER_SERVER: i64 = 10;
const BOT_TOKEN_BYTES: usize = 32;

pub fn is_bot_token(token: &str) -> bool {
    token.starts_with(BOT_TOKEN_PREFIX)
}

pub fn generate_bot_token() -> String {
    let bytes: [u8; BOT_TOKEN_BYTES] = rand::rng().random();
    format!("{BOT_TOKEN_PREFIX}{}", URL_SAFE_NO_PAD.encode(bytes))
}

/// The token carries 256 random bits, so a plain digest is enough: there is nothing to guess.
pub fn hash_bot_token(token: &str) -> String {
    Sha256::digest(token.as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

#[derive(Debug, sqlx::FromRow)]
pub struct BotAccount {
    pub id: Uuid,
    pub username: String,
    pub status: String,
    pub server_id: Uuid,
}

impl BotAccount {
    pub fn claims(&self) -> Claims {
        Claims {
            sub: self.id,
            username: self.username.clone(),
            // Bot tokens last until they are reset; each use checks the database.
            exp: usize::MAX,
            iat: 0,
            ver: 0,
            jti: None,
            is_bot: true,
        }
    }
}

/// The bot behind a token; `None` when the token is unknown or was reset, or when the bot was
/// deleted, kicked, banned or disabled by an operator.
pub async fn authenticate_bot(db: &PgPool, token: &str) -> Result<Option<BotAccount>, sqlx::Error> {
    sqlx::query_as::<_, BotAccount>(
        r#"SELECT u.id, u.username, u.status, b.server_id
           FROM server_bots b
           INNER JOIN users u ON u.id = b.user_id
           INNER JOIN server_members sm ON sm.server_id = b.server_id AND sm.user_id = b.user_id
           WHERE b.token_hash = $1 AND u.disabled_at IS NULL"#,
    )
    .bind(hash_bot_token(token))
    .fetch_optional(db)
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokens_are_prefixed_unique_and_header_safe() {
        let token = generate_bot_token();
        assert!(is_bot_token(&token));
        assert_eq!(token.len(), BOT_TOKEN_PREFIX.len() + 43);
        assert!(token
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-'));
        assert_ne!(token, generate_bot_token());
    }

    #[test]
    fn hashes_are_stable_hex_digests() {
        assert_eq!(
            hash_bot_token("abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }
}
