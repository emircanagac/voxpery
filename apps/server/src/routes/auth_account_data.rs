//! Personal data export and account deletion.
use super::*;

#[derive(Debug, serde::Deserialize)]
pub(super) struct DeleteAccountRequest {
    pub(super) confirm: String,
    pub(super) password: Option<String>,
}

#[derive(Debug, serde::Deserialize)]
pub(super) struct DataExportRequest {
    pub(super) password: Option<String>,
}

#[derive(Debug, serde::Serialize, sqlx::FromRow)]
pub(super) struct ExportAccountRow {
    pub(super) username: String,
    pub(super) email: String,
    pub(super) avatar_url: Option<String>,
    pub(super) avatar_file_backend: Option<String>,
    pub(super) avatar_file_key: Option<String>,
    pub(super) banner_file_backend: Option<String>,
    pub(super) banner_file_key: Option<String>,
    pub(super) about_me: String,
    pub(super) status_text: Option<String>,
    pub(super) status_expires_at: Option<crate::timestamp::Timestamp>,
    pub(super) status: String,
    pub(super) dm_privacy: String,
    pub(super) created_at: crate::timestamp::Timestamp,
    pub(super) google_connected: bool,
    pub(super) password_hash: String,
}

#[derive(Debug, sqlx::FromRow)]
pub(super) struct ExportAttachmentRow {
    pub(super) storage_backend: String,
    pub(super) storage_key: String,
    pub(super) original_name: String,
    pub(super) content_type: String,
    pub(super) size_bytes: i64,
}

#[derive(Debug, serde::Serialize, sqlx::FromRow)]
pub(super) struct ExportMembershipRow {
    pub(super) server_name: String,
    pub(super) joined_at: crate::timestamp::Timestamp,
    pub(super) role: String,
}

#[derive(Debug, serde::Serialize, sqlx::FromRow)]
pub(super) struct ExportFriendRow {
    pub(super) username: String,
    pub(super) created_at: crate::timestamp::Timestamp,
}

#[derive(Debug, serde::Serialize, sqlx::FromRow)]
pub(super) struct ExportFriendRequestRow {
    pub(super) direction: String,
    pub(super) other_username: String,
    pub(super) status: String,
    pub(super) created_at: crate::timestamp::Timestamp,
}

#[derive(Debug, serde::Serialize, sqlx::FromRow)]
pub(super) struct ExportServerMessageRow {
    pub(super) channel_name: String,
    pub(super) server_name: String,
    pub(super) content: String,
    pub(super) attachments: Option<serde_json::Value>,
    pub(super) created_at: crate::timestamp::Timestamp,
    pub(super) edited_at: Option<crate::timestamp::Timestamp>,
}

#[derive(Debug, serde::Serialize, sqlx::FromRow)]
pub(super) struct ExportDmMessageRow {
    pub(super) is_group: bool,
    pub(super) group_name: Option<String>,
    /// The other members' usernames, sorted; one entry in a one-to-one conversation.
    pub(super) peer_usernames: Option<Vec<String>>,
    pub(super) content: String,
    pub(super) attachments: Option<serde_json::Value>,
    pub(super) created_at: crate::timestamp::Timestamp,
    pub(super) edited_at: Option<crate::timestamp::Timestamp>,
}

/// A muted server, channel or conversation; `participants` is set for conversations only and
/// holds the other members' usernames.
#[derive(Debug, sqlx::FromRow)]
struct MutedTarget {
    server: Option<String>,
    channel: Option<String>,
    is_group: Option<bool>,
    group_name: Option<String>,
    participants: Option<Vec<String>>,
    muted_at: crate::timestamp::Timestamp,
    muted_until: Option<crate::timestamp::Timestamp>,
}

pub(super) fn summarize_export_attachments(
    attachments: &Option<serde_json::Value>,
) -> Vec<serde_json::Value> {
    let Some(serde_json::Value::Array(items)) = attachments else {
        return Vec::new();
    };

    items
        .iter()
        .filter_map(|item| item.as_object())
        .map(|obj| {
            let name = obj
                .get("name")
                .and_then(serde_json::Value::as_str)
                .filter(|value| !value.trim().is_empty())
                .unwrap_or("Attachment");
            serde_json::json!({
                "name": name,
                "content_type": obj.get("type").and_then(serde_json::Value::as_str),
                "size_bytes": obj.get("size").and_then(serde_json::Value::as_i64),
            })
        })
        .collect()
}

pub(super) async fn ensure_deleted_placeholder_user(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
) -> Result<Uuid, AppError> {
    // Identified by the system flag only: the address is reserved for registration, but an
    // account registered with it before the reservation must never be taken for this one.
    let existing = sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM users WHERE is_system ORDER BY created_at, id LIMIT 1",
    )
    .fetch_optional(&mut **tx)
    .await?;
    if let Some(id) = existing {
        return Ok(id);
    }

    let base = "deleted_system";
    let mut username = base.to_string();
    let mut n = 0u32;
    loop {
        let taken = sqlx::query_scalar::<_, i64>(
            "SELECT COUNT(*) FROM users WHERE lower(username) = lower($1)",
        )
        .bind(&username)
        .fetch_one(&mut **tx)
        .await?;
        if taken == 0 {
            break;
        }
        n += 1;
        username = format!("{base}{n}");
    }

    let id = Uuid::new_v4();
    let password_hash = hash_password_async(&Uuid::new_v4().to_string()).await?;
    sqlx::query(
        r#"INSERT INTO users
           (id, username, email, password_hash, avatar_url, status, dm_privacy, email_verified, created_at, google_id, username_changed_at, token_version, is_system)
           VALUES ($1, $2, $3, $4, NULL, 'invisible', 'friends', TRUE, NOW(), NULL, NULL, 0, TRUE)"#,
    )
    .bind(id)
    .bind(username)
    .bind(format!("deleted-{id}@{RESERVED_SYSTEM_EMAIL_DOMAIN}"))
    .bind(password_hash)
    .execute(&mut **tx)
    .await?;

    Ok(id)
}

