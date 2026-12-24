//! Replies: a message can point to an earlier message of the same channel or conversation. What a
//! reply shows of that message is read each time, so it follows edits, renames and deletions.

use std::collections::HashMap;

use sqlx::PgPool;
use uuid::Uuid;

use crate::errors::AppError;
use crate::models::message::{MessageReply, MessageReplyAuthor, MessageWithAuthor};

/// Longest text a reply shows of the message it answers.
pub const REPLY_PREVIEW_MAX_CHARS: usize = 120;

/// Earlier clients wrote the quote into the text of a reply, sometimes several deep.
const MAX_QUOTE_DEPTH: usize = 8;

/// Where the messages are stored.
#[derive(Debug, Clone, Copy)]
pub enum ReplySource {
    Channel,
    DirectMessage,
}

#[derive(sqlx::FromRow)]
struct ReplyRow {
    message_id: Uuid,
    target_id: Option<Uuid>,
    author_id: Option<Uuid>,
    author_username: Option<String>,
    content: Option<String>,
    has_attachments: bool,
}

/// Fills in `reply_to` for the messages that are replies.
pub async fn attach_replies(
    db: &PgPool,
    messages: &mut [MessageWithAuthor],
    source: ReplySource,
) -> Result<(), AppError> {
    if messages.is_empty() {
        return Ok(());
    }
    // The preview needs only the start of the text.
    let query = match source {
        ReplySource::Channel => {
            r#"SELECT m.id AS message_id,
                      target.id AS target_id,
                      author.id AS author_id,
                      author.username AS author_username,
                      LEFT(target.content, 1000) AS content,
                      COALESCE(jsonb_typeof(target.attachments) = 'array'
                               AND target.attachments <> '[]'::jsonb, FALSE) AS has_attachments
               FROM messages m
               LEFT JOIN messages target
                      ON target.id = m.reply_to_message_id AND target.channel_id = m.channel_id
               LEFT JOIN users author ON author.id = target.user_id
               WHERE m.id = ANY($1) AND m.is_reply"#
        }
        ReplySource::DirectMessage => {
            r#"SELECT m.id AS message_id,
                      target.id AS target_id,
                      author.id AS author_id,
                      author.username AS author_username,
                      LEFT(target.content, 1000) AS content,
                      COALESCE(jsonb_typeof(target.attachments) = 'array'
                               AND target.attachments <> '[]'::jsonb, FALSE) AS has_attachments
               FROM dm_messages m
               LEFT JOIN dm_messages target
                      ON target.id = m.reply_to_message_id AND target.channel_id = m.channel_id
               LEFT JOIN users author ON author.id = target.user_id
               WHERE m.id = ANY($1) AND m.is_reply"#
        }
    };
    let message_ids: Vec<Uuid> = messages.iter().map(|message| message.id).collect();
    let mut replies: HashMap<Uuid, MessageReply> = sqlx::query_as::<_, ReplyRow>(query)
        .bind(&message_ids)
        .fetch_all(db)
        .await?
        .into_iter()
        .map(|row| (row.message_id, row.into()))
        .collect();
    for message in messages.iter_mut() {
        message.reply_to = replies.remove(&message.id);
    }
    Ok(())
}

impl From<ReplyRow> for MessageReply {
    fn from(row: ReplyRow) -> Self {
        Self {
            id: row.target_id,
            author: row
                .author_id
                .zip(row.author_username)
                .map(|(user_id, username)| MessageReplyAuthor { user_id, username }),
            preview: reply_preview(row.content.as_deref().unwrap_or_default()),
            has_attachments: row.has_attachments,
            deleted: row.target_id.is_none(),
        }
    }
}

/// The start of a message as a reply shows it: its own text without a quote that an earlier
/// client wrote into it. Formatting marks stay; the client removes them.
pub fn reply_preview(content: &str) -> String {
    let mut text = content.trim_start();
    for _ in 0..MAX_QUOTE_DEPTH {
        let Some((quote, body)) = split_quote(text) else {
            break;
        };
        text = if body.is_empty() { quote } else { body };
    }
    let text = without_media_links(text);
    let text = text.trim();
    if text.chars().count() <= REPLY_PREVIEW_MAX_CHARS {
        return text.to_string();
    }
    let start: String = text.chars().take(REPLY_PREVIEW_MAX_CHARS - 1).collect();
    format!("{}…", start.trim_end())
}

/// Names GIFs and stickers (`![gif](https://…)`) instead of showing their links.
fn without_media_links(text: &str) -> String {
    let mut result = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(start) = rest.find("![") {
        let (before, link) = rest.split_at(start);
        result.push_str(before);
        let named = [("![gif](", "GIF"), ("![sticker](", "Sticker")]
            .into_iter()
            .find_map(|(marker, name)| {
                let address = link
                    .get(..marker.len())
                    .filter(|found| found.eq_ignore_ascii_case(marker))
                    .map(|_| &link[marker.len()..])?;
                let end = address.find(|c: char| c == ')' || c.is_whitespace())?;
                let is_link = address.starts_with("https://") || address.starts_with("http://");
                (is_link && address[end..].starts_with(')')).then(|| (name, &address[end + 1..]))
            });
        match named {
            Some((name, after)) => {
                result.push_str(name);
                rest = after;
            }
            None => {
                result.push_str("![");
                rest = &link[2..];
            }
        }
    }
    result.push_str(rest);
    result
}

/// Splits `> @name: quote`, an empty line and the answer into the quote and the answer.
fn split_quote(text: &str) -> Option<(&str, &str)> {
    if !text.starts_with("> @") {
        return None;
    }
    let (head, body) = text.split_once("\n\n")?;
    let (_, quote) = head.split_once(':')?;
    Some((quote.trim(), body.trim()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_leaves_out_quotes_written_by_earlier_clients() {
        assert_eq!(reply_preview("  hello there "), "hello there");
        assert_eq!(reply_preview("> @alice: hello\n\nmy answer"), "my answer");
        assert_eq!(reply_preview("> @alice: hello\n\n"), "hello");
        assert_eq!(
            reply_preview("> @alice: a\n\n> @bob: b\n\nlast answer"),
            "last answer"
        );
        assert_eq!(reply_preview("> just a line"), "> just a line");
    }

    #[test]
    fn preview_names_a_gif_instead_of_showing_its_link() {
        let link = format!("![gif](https://media.example.com/{}.gif)", "a".repeat(200));
        assert_eq!(reply_preview(&link), "GIF");
        assert_eq!(reply_preview(&format!("look {link} here")), "look GIF here");
        assert_eq!(
            reply_preview("![Sticker](https://media.example.com/a.webp)"),
            "Sticker"
        );
        assert_eq!(
            reply_preview("![gif](not a link) ![ğ ![gif](https://a.example"),
            "![gif](not a link) ![ğ ![gif](https://a.example"
        );
    }

    #[test]
    fn preview_stops_at_the_limit_without_splitting_a_character() {
        let exact = "ğ".repeat(REPLY_PREVIEW_MAX_CHARS);
        assert_eq!(reply_preview(&exact), exact);
        let shortened = reply_preview(&"😀".repeat(REPLY_PREVIEW_MAX_CHARS + 1));
        assert_eq!(shortened.chars().count(), REPLY_PREVIEW_MAX_CHARS);
        assert!(shortened.ends_with("😀…"));
    }
}
