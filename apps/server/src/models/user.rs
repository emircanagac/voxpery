use crate::timestamp::Timestamp;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use std::fmt;
use uuid::Uuid;

use crate::services::avatar_files::STORED_AVATAR_PREFIX;

#[derive(Clone, FromRow)]
pub struct User {
    pub id: Uuid,
    pub username: String,
    pub email: String,
    pub email_verified: bool,
    pub password_hash: String,
    pub token_version: i64,
    pub avatar_url: Option<String>,
    /// Where an uploaded avatar is stored; see `services::avatar_files`.
    #[sqlx(default)]
    pub avatar_file_backend: Option<String>,
    #[sqlx(default)]
    pub avatar_file_key: Option<String>,
    /// Set when the profile has a banner; see `services::avatar_files`.
    #[sqlx(default)]
    pub banner_version: Option<String>,
    pub about_me: String,
    pub status: String,
    pub dm_privacy: String,
    pub created_at: Timestamp,
    pub google_id: Option<String>,
    pub username_changed_at: Option<Timestamp>,
    /// Set when an operator disabled the account; such an account cannot sign in.
    #[sqlx(default)]
    pub disabled_at: Option<Timestamp>,
}

impl fmt::Debug for User {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let redacted_email = redact_email_for_debug(&self.email);
        f.debug_struct("User")
            .field("id", &self.id)
            .field("username", &self.username)
            .field("email", &redacted_email)
            .field("email_verified", &self.email_verified)
            .field("password_hash", &"<redacted>")
            .field("token_version", &self.token_version)
            .field("avatar_url", &self.avatar_url)
            .field("about_me", &self.about_me)
            .field("status", &self.status)
            .field("dm_privacy", &self.dm_privacy)
            .field("created_at", &self.created_at)
            .field("google_id", &self.google_id.as_ref().map(|_| "<linked>"))
            .field("username_changed_at", &self.username_changed_at)
            .field("disabled_at", &self.disabled_at)
            .finish()
    }
}

fn redact_email_for_debug(email: &str) -> String {
    let Some((local, domain)) = email.split_once('@') else {
        return "<redacted>".to_string();
    };
    let local_prefix = local.chars().next().unwrap_or('*');
    format!("{local_prefix}***@{domain}")
}

/// Current authenticated user info. This self-only DTO intentionally includes email.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserPublic {
    pub id: Uuid,
    pub created_at: Timestamp,
    pub username: String,
    pub email: String,
    pub email_verified: bool,
    pub avatar_url: Option<String>,
    pub banner_url: Option<String>,
    pub about_me: String,
    pub status: String,
    pub dm_privacy: String,
    /// True when this account is connected to Google OAuth.
    pub google_connected: bool,
    /// True when this account has a local password hash (can login with email/password).
    pub has_password: bool,
    /// When the user last changed their username (for the seven-day change limit).
    pub username_changed_at: Option<Timestamp>,
}

/// Minimal profile surface safe to broadcast over WebSocket to other users.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserBroadcastProfile {
    pub id: Uuid,
    pub username: String,
    pub avatar_url: Option<String>,
    #[serde(default)]
    pub banner_url: Option<String>,
    pub status: String,
}

/// What clients get for a stored avatar value: uploaded files are served by URL.
fn client_avatar_url(user_id: Uuid, avatar_url: Option<String>) -> Option<String> {
    let value = avatar_url?;
    Some(match value.strip_prefix(STORED_AVATAR_PREFIX) {
        Some(version) => format!("/api/images/users/{user_id}/avatar?v={version}"),
        None => value,
    })
}

impl From<User> for UserPublic {
    fn from(u: User) -> Self {
        Self {
            id: u.id,
            created_at: u.created_at,
            username: u.username,
            email: u.email,
            email_verified: u.email_verified,
            avatar_url: client_avatar_url(u.id, u.avatar_url),
            banner_url: u
                .banner_version
                .map(|version| format!("/api/images/users/{}/banner?v={version}", u.id)),
            about_me: u.about_me,
            status: u.status,
            dm_privacy: u.dm_privacy,
            google_connected: u.google_id.is_some(),
            has_password: u.password_hash != "oauth",
            username_changed_at: u.username_changed_at,
        }
    }
}

impl From<&UserPublic> for UserBroadcastProfile {
    fn from(u: &UserPublic) -> Self {
        Self {
            id: u.id,
            username: u.username.clone(),
            avatar_url: client_avatar_url(u.id, u.avatar_url.clone()),
            banner_url: u.banner_url.clone(),
            status: u.status.clone(),
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct RegisterRequest {
    pub username: String,
    pub email: String,
    pub password: String,
    pub captcha_token: Option<String>,
    /// Invite code of the server that admits this sign-up when the server is invite-only.
    #[serde(default)]
    pub invite_code: Option<String>,
    pub terms_accepted: bool,
    pub terms_version: String,
    pub privacy_notice_acknowledged: bool,
    pub privacy_notice_version: String,
    pub kvkk_notice_acknowledged: Option<bool>,
    pub kvkk_notice_version: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct LoginRequest {
    pub identifier: String,
    pub password: String,
}

#[derive(Debug, Deserialize)]
pub struct ForgotPasswordRequest {
    pub email: String,
}

#[derive(Debug, Deserialize)]
pub struct ResetPasswordRequest {
    pub token: String,
    pub new_password: String,
}

#[derive(Debug, Serialize)]
pub struct AuthResponse {
    pub token: String,
    pub user: UserPublic,
}