pub(super) fn safe_export_filename(name: &str, fallback: &str) -> String {
    let sanitized: String = name
        .chars()
        .filter_map(|ch| match ch {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => Some('_'),
            ch if ch.is_control() => None,
            ch => Some(ch),
        })
        .take(96)
        .collect();
    let sanitized = sanitized.trim().trim_matches('.');
    if sanitized.is_empty() {
        fallback.to_string()
    } else {
        sanitized.to_string()
    }
}

/// The archive path and bytes of a profile image kept in file storage.
async fn export_stored_image(
    attachments: &crate::services::attachments::AttachmentService,
    name: &str,
    backend: &str,
    key: &str,
) -> Result<(String, Vec<u8>), AppError> {
    let (content_type, bytes) =
        crate::services::avatar_files::read_profile_image(attachments, backend, key).await?;
    let extension = content_type
        .trim_start_matches("image/")
        .replace("jpeg", "jpg");
    Ok((format!("files/{name}.{extension}"), bytes))
}

pub(super) fn export_avatar_file(avatar_url: Option<&str>) -> Option<(String, Vec<u8>)> {
    let raw = avatar_url?.trim();
    let (mime, encoded) = raw.strip_prefix("data:")?.split_once(";base64,")?;
    let extension = match mime.to_ascii_lowercase().as_str() {
        "image/png" => "png",
        "image/jpeg" | "image/jpg" => "jpg",
        "image/webp" => "webp",
        "image/gif" => "gif",
        _ => return None,
    };
    let bytes = BASE64.decode(encoded.as_bytes()).ok()?;
    if bytes.is_empty() || bytes.len() > crate::services::avatar_images::MAX_PROFILE_IMAGE_BYTES {
        return None;
    }
    Some((format!("files/avatar.{extension}"), bytes))
}

/// Archives are assembled in memory, up to 256 MB each, so only a few are built at once.
const MAX_CONCURRENT_DATA_EXPORTS: usize = 2;
static DATA_EXPORTS: tokio::sync::Semaphore =
    tokio::sync::Semaphore::const_new(MAX_CONCURRENT_DATA_EXPORTS);

pub(super) fn build_data_export_zip(
    payload: &serde_json::Value,
    files: Vec<(String, Vec<u8>)>,
) -> Result<Vec<u8>, AppError> {
    let json = serde_json::to_vec_pretty(payload)
        .map_err(|error| AppError::Internal(format!("Failed to serialize data export: {error}")))?;
    let total_uncompressed_bytes = files
        .iter()
        .try_fold(json.len(), |total, (_, bytes)| {
            total.checked_add(bytes.len())
        })
        .ok_or_else(|| {
            AppError::Conflict("The export archive is too large to create safely".into())
        })?;
    if total_uncompressed_bytes > DATA_EXPORT_MAX_ARCHIVE_BYTES as usize {
        return Err(AppError::Conflict(
            "Your data is larger than 256 MB, too large to download here. Ask for it with a privacy request instead".into(),
        ));
    }

    let cursor = Cursor::new(Vec::new());
    let mut archive = zip::ZipWriter::new(cursor);
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .unix_permissions(0o600);

    archive
        .start_file("voxpery-data-export.json", options)
        .and_then(|_| archive.write_all(&json).map_err(zip::result::ZipError::Io))
        .map_err(|error| AppError::Internal(format!("Failed to create data export: {error}")))?;

    for (path, bytes) in files {
        archive
            .start_file(path, options)
            .and_then(|_| archive.write_all(&bytes).map_err(zip::result::ZipError::Io))
            .map_err(|error| {
                AppError::Internal(format!("Failed to create data export: {error}"))
            })?;
    }

    archive
        .finish()
        .map(Cursor::into_inner)
        .map_err(|error| AppError::Internal(format!("Failed to finalize data export: {error}")))
}

