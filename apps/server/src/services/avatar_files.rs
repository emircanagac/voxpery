//! Uploaded avatars and profile banners live in the attachment file storage, on disk or in a bucket. `users.avatar_url`
//! then holds `file:<version>`: the version is what clients see in the image URL, and the
//! `avatar_file_*` columns say where the file is. `users.banner_version` and `banner_file_*` hold
//! the same for the banner.

use sqlx::PgPool;
use uuid::Uuid;

use crate::errors::AppError;
use crate::services::attachment_release::{delete_queued_files, queue_file_deletions};
use crate::services::attachments::AttachmentService;
use crate::services::avatar_images::{decode_stored_image_data_url, sniff_image_type};
use crate::services::gif_images::read_gif;

pub const STORED_AVATAR_PREFIX: &str = "file:";

/// Ends the version of an avatar that moves. Clients then show its first frame (`still=1`) until
/// the picture should play.
const ANIMATED_VERSION_SUFFIX: &str = "-gif";

/// Data URLs moved per pass of the background job.
const MOVE_BATCH_SIZE: i64 = 50;

pub struct StoredImage {
    /// Changes with the image; part of the URL clients load it from.
    pub version: String,
    pub backend: &'static str,
    pub key: String,
}

impl StoredImage {
    /// The value for `users.avatar_url`.
    pub fn avatar_url(&self) -> String {
        format!("{STORED_AVATAR_PREFIX}{}", self.version)
    }
}

async fn store_data_url(
    attachments: &AttachmentService,
    name: &str,
    data_url: &str,
    version: Option<&str>,
) -> Result<StoredImage, AppError> {
    let (content_type, bytes) = decode_stored_image_data_url(data_url)
        .ok_or_else(|| AppError::Validation("This image is not valid".into()))?;
    let animated = read_gif(&bytes).is_some_and(|gif| gif.frames > 1);
    let stored = attachments
        .store_generated_file(name, content_type, bytes)
        .await?;
    let version = match version {
        Some(version) => version.to_string(),
        None if animated => format!("{}{ANIMATED_VERSION_SUFFIX}", &stored.sha256[..16]),
        None => stored.sha256[..16].to_string(),
    };
    Ok(StoredImage {
        version,
        backend: stored.storage_backend,
        key: stored.storage_key,
    })
}

/// Stores an uploaded `data:` image that passed validation; `name` says what it is.
pub async fn store_profile_image(
    attachments: &AttachmentService,
    name: &str,
    data_url: &str,
) -> Result<StoredImage, AppError> {
    store_data_url(attachments, name, data_url, None).await
}

/// The stored image and the type its content has.
pub async fn read_profile_image(
    attachments: &AttachmentService,
    backend: &str,
    key: &str,
) -> Result<(&'static str, Vec<u8>), AppError> {
    let bytes = attachments.read_attachment_bytes(backend, key).await?;
    let content_type =
        sniff_image_type(&bytes).ok_or_else(|| AppError::NotFound("Image not found".into()))?;
    Ok((content_type, bytes))
}

/// Moves avatars still stored as data URLs into file storage (bounded per call). They keep their
/// version, so URLs clients have cached stay valid. A row changed meanwhile keeps its new value.
pub async fn move_data_url_avatars(
    db: &PgPool,
    attachments: &AttachmentService,
) -> Result<usize, AppError> {
    let rows: Vec<(Uuid, String, String)> = sqlx::query_as(
        r#"SELECT id, avatar_url, avatar_version
           FROM users
           WHERE avatar_url LIKE 'data:%'
           ORDER BY id
           LIMIT $1"#,
    )
    .bind(MOVE_BATCH_SIZE)
    .fetch_all(db)
    .await?;

    let mut moved = 0;
    for (user_id, data_url, version) in rows {
        // An image that cannot be decoded was never servable; it stays as it is.
        let Ok(stored) = store_data_url(attachments, "avatar", &data_url, Some(&version)).await
        else {
            continue;
        };
        let updated = sqlx::query(
            r#"UPDATE users
               SET avatar_url = $1, avatar_file_backend = $2, avatar_file_key = $3
               WHERE id = $4 AND avatar_url = $5"#,
        )
        .bind(stored.avatar_url())
        .bind(stored.backend)
        .bind(&stored.key)
        .bind(user_id)
        .bind(&data_url)
        .execute(db)
        .await?;
        if updated.rows_affected() == 1 {
            moved += 1;
            continue;
        }
        let keys = [stored.key];
        let mut tx = db.begin().await?;
        queue_file_deletions(&mut tx, &keys).await?;
        tx.commit().await?;
        delete_queued_files(db, attachments, &keys).await;
    }
    Ok(moved)
}
