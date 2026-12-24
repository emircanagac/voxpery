use crate::timestamp::Timestamp;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MessageReactionSummary {
    pub emoji: String,
    pub count: i64,
    pub reacted: bool,
    #[serde(default)]
    pub users: Vec<MessageReactionUser>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MessageReactionUser {
    pub username: String,
}

/// Message with author info for API responses.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MessageWithAuthor {
    pub id: Uuid,
    pub channel_id: Uuid,
    pub content: String,
    pub attachments: Option<serde_json::Value>,
    pub edited_at: Option<Timestamp>,
    pub created_at: Timestamp,
    pub author: MessageAuthor,
    #[serde(default)]
    pub reactions: Vec<MessageReactionSummary>,
    /// The message this one answers; absent when it is not a reply.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reply_to: Option<MessageReply>,
}

/// What a reply shows of the message it answers. A deleted message leaves only `deleted`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MessageReply {
    pub id: Option<Uuid>,
    pub author: Option<MessageReplyAuthor>,
    pub preview: String,
    pub has_attachments: bool,
    pub deleted: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MessageReplyAuthor {
    pub user_id: Uuid,
    pub username: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct MessageAuthor {
    pub user_id: Uuid,
    pub username: String,
    pub avatar_url: Option<String>,
    pub role_color: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct SendMessageRequest {
    pub content: Option<String>,
    pub attachments: Option<serde_json::Value>,
    pub client_request_id: Option<String>,
    pub reply_to_message_id: Option<Uuid>,
}

#[derive(Debug, Deserialize)]
pub struct MessageQuery {
    pub before: Option<Uuid>,
    pub around: Option<Uuid>,
    pub limit: Option<i64>,
}

#[derive(Debug, Deserialize)]
pub struct EditMessageRequest {
    pub content: String,
}