/// POST /api/auth/data-export
/// Creates a bounded self-service archive after recent identity verification.
pub(super) async fn export_my_data(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Json(body): Json<DataExportRequest>,
) -> Result<Response, AppError> {
    enforce_rate_limit(
        &state.redis,
        format!("auth:data_export:{}", claims.sub),
        3,
        Duration::from_secs(15 * 60),
        "Too many data export requests. Please wait and try again.",
    )
    .await?;

    let account = sqlx::query_as::<_, ExportAccountRow>(
        r#"SELECT username, email, avatar_url, avatar_file_backend, avatar_file_key,
                  banner_file_backend, banner_file_key, about_me,
                  status_text, status_expires_at,
                  status, dm_privacy, created_at,
                  (google_id IS NOT NULL) AS google_connected,
                  password_hash
           FROM users
           WHERE id = $1"#,
    )
    .bind(claims.sub)
    .fetch_optional(&state.db)
    .await?
    .ok_or(AppError::NotFound("User not found".into()))?;

    if account.password_hash == "oauth" {
        let now = crate::timestamp::Timestamp::now().timestamp().max(0) as usize;
        if now.saturating_sub(claims.iat) > DATA_EXPORT_REAUTH_MAX_AGE_SECS {
            return Err(AppError::ReauthenticationRequired(
                "Sign in with Google again before creating a data export".into(),
            ));
        }
    } else {
        let password = body
            .password
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .ok_or_else(|| {
                AppError::ReauthenticationRequired(
                    "Enter your current password before creating a data export".into(),
                )
            })?;
        if !verify_password_async(password, &account.password_hash).await? {
            return Err(wrong_current_password());
        }
    }

    let _export_permit = DATA_EXPORTS.try_acquire().map_err(|_| {
        AppError::TooManyRequests(
            "Data exports are busy right now. Please try again in a few minutes.".into(),
        )
    })?;

    let memberships = sqlx::query_as::<_, ExportMembershipRow>(
        r#"SELECT s.name AS server_name,
                  sm.joined_at,
                  CASE WHEN s.owner_id = sm.user_id THEN 'owner' ELSE 'member' END AS role
           FROM server_members sm
           INNER JOIN servers s ON s.id = sm.server_id
           WHERE sm.user_id = $1
           ORDER BY sm.joined_at DESC"#,
    )
    .bind(claims.sub)
    .fetch_all(&state.db)
    .await?;

    let friends = sqlx::query_as::<_, ExportFriendRow>(
        r#"SELECT u.username,
                  f.created_at
           FROM friendships f
           INNER JOIN users u
                   ON u.id = CASE WHEN f.user_a = $1 THEN f.user_b ELSE f.user_a END
           WHERE f.user_a = $1 OR f.user_b = $1
           ORDER BY f.created_at DESC"#,
    )
    .bind(claims.sub)
    .fetch_all(&state.db)
    .await?;

    // Only the caller's own blocks: that someone blocked the caller is that person's data.
    let blocked_users = sqlx::query_as::<_, (String, crate::timestamp::Timestamp)>(
        r#"SELECT u.username, b.created_at
           FROM user_blocks b
           INNER JOIN users u ON u.id = b.blocked_id
           WHERE b.blocker_id = $1
           ORDER BY b.created_at DESC"#,
    )
    .bind(claims.sub)
    .fetch_all(&state.db)
    .await?;

    let personal_notes = sqlx::query_as::<
        _,
        (
            String,
            String,
            crate::timestamp::Timestamp,
            crate::timestamp::Timestamp,
        ),
    >(
        r#"SELECT u.username, n.note, n.created_at, n.updated_at
           FROM user_notes n
           INNER JOIN users u ON u.id = n.target_user_id
           WHERE n.author_id = $1
           ORDER BY n.updated_at DESC"#,
    )
    .bind(claims.sub)
    .fetch_all(&state.db)
    .await?;

    let friend_requests = sqlx::query_as::<_, ExportFriendRequestRow>(
        r#"SELECT CASE WHEN fr.requester_id = $1 THEN 'outgoing' ELSE 'incoming' END AS direction,
                  CASE WHEN fr.requester_id = $1 THEN ur.username ELSE uq.username END AS other_username,
                  fr.status,
                  fr.created_at
           FROM friend_requests fr
           INNER JOIN users uq ON uq.id = fr.requester_id
           INNER JOIN users ur ON ur.id = fr.receiver_id
           WHERE fr.requester_id = $1 OR fr.receiver_id = $1
           ORDER BY fr.created_at DESC"#,
    )
    .bind(claims.sub)
    .fetch_all(&state.db)
    .await?;

    let server_messages = sqlx::query_as::<_, ExportServerMessageRow>(
        r#"SELECT c.name AS channel_name,
                  s.name AS server_name,
                  m.content,
                  m.attachments,
                  m.created_at,
                  m.edited_at
           FROM messages m
           INNER JOIN channels c ON c.id = m.channel_id
           INNER JOIN servers s ON s.id = c.server_id
           WHERE m.user_id = $1
           ORDER BY m.created_at DESC
           LIMIT $2"#,
    )
    .bind(claims.sub)
    .bind(DATA_EXPORT_MESSAGE_LIMIT)
    .fetch_all(&state.db)
    .await?;

    let dm_messages = sqlx::query_as::<_, ExportDmMessageRow>(
        r#"SELECT c.is_group,
                  c.name AS group_name,
                  peers.usernames AS peer_usernames,
                  m.content,
                  m.attachments,
                  m.created_at,
                  m.edited_at
           FROM dm_messages m
           INNER JOIN dm_channels c ON c.id = m.channel_id
           LEFT JOIN LATERAL (
               SELECT ARRAY_AGG(u.username ORDER BY LOWER(u.username)) AS usernames
               FROM dm_channel_members dcm
               INNER JOIN users u ON u.id = dcm.user_id
               WHERE dcm.channel_id = m.channel_id AND dcm.user_id <> $1
           ) AS peers ON TRUE
           WHERE m.user_id = $1
           ORDER BY m.created_at DESC
           LIMIT $2"#,
    )
    .bind(claims.sub)
    .bind(DATA_EXPORT_MESSAGE_LIMIT)
    .fetch_all(&state.db)
    .await?;

    let server_messages: Vec<_> = server_messages
        .iter()
        .map(|message| {
            serde_json::json!({
                "server": message.server_name,
                "channel": message.channel_name,
                "content": message.content,
                "attachments": summarize_export_attachments(&message.attachments),
                "sent_at": message.created_at,
                "edited_at": message.edited_at,
            })
        })
        .collect();

    let dm_messages: Vec<_> = dm_messages
        .iter()
        .map(|message| {
            let peers = message.peer_usernames.clone().unwrap_or_default();
            let mut entry = serde_json::json!({
                "content": message.content,
                "attachments": summarize_export_attachments(&message.attachments),
                "sent_at": message.created_at,
                "edited_at": message.edited_at,
            });
            if message.is_group {
                entry["group_name"] = serde_json::json!(message.group_name);
                entry["participants"] = serde_json::json!(peers);
            } else {
                entry["conversation_with"] =
                    serde_json::json!(peers.first().map(String::as_str).unwrap_or("Unknown user"));
            }
            entry
        })
        .collect();

    let attachments = sqlx::query_as::<_, ExportAttachmentRow>(
        r#"SELECT storage_backend, storage_key, original_name, content_type, size_bytes
           FROM uploaded_attachments
           WHERE user_id = $1 AND scan_status = 'clean'
           ORDER BY created_at ASC"#,
    )
    .bind(claims.sub)
    .fetch_all(&state.db)
    .await?;

    let total_file_bytes = attachments
        .iter()
        .try_fold(0i64, |total, item| total.checked_add(item.size_bytes))
        .ok_or_else(|| {
            AppError::Conflict("The export archive is too large to create safely".into())
        })?;
    if total_file_bytes > DATA_EXPORT_MAX_ARCHIVE_BYTES {
        return Err(AppError::Conflict(
            "Your data is larger than 256 MB, too large to download here. Ask for it with a privacy request instead".into(),
        ));
    }

    let mut archive_files = Vec::with_capacity(attachments.len() + 1);
    let mut file_manifest = Vec::with_capacity(attachments.len() + 1);
    let avatar_file = match (&account.avatar_file_backend, &account.avatar_file_key) {
        (Some(backend), Some(key)) => {
            Some(export_stored_image(&state.attachment_service, "avatar", backend, key).await?)
        }
        _ => export_avatar_file(account.avatar_url.as_deref()),
    };
    let avatar_in_archive = avatar_file.is_some();
    if let Some((path, bytes)) = avatar_file {
        file_manifest.push(serde_json::json!({
            "archive_path": path,
            "kind": "profile_avatar",
            "size_bytes": bytes.len()
        }));
        archive_files.push((path, bytes));
    }
    let banner_file = match (&account.banner_file_backend, &account.banner_file_key) {
        (Some(backend), Some(key)) => {
            Some(export_stored_image(&state.attachment_service, "banner", backend, key).await?)
        }
        _ => None,
    };
    let has_banner = banner_file.is_some();
    if let Some((path, bytes)) = banner_file {
        file_manifest.push(serde_json::json!({
            "archive_path": path,
            "kind": "profile_banner",
            "size_bytes": bytes.len()
        }));
        archive_files.push((path, bytes));
    }
    for (index, attachment) in attachments.iter().enumerate() {
        let safe_name = safe_export_filename(&attachment.original_name, "attachment");
        let path = format!("files/attachments/{:04}-{safe_name}", index + 1);
        let bytes = state
            .attachment_service
            .read_attachment_bytes(&attachment.storage_backend, &attachment.storage_key)
            .await?;
        file_manifest.push(serde_json::json!({
            "archive_path": path,
            "kind": "uploaded_attachment",
            "name": attachment.original_name,
            "content_type": attachment.content_type,
            "size_bytes": attachment.size_bytes
        }));
        archive_files.push((path, bytes));
    }

    // Notification state: what the account muted, how far it read each channel and where it was
    // mentioned. Names instead of identifiers, like the rest of the export.
    let muted_targets = sqlx::query_as::<_, MutedTarget>(
        r#"SELECT s.name AS server, c.name AS channel, dc.is_group, dc.name AS group_name,
                  CASE WHEN nm.dm_channel_id IS NULL THEN NULL ELSE ARRAY(
                      SELECT u.username
                      FROM dm_channel_members dcm
                      INNER JOIN users u ON u.id = dcm.user_id
                      WHERE dcm.channel_id = nm.dm_channel_id AND dcm.user_id <> $1
                      ORDER BY u.username
                  ) END AS participants,
                  nm.created_at AS muted_at, nm.muted_until
           FROM notification_mutes nm
           LEFT JOIN channels c ON c.id = nm.channel_id
           LEFT JOIN servers s ON s.id = COALESCE(nm.server_id, c.server_id)
           LEFT JOIN dm_channels dc ON dc.id = nm.dm_channel_id
           WHERE nm.user_id = $1 AND (nm.muted_until IS NULL OR nm.muted_until > NOW())
           ORDER BY nm.created_at"#,
    )
    .bind(claims.sub)
    .fetch_all(&state.db)
    .await?;
    let server_levels = sqlx::query_as::<_, (String, String, crate::timestamp::Timestamp)>(
        r#"SELECT s.name, nl.level, nl.updated_at
           FROM server_notification_levels nl
           INNER JOIN servers s ON s.id = nl.server_id
           WHERE nl.user_id = $1
           ORDER BY nl.updated_at"#,
    )
    .bind(claims.sub)
    .fetch_all(&state.db)
    .await?;
    let voice_join_watches = sqlx::query_as::<_, (String, String, crate::timestamp::Timestamp)>(
        r#"SELECT s.name, c.name, w.created_at
           FROM voice_join_watches w
           INNER JOIN channels c ON c.id = w.channel_id
           INNER JOIN servers s ON s.id = c.server_id
           WHERE w.user_id = $1
           ORDER BY w.created_at"#,
    )
    .bind(claims.sub)
    .fetch_all(&state.db)
    .await?;
    let channel_read_marks = sqlx::query_as::<_, (String, String, crate::timestamp::Timestamp)>(
        r#"SELECT s.name, c.name, r.last_read_at
           FROM channel_reads r
           INNER JOIN channels c ON c.id = r.channel_id
           INNER JOIN servers s ON s.id = c.server_id
           WHERE r.user_id = $1
           ORDER BY s.name, c.name"#,
    )
    .bind(claims.sub)
    .fetch_all(&state.db)
    .await?;
    let received_mentions = sqlx::query_as::<_, (String, String, crate::timestamp::Timestamp)>(
        r#"SELECT s.name, c.name, mm.created_at
           FROM message_mentions mm
           INNER JOIN channels c ON c.id = mm.channel_id
           INNER JOIN servers s ON s.id = c.server_id
           WHERE mm.user_id = $1
           ORDER BY mm.created_at DESC
           LIMIT $2"#,
    )
    .bind(claims.sub)
    .bind(DATA_EXPORT_MESSAGE_LIMIT)
    .fetch_all(&state.db)
    .await?;

    // Push subscriptions: when and through which push service; the endpoint and keys are
    // credentials of the browser and stay out of the archive.
    let push_subscriptions = sqlx::query_as::<
        _,
        (
            String,
            crate::timestamp::Timestamp,
            Option<crate::timestamp::Timestamp>,
        ),
    >(
        r#"SELECT endpoint, created_at, last_used_at
           FROM push_subscriptions
           WHERE user_id = $1
           ORDER BY created_at"#,
    )
    .bind(claims.sub)
    .fetch_all(&state.db)
    .await?;

    let two_step_sign_in = crate::services::two_step::is_on(&state.db, claims.sub).await?;
    let sign_ins = sessions::list(&state.db, &claims).await?;

    let payload = serde_json::json!({
        "export": {
            "format": "voxpery-user-data-v3",
            "scope": "self_service_convenience_export",
            "is_complete_data_subject_access_response": false,
            "generated_at": crate::timestamp::Timestamp::now().to_rfc3339(),
            "description": "A user-readable, bounded convenience archive of your Voxpery account and authored content.",
            "formal_request": {
                "contact": "voxpery@gmail.com",
                "instructions": "See DATA_SUBJECT_REQUESTS.md or the hosted Privacy Notice to request all applicable personal data after identity verification."
            },
            "privacy_notes": [
                "Internal database identifiers, password hashes, session tokens, and infrastructure values are not included.",
                "Other users are represented with minimal display context needed to understand your relationships and conversations.",
                "Message attachment entries contain no signed download URLs or storage identifiers.",
                "This ZIP file is not encrypted. Store it securely and delete it when it is no longer needed."
            ],
            "limits": {
                "server_messages": "Most recent 20000 authored server messages.",
                "direct_messages": "Most recent 20000 authored direct messages."
            },
            "files": file_manifest
        },
        "account": {
            "username": account.username,
            "email": account.email,
            "status": account.status,
            "dm_privacy": account.dm_privacy,
            "created_at": account.created_at,
            "google_connected": account.google_connected,
            "two_step_sign_in": two_step_sign_in
        },
        "sign_ins": sign_ins.iter().map(|session| {
            serde_json::json!({
                "client": session.client,
                "platform": session.platform,
                "signed_in_at": session.created_at,
                "last_used_at": session.last_used_at,
            })
        }).collect::<Vec<_>>(),
        "profile": {
            "has_avatar": account.avatar_url.is_some(),
            "avatar_in_archive": avatar_in_archive,
            "has_banner": has_banner,
            "about_me": account.about_me,
            "status_message": account.status_text.as_ref().map(|text| {
                serde_json::json!({ "text": text, "expires_at": account.status_expires_at })
            }),
        },
        "servers": memberships.iter().map(|membership| {
            serde_json::json!({
                "name": membership.server_name,
                "role": membership.role,
                "joined_at": membership.joined_at,
            })
        }).collect::<Vec<_>>(),
        "personal_notes": personal_notes.iter().map(|(username, note, created_at, updated_at)| {
            serde_json::json!({
                "about_username": username,
                "note": note,
                "created_at": created_at,
                "updated_at": updated_at,
            })
        }).collect::<Vec<_>>(),
        "relationships": {
            "blocked_users": blocked_users.iter().map(|(username, blocked_at)| {
                serde_json::json!({ "username": username, "blocked_at": blocked_at })
            }).collect::<Vec<_>>(),
            "friends": friends.iter().map(|friend| {
                serde_json::json!({
                    "username": friend.username,
                    "friends_since": friend.created_at,
                })
            }).collect::<Vec<_>>(),
            "friend_requests": friend_requests.iter().map(|request| {
                serde_json::json!({
                    "direction": request.direction,
                    "username": request.other_username,
                    "status": request.status,
                    "created_at": request.created_at,
                })
            }).collect::<Vec<_>>()
        },
        "messages": {
            "server": server_messages,
            "direct": dm_messages
        },
        "notifications": {
            "muted": muted_targets.iter().map(|target| {
                let mut entry = match &target.participants {
                    None => serde_json::json!({ "server": target.server, "channel": target.channel }),
                    Some(people) if target.is_group == Some(true) => {
                        serde_json::json!({ "group_name": target.group_name, "participants": people })
                    }
                    Some(people) => serde_json::json!({ "conversation_with": people.first() }),
                };
                entry["muted_at"] = serde_json::json!(target.muted_at);
                entry["muted_until"] = serde_json::json!(target.muted_until);
                entry
            }).collect::<Vec<_>>(),
            "server_levels": server_levels.iter().map(|(server, level, chosen_at)| {
                serde_json::json!({ "server": server, "notify_about": level, "chosen_at": chosen_at })
            }).collect::<Vec<_>>(),
            "voice_channels_to_hear_about": voice_join_watches.iter().map(|(server, channel, chosen_at)| {
                serde_json::json!({ "server": server, "channel": channel, "chosen_at": chosen_at })
            }).collect::<Vec<_>>(),
            "channel_read_marks": channel_read_marks.iter().map(|(server, channel, read_up_to)| {
                serde_json::json!({ "server": server, "channel": channel, "read_up_to": read_up_to })
            }).collect::<Vec<_>>(),
            "mentions_received": received_mentions.iter().map(|(server, channel, at)| {
                serde_json::json!({ "server": server, "channel": channel, "message_sent_at": at })
            }).collect::<Vec<_>>(),
            "push_subscriptions": push_subscriptions.iter().map(|(endpoint, created_at, last_used_at)| {
                let push_service = reqwest::Url::parse(endpoint)
                    .ok()
                    .and_then(|url| url.host_str().map(str::to_string));
                serde_json::json!({ "push_service": push_service, "created_at": created_at, "last_used_at": last_used_at })
            }).collect::<Vec<_>>()
        }
    });

    let archive =
        tokio::task::spawn_blocking(move || build_data_export_zip(&payload, archive_files))
            .await
            .map_err(|error| {
                AppError::Internal(format!("Failed to create data export: {error}"))
            })??;

    let mut tx = state.db.begin().await?;
    record_privacy_event(&mut tx, claims.sub, "data_export_created", None, None, None).await?;
    tx.commit().await?;

    let now = crate::timestamp::Timestamp::now().inner();
    let date = format!(
        "{:04}-{:02}-{:02}",
        now.year(),
        u8::from(now.month()),
        now.day()
    );
    let filename = format!("voxpery-data-export-{date}.zip");
    let mut headers = HeaderMap::new();
    if let Ok(v) = HeaderValue::from_str(&format!("attachment; filename=\"{filename}\"")) {
        headers.insert(header::CONTENT_DISPOSITION, v);
    }
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/zip"),
    );
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );

    Ok((headers, Body::from(archive)).into_response())
}

