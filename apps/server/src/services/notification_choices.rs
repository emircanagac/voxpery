//! What an account muted and which notification level it chose per server.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use uuid::Uuid;

use crate::errors::AppError;

/// What a server notifies one member about; without a choice the device's setting applies.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum NotificationLevel {
    All,
    Mentions,
    None,
}

impl NotificationLevel {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::All => "all",
            Self::Mentions => "mentions",
            Self::None => "none",
        }
    }

    fn parse(value: &str) -> Option<Self> {
        match value {
            "all" => Some(Self::All),
            "mentions" => Some(Self::Mentions),
            "none" => Some(Self::None),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct NotificationChoices {
    pub muted_server_ids: Vec<Uuid>,
    pub muted_channel_ids: Vec<Uuid>,
    /// Direct messages and groups.
    #[serde(default)]
    pub muted_dm_channel_ids: Vec<Uuid>,
    /// Seconds until a mute ends, by server, channel or conversation id; the others last until
    /// turned back on. Not a time of day, so a wrong clock on a device does not matter.
    #[serde(default)]
    pub mute_seconds_left: HashMap<Uuid, i32>,
    #[serde(default)]
    pub server_levels: HashMap<Uuid, NotificationLevel>,
    /// Voice channels whose arrivals the account wants to hear of.
    #[serde(default)]
    pub voice_join_channel_ids: Vec<Uuid>,
}

/// Mutes that already ended are left out.
pub async fn load(db: &PgPool, user_id: Uuid) -> Result<NotificationChoices, AppError> {
    let mutes = sqlx::query_as::<_, (Option<Uuid>, Option<Uuid>, Option<Uuid>, Option<i32>)>(
        r#"SELECT server_id, channel_id, dm_channel_id,
                  CEIL(EXTRACT(EPOCH FROM muted_until - NOW()))::int4
           FROM notification_mutes
           WHERE user_id = $1 AND (muted_until IS NULL OR muted_until > NOW())
           ORDER BY created_at"#,
    )
    .bind(user_id)
    .fetch_all(db)
    .await?;
    let levels = sqlx::query_as::<_, (Uuid, String)>(
        "SELECT server_id, level FROM server_notification_levels WHERE user_id = $1",
    )
    .bind(user_id)
    .fetch_all(db)
    .await?;

    let voice_join_channel_ids = sqlx::query_scalar(
        "SELECT channel_id FROM voice_join_watches WHERE user_id = $1 ORDER BY created_at",
    )
    .bind(user_id)
    .fetch_all(db)
    .await?;

    let mut choices = NotificationChoices {
        voice_join_channel_ids,
        server_levels: levels
            .into_iter()
            .filter_map(|(server_id, level)| Some((server_id, NotificationLevel::parse(&level)?)))
            .collect(),
        ..Default::default()
    };
    for (server_id, channel_id, dm_channel_id, seconds_left) in mutes {
        let Some(id) = server_id.or(channel_id).or(dm_channel_id) else {
            continue;
        };
        if server_id.is_some() {
            choices.muted_server_ids.push(id);
        } else if channel_id.is_some() {
            choices.muted_channel_ids.push(id);
        } else {
            choices.muted_dm_channel_ids.push(id);
        }
        if let Some(seconds_left) = seconds_left {
            choices.mute_seconds_left.insert(id, seconds_left);
        }
    }
    Ok(choices)
}