/// The member an owned server passes to when its owner deletes the account: the highest-ranked
/// remaining member, the earliest to join on a tie. System accounts (the deleted-account
/// placeholder) never inherit a server.
async fn server_successor<'e, E>(
    executor: E,
    server_id: Uuid,
    owner_id: Uuid,
) -> Result<Option<Uuid>, AppError>
where
    E: sqlx::PgExecutor<'e>,
{
    Ok(sqlx::query_scalar::<_, Uuid>(
        r#"SELECT sm.user_id
           FROM server_members sm
           JOIN users u ON u.id = sm.user_id
           LEFT JOIN server_member_roles smr
             ON smr.server_id = sm.server_id AND smr.user_id = sm.user_id
           LEFT JOIN server_roles sr
             ON sr.id = smr.role_id AND LOWER(sr.name) <> 'everyone'
           WHERE sm.server_id = $1 AND sm.user_id <> $2 AND NOT u.is_system
           GROUP BY sm.user_id, sm.joined_at
           ORDER BY MIN(sr.position) ASC NULLS LAST, sm.joined_at ASC, sm.user_id ASC
           LIMIT 1"#,
    )
    .bind(server_id)
    .bind(owner_id)
    .fetch_optional(executor)
    .await?)
}

#[derive(Debug, serde::Serialize)]
pub(super) struct DeletionPreviewSuccessor {
    id: Uuid,
    username: String,
}

#[derive(Debug, serde::Serialize)]
pub(super) struct DeletionPreviewServer {
    id: Uuid,
    name: String,
    /// `None` when nobody else is a member: the server goes to the deleted-account placeholder.
    successor: Option<DeletionPreviewSuccessor>,
}

/// GET /api/auth/account/deletion-preview — what deleting the account would do to the servers
/// it owns, so the confirmation dialog can name them and who takes each one over.
pub(super) async fn account_deletion_preview(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
) -> Result<Json<serde_json::Value>, AppError> {
    let owned = sqlx::query_as::<_, (Uuid, String)>(
        "SELECT id, name FROM servers WHERE owner_id = $1 ORDER BY LOWER(name), id",
    )
    .bind(claims.sub)
    .fetch_all(&state.db)
    .await?;
    let mut owned_servers = Vec::with_capacity(owned.len());
    for (id, name) in owned {
        let successor = match server_successor(&state.db, id, claims.sub).await? {
            Some(user_id) => {
                sqlx::query_scalar::<_, String>("SELECT username FROM users WHERE id = $1")
                    .bind(user_id)
                    .fetch_optional(&state.db)
                    .await?
                    .map(|username| DeletionPreviewSuccessor {
                        id: user_id,
                        username,
                    })
            }
            None => None,
        };
        owned_servers.push(DeletionPreviewServer {
            id,
            name,
            successor,
        });
    }
    Ok(Json(serde_json::json!({ "owned_servers": owned_servers })))
}

/// DELETE /api/auth/account
/// GDPR/KVKK:
/// - permanently remove account + authored content.
pub(super) async fn delete_my_account(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    headers: HeaderMap,
    Json(body): Json<DeleteAccountRequest>,
) -> Result<(HeaderMap, Json<serde_json::Value>), AppError> {
    enforce_rate_limit(
        &state.redis,
        format!("auth:delete_account:{}", claims.sub),
        5,
        Duration::from_secs(60 * 60),
        "Too many account deletion attempts. Please wait and try again.",
    )
    .await?;

    if body.confirm.trim() != "DELETE" {
        return Err(AppError::Validation(
            "Confirmation text must be exactly DELETE".into(),
        ));
    }

    let user = sqlx::query_as::<_, User>("SELECT * FROM users WHERE id = $1")
        .bind(claims.sub)
        .fetch_optional(&state.db)
        .await?
        .ok_or(AppError::NotFound("User not found".into()))?;

    let is_oauth_only = user.google_id.is_some() && user.password_hash == "oauth";
    if is_oauth_only {
        // Like the data export: an old session alone must not be able to delete the account.
        let now = crate::timestamp::Timestamp::now().timestamp().max(0) as usize;
        if now.saturating_sub(claims.iat) > DATA_EXPORT_REAUTH_MAX_AGE_SECS {
            return Err(AppError::ReauthenticationRequired(
                "Sign in with Google again before deleting your account".into(),
            ));
        }
    } else {
        let password = body
            .password
            .as_deref()
            .ok_or_else(|| AppError::Validation("Password is required".into()))?;
        if !verify_password_async(password, &user.password_hash).await? {
            return Err(wrong_current_password());
        }
    }

    let mut tx = state.db.begin().await?;
    // Held from the start, so a server cannot pass to this account while it is being deleted.
    sqlx::query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE")
        .bind(claims.sub)
        .execute(&mut *tx)
        .await?;
    let deleted_placeholder_id = ensure_deleted_placeholder_user(&mut tx).await?;

    // Files are removed after the commit; the rows go with the user.
    let uploaded_storage_keys = sqlx::query_scalar::<_, String>(
        r#"SELECT storage_key FROM uploaded_attachments WHERE user_id = $1
           UNION ALL
           SELECT avatar_file_key FROM users WHERE id = $1 AND avatar_file_key IS NOT NULL
           UNION ALL
           SELECT banner_file_key FROM users WHERE id = $1 AND banner_file_key IS NOT NULL"#,
    )
    .bind(claims.sub)
    .fetch_all(&mut *tx)
    .await?;

    // A server that still has members goes to the highest-ranked one (the earliest to join on
    // a tie), so it stays manageable; only servers left without members go to the placeholder.
    let owned_server_ids =
        sqlx::query_scalar::<_, Uuid>("SELECT id FROM servers WHERE owner_id = $1 FOR UPDATE")
            .bind(claims.sub)
            .fetch_all(&mut *tx)
            .await?;
    let mut transferred_server_ids = Vec::new();
    for server_id in owned_server_ids {
        let successor = server_successor(&mut *tx, server_id, claims.sub).await?;
        let Some(successor) = successor else {
            continue;
        };
        sqlx::query("UPDATE servers SET owner_id = $1 WHERE id = $2")
            .bind(successor)
            .bind(server_id)
            .execute(&mut *tx)
            .await?;
        transferred_server_ids.push(server_id);
    }

    sqlx::query("UPDATE servers SET owner_id = $1 WHERE owner_id = $2")
        .bind(deleted_placeholder_id)
        .bind(claims.sub)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        r#"INSERT INTO server_members (server_id, user_id, joined_at)
           SELECT id, $1, NOW()
           FROM servers
           WHERE owner_id = $1
           ON CONFLICT (server_id, user_id) DO NOTHING"#,
    )
    .bind(deleted_placeholder_id)
    .execute(&mut *tx)
    .await?;

    // Quoted message text goes with the account; only then do its records change hands.
    crate::services::audit::clear_author_previews(&mut tx, claims.sub).await?;
    sqlx::query("UPDATE audit_log SET actor_id = $1 WHERE actor_id = $2")
        .bind(deleted_placeholder_id)
        .bind(claims.sub)
        .execute(&mut *tx)
        .await?;
    sqlx::query("UPDATE server_bans SET banned_by = $1 WHERE banned_by = $2")
        .bind(deleted_placeholder_id)
        .bind(claims.sub)
        .execute(&mut *tx)
        .await?;
    sqlx::query("UPDATE channel_pins SET pinned_by_id = $1 WHERE pinned_by_id = $2")
        .bind(deleted_placeholder_id)
        .bind(claims.sub)
        .execute(&mut *tx)
        .await?;
    sqlx::query("UPDATE dm_channel_pins SET pinned_by_id = $1 WHERE pinned_by_id = $2")
        .bind(deleted_placeholder_id)
        .bind(claims.sub)
        .execute(&mut *tx)
        .await?;

    sqlx::query("DELETE FROM message_reactions WHERE user_id = $1")
        .bind(claims.sub)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM dm_message_reactions WHERE user_id = $1")
        .bind(claims.sub)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM messages WHERE user_id = $1")
        .bind(claims.sub)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM dm_messages WHERE user_id = $1")
        .bind(claims.sub)
        .execute(&mut *tx)
        .await?;
    // Friends and both sides of pending requests reload their lists once the account is gone.
    // The lists come from the deletions themselves, so a friendship accepted meanwhile is
    // notified too.
    let mut friend_user_ids = sqlx::query_scalar::<_, Uuid>(
        r#"DELETE FROM friend_requests
           WHERE requester_id = $1 OR receiver_id = $1
           RETURNING CASE WHEN requester_id = $1 THEN receiver_id ELSE requester_id END"#,
    )
    .bind(claims.sub)
    .fetch_all(&mut *tx)
    .await?;
    friend_user_ids.extend(
        sqlx::query_scalar::<_, Uuid>(
            r#"DELETE FROM friendships
               WHERE user_a = $1 OR user_b = $1
               RETURNING CASE WHEN user_a = $1 THEN user_b ELSE user_a END"#,
        )
        .bind(claims.sub)
        .fetch_all(&mut *tx)
        .await?,
    );
    friend_user_ids.sort_unstable();
    friend_user_ids.dedup();
    // Locked in id order before the membership goes, the same lock a membership change takes.
    let group_dm_ids = sqlx::query_scalar::<_, Uuid>(
        r#"SELECT c.id
           FROM dm_channels c
           JOIN dm_channel_members m ON m.channel_id = c.id
           WHERE m.user_id = $1 AND c.is_group
           ORDER BY c.id
           FOR UPDATE OF c"#,
    )
    .bind(claims.sub)
    .fetch_all(&mut *tx)
    .await?;
    let own_dm_channel_ids = sqlx::query_scalar::<_, Uuid>(
        "SELECT channel_id FROM dm_channel_members WHERE user_id = $1",
    )
    .bind(claims.sub)
    .fetch_all(&mut *tx)
    .await?;
    // One-to-one conversations stay with the other member, shown as "Deleted User": only the
    // deleted account's messages go, theirs remain until they delete them.
    let direct_dm_peers = sqlx::query_as::<_, (Uuid, Uuid)>(
        r#"SELECT peer.channel_id, peer.user_id
           FROM dm_channel_members own
           JOIN dm_channels c ON c.id = own.channel_id AND NOT c.is_group
           JOIN dm_channel_members peer
             ON peer.channel_id = own.channel_id AND peer.user_id <> own.user_id
           WHERE own.user_id = $1"#,
    )
    .bind(claims.sub)
    .fetch_all(&mut *tx)
    .await?;
    sqlx::query("DELETE FROM dm_channel_members WHERE user_id = $1")
        .bind(claims.sub)
        .execute(&mut *tx)
        .await?;
    // A group stays manageable: as when an owner leaves, the longest-standing member takes over.
    let handed_over_group_ids = sqlx::query_scalar::<_, Uuid>(
        r#"UPDATE dm_channels c
           SET owner_id = (
               SELECT m.user_id
               FROM dm_channel_members m
               WHERE m.channel_id = c.id
               ORDER BY m.joined_at ASC, m.user_id ASC
               LIMIT 1
           )
           WHERE c.id = ANY($1) AND (c.owner_id = $2 OR c.owner_id IS NULL)
           RETURNING c.id"#,
    )
    .bind(&group_dm_ids)
    .bind(claims.sub)
    .fetch_all(&mut *tx)
    .await?;
    // The line about it names no one: the account behind it is about to be gone.
    sqlx::query(
        r#"INSERT INTO dm_group_events (channel_id, kind, owner_changed, new_owner_id)
           SELECT c.id, 'left', c.id = ANY($2), CASE WHEN c.id = ANY($2) THEN c.owner_id END
           FROM dm_channels c
           WHERE c.id = ANY($1)"#,
    )
    .bind(&group_dm_ids)
    .bind(&handed_over_group_ids)
    .execute(&mut *tx)
    .await?;
    // Conversations left without members go, with every message in them. Uploads of members who
    // left earlier are checked after the commit, so their storage quota is given back.
    let removed_dm_attachments = sqlx::query_scalar::<_, serde_json::Value>(
        r#"SELECT m.attachments
           FROM dm_messages m
           WHERE m.channel_id = ANY($1)
             AND m.attachments IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM dm_channel_members cm WHERE cm.channel_id = m.channel_id)"#,
    )
    .bind(&own_dm_channel_ids)
    .fetch_all(&mut *tx)
    .await?;
    sqlx::query("DELETE FROM dm_channels c WHERE NOT EXISTS (SELECT 1 FROM dm_channel_members m WHERE m.channel_id = c.id)")
        .execute(&mut *tx)
        .await?;
    let group_dm_members = sqlx::query_as::<_, (Uuid, Uuid)>(
        "SELECT channel_id, user_id FROM dm_channel_members WHERE channel_id = ANY($1)",
    )
    .bind(&group_dm_ids)
    .fetch_all(&mut *tx)
    .await?;
    sqlx::query("DELETE FROM server_member_roles WHERE user_id = $1")
        .bind(claims.sub)
        .execute(&mut *tx)
        .await?;
    // Like the friend lists, the servers to notify are the memberships this deletion removes.
    let member_server_ids = sqlx::query_scalar::<_, Uuid>(
        "DELETE FROM server_members WHERE user_id = $1 RETURNING server_id",
    )
    .bind(claims.sub)
    .fetch_all(&mut *tx)
    .await?;
    sqlx::query("DELETE FROM server_bans WHERE user_id = $1")
        .bind(claims.sub)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM password_reset_tokens WHERE user_id = $1")
        .bind(claims.sub)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM email_verification_tokens WHERE user_id = $1")
        .bind(claims.sub)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM users WHERE id = $1")
        .bind(claims.sub)
        .execute(&mut *tx)
        .await?;

    crate::services::attachment_release::queue_file_deletions(&mut tx, &uploaded_storage_keys)
        .await?;
    tx.commit().await?;

    // Files that cannot be removed now stay queued and are retried in the background.
    let files_pending_removal = crate::services::attachment_release::delete_queued_files(
        &state.db,
        &state.attachment_service,
        &uploaded_storage_keys,
    )
    .await;
    for server_id in transferred_server_ids {
        crate::ws::publish_event(&state, WsEvent::ServerRolesUpdated { server_id }).await;
    }
    let released_upload_ids: Vec<Uuid> = removed_dm_attachments
        .iter()
        .flat_map(|attachments| {
            crate::services::attachment_release::attachment_ids(Some(attachments))
        })
        .collect();
    if !released_upload_ids.is_empty() {
        if let Err(error) = crate::services::attachment_release::release_unused_uploads(
            &state.db,
            &state.attachment_service,
            Some(&released_upload_ids),
        )
        .await
        {
            tracing::warn!("Releasing uploads of removed DM conversations failed: {error}");
        }
    }
    for (channel_id, user_id) in group_dm_members.into_iter().chain(direct_dm_peers) {
        crate::ws::publish_user_event(&state, user_id, WsEvent::DmChannelsUpdated { channel_id })
            .await;
    }
    for server_id in &member_server_ids {
        crate::ws::publish_event(
            &state,
            WsEvent::MemberLeft {
                server_id: *server_id,
                user_id: claims.sub,
                reason: None,
            },
        )
        .await;
    }
    for user_id in friend_user_ids {
        crate::ws::publish_user_event(&state, user_id, WsEvent::FriendUpdate { user_id }).await;
    }

    if let Some(token) = token_from_request(&headers, &state.cookie_name) {
        let _ =
            crate::services::jwt_blacklist::blacklist_until_exp(&state.redis, &token, claims.exp)
                .await;
    }

    state.sessions.remove(&claims.sub);
    if let Some(channel_id) = state.voice_sessions.get(&claims.sub).map(|entry| *entry) {
        crate::services::voice_revoke::clear_local_voice_session(
            &state,
            claims.sub,
            channel_id,
            "account deleted",
        )
        .await;
    }
    state.voice_participant_sids.remove(&claims.sub);
    state.voice_controls.remove(&claims.sub);
    // End the LiveKit connection in every server the account was in, outside the request.
    let voice_state = state.clone();
    let deleted_user_id = claims.sub;
    tokio::spawn(async move {
        for server_id in member_server_ids {
            if let Err(error) = crate::services::voice_revoke::revoke_user_voice_access_for_server(
                &voice_state,
                server_id,
                deleted_user_id,
                "account deleted",
            )
            .await
            {
                tracing::warn!("Voice revoke after account deletion failed: {}", error);
            }
        }
    });
    crate::ws::publish_event(
        &state,
        WsEvent::PresenceUpdate {
            user_id: claims.sub,
            status: "offline".to_string(),
            status_message: None,
        },
    )
    .await;

    let out_headers = clear_auth_cookie_header(&state);
    Ok((
        out_headers,
        Json(serde_json::json!({
            "message": "Account permanently deleted",
            "files_pending_removal": files_pending_removal
        })),
    ))
}
