use std::{sync::Arc, time::Duration};

use axum::{
    body::Body,
    extract::{multipart::MultipartError, DefaultBodyLimit, Multipart, Path, Query, State},
    http::{header, HeaderMap, HeaderName, HeaderValue, StatusCode},
    middleware,
    response::Response,
    routing::{get, post},
    Extension, Json, Router,
};
use uuid::Uuid;

use crate::services::redact::ShortId;
use crate::{
    errors::AppError,
    middleware::auth::{require_auth_and_current_legal_consent, Claims},
    services::{
        attachments::UploadedAttachmentRecord,
        attachments::{file_extension, is_office_mime, AttachmentResponseItem, PreparedAttachment},
        byte_range::{self, RequestedRange},
        idempotency::acquire_transaction_lock,
        image_proxy_grant, media_grant,
        permissions::{self, Permissions},
        rate_limit::enforce_rate_limit,
        upload_spool::UploadSpool,
    },
    AppState,
};

const UPLOAD_FORM_BYTES: usize = 1024 * 1024;
const ATTACHMENT_CONTENT_USER_RATE_LIMIT_MAX: usize = 240;
const ATTACHMENT_CONTENT_ITEM_RATE_LIMIT_MAX: usize = 30;
const ATTACHMENT_LINK_RATE_LIMIT_MAX: usize = 120;
/// A player asks for a new part on every seek, some browsers for many small ones.
const ATTACHMENT_MEDIA_RATE_LIMIT_MAX: usize = 600;
const ATTACHMENT_CONTENT_RATE_LIMIT_WINDOW: Duration = Duration::from_secs(60);

pub fn router(state: Arc<AppState>) -> Router<Arc<AppState>> {
    // Only this route takes requests larger than the server-wide limit: one file, with room for
    // the form around it.
    let upload_limit = state.attachment_service.max_file_bytes() + UPLOAD_FORM_BYTES;
    let protected = Router::new()
        .route("/upload", post(upload_attachments))
        .layer(DefaultBodyLimit::max(upload_limit))
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            require_auth_and_current_legal_consent,
        ));

    let content = Router::new()
        .route("/content/{attachment_id}", get(get_attachment_content))
        .route("/link/{attachment_id}", get(get_attachment_link))
        .route_layer(middleware::from_fn_with_state(
            state,
            require_auth_and_current_legal_consent,
        ));

    // The grant in the address stands for the session: a player sends no Bearer token.
    let media = Router::new().route("/media/{attachment_id}", get(get_attachment_media));

    protected.merge(content).merge(media)
}

/// A quota for people: whole gigabytes or megabytes when it is one, bytes otherwise.
fn format_quota(bytes: i64) -> String {
    const MB: i64 = 1024 * 1024;
    const GB: i64 = 1024 * MB;
    if bytes >= GB && bytes % GB == 0 {
        format!("{} GB", bytes / GB)
    } else if bytes >= MB && bytes % MB == 0 {
        format!("{} MB", bytes / MB)
    } else {
        format!("{bytes} bytes")
    }
}

/// Files a browser would open in a tab of its own although they are there to be saved: archives,
/// Office documents, and text that is not a note (CSS, JSON, source code).
fn should_force_attachment_download(content_type: &str, name: &str) -> bool {
    let ct = content_type.to_ascii_lowercase();
    let is_note = matches!(
        file_extension(name).as_str(),
        "" | "txt" | "md" | "markdown" | "log"
    );
    (ct == "text/plain" && !is_note)
        || is_office_mime(&ct)
        || ct.contains("application/zip")
        || ct.contains("application/x-zip")
        || ct.contains("image/svg")
        || ct.contains("text/html")
        || ct.contains("application/xhtml")
        || ct.contains("text/xml")
        || ct.contains("application/xml")
        || ct.contains("+xml")
}

fn sanitize_content_disposition_filename(name: &str) -> String {
    let mut sanitized = String::with_capacity(name.len().min(64));
    for ch in name.chars().take(64) {
        if ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | '-') {
            sanitized.push(ch);
        } else {
            sanitized.push('_');
        }
    }
    let trimmed = sanitized.trim_matches('_').trim();
    if trimmed.is_empty() {
        "attachment.bin".to_string()
    } else {
        trimmed.to_string()
    }
}

/// POST /api/attachments/upload
/// Accepts multipart form-data with one or more `files` fields and returns safe public URLs.
async fn upload_attachments(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    mut multipart: Multipart,
) -> Result<Json<Vec<AttachmentResponseItem>>, AppError> {
    enforce_rate_limit(
        &state.redis,
        format!("attachments:upload:{}", claims.sub),
        60,
        Duration::from_secs(60),
        "Attachment upload rate limit exceeded. Please slow down.",
    )
    .await?;

    // A slow upload holds neither a database connection nor its bytes in memory while it arrives.
    let files = receive_files(&state, &mut multipart).await?;
    let _permit = state.attachment_service.processing_permit().await?;
    let prepared = prepare_files(&state, files).await?;

    let mut tx = state.db.begin().await?;
    let mut stored_keys = Vec::new();
    let upload_result =
        store_uploaded_files(&state, claims.sub, prepared, &mut tx, &mut stored_keys).await;

    match upload_result {
        Ok(uploaded) => {
            if let Err(error) = tx.commit().await {
                cleanup_failed_upload_files(&state, &stored_keys).await;
                return Err(error.into());
            }
            Ok(Json(uploaded))
        }
        Err(error) => {
            if let Err(rollback_error) = tx.rollback().await {
                tracing::error!(
                    user_id = %ShortId(claims.sub),
                    error = %rollback_error,
                    "Failed to roll back attachment upload transaction"
                );
            }
            cleanup_failed_upload_files(&state, &stored_keys).await;
            Err(error)
        }
    }
}

struct ReceivedFile {
    name: String,
    content_type: String,
    spool: UploadSpool,
    read_ms: u128,
}

/// What the client sent could not be read; a request over the route's limit is a file too large.
fn unreadable_upload(state: &AppState, error: MultipartError) -> AppError {
    if error.status() == StatusCode::PAYLOAD_TOO_LARGE {
        return refused(state.attachment_service.file_too_large());
    }
    AppError::Validation(format!("Invalid multipart payload: {error}"))
}

/// Marks a check the file did not pass: the client offers no retry for it.
fn refused(error: AppError) -> AppError {
    match error {
        AppError::Validation(message) => AppError::AttachmentRefused(message),
        other => other,
    }
}

async fn receive_files(
    state: &Arc<AppState>,
    multipart: &mut Multipart,
) -> Result<Vec<ReceivedFile>, AppError> {
    let service = &state.attachment_service;
    let max_files = service.max_files_per_request();
    let spool_dir = service.local_storage_dir().unwrap_or_default();
    let mut files = Vec::new();
    while let Some(mut field) = multipart
        .next_field()
        .await
        .map_err(|error| unreadable_upload(state, error))?
    {
        let Some(name) = field.file_name().map(str::to_string) else {
            continue;
        };
        let field_name = field.name().unwrap_or_default();
        if !field_name.is_empty() && field_name != "files" {
            continue;
        }
        if files.len() >= max_files {
            return Err(AppError::Validation(format!(
                "At most {max_files} files can be uploaded per request"
            )));
        }

        let content_type = field
            .content_type()
            .unwrap_or("application/octet-stream")
            .to_string();
        let read_started = std::time::Instant::now();
        let mut spool = UploadSpool::new(&spool_dir);
        while let Some(chunk) = field
            .chunk()
            .await
            .map_err(|error| unreadable_upload(state, error))?
        {
            if spool.size() + chunk.len() > service.max_file_bytes() {
                return Err(refused(service.file_too_large()));
            }
            spool.push(&chunk).await?;
        }
        files.push(ReceivedFile {
            name,
            content_type,
            spool,
            read_ms: read_started.elapsed().as_millis(),
        });
    }
    Ok(files)
}

async fn prepare_files(
    state: &Arc<AppState>,
    files: Vec<ReceivedFile>,
) -> Result<Vec<(PreparedAttachment, u128)>, AppError> {
    let mut prepared = Vec::with_capacity(files.len());
    for file in files {
        let bytes = file.spool.into_bytes().await?;
        let checked = state
            .attachment_service
            .prepare_file_for_storage(&file.name, &file.content_type, bytes)
            .await
            .map_err(refused)?;
        prepared.push((checked, file.read_ms));
    }
    Ok(prepared)
}

async fn store_uploaded_files(
    state: &Arc<AppState>,
    user_id: Uuid,
    files: Vec<(PreparedAttachment, u128)>,
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    stored_keys: &mut Vec<String>,
) -> Result<Vec<AttachmentResponseItem>, AppError> {
    let mut uploaded = Vec::<AttachmentResponseItem>::new();
    let mut reserved_bytes = 0i64;
    let total_quota = state.attachment_service.total_quota_bytes();

    for (prepared, read_ms) in files {
        let prepare_timings = prepared.timings;
        let metadata_remains = prepared.metadata_remains;

        acquire_transaction_lock(
            tx,
            &format!(
                "attachment-upload:{}:{}:{}:{}:{}",
                user_id,
                prepared.sha256,
                prepared.size_bytes,
                prepared.content_type,
                prepared.original_name
            ),
        )
        .await?;
        let existing = sqlx::query_as::<_, (Uuid, String, String, i64, String)>(
            r#"SELECT id, content_type, original_name, size_bytes, sha256
               FROM uploaded_attachments
               WHERE user_id = $1
                 AND sha256 = $2
                 AND size_bytes = $3
                 AND content_type = $4
                 AND original_name = $5
                 AND scan_status = 'clean'
               ORDER BY created_at ASC
               LIMIT 1
               FOR UPDATE"#,
        )
        .bind(user_id)
        .bind(&prepared.sha256)
        .bind(prepared.size_bytes)
        .bind(&prepared.content_type)
        .bind(&prepared.original_name)
        .fetch_optional(&mut **tx)
        .await?;
        if let Some((id, content_type, original_name, size_bytes, sha256)) = existing {
            // A reused upload is being attached again: keep it through the unused-upload grace
            // period like a new one. The row lock above waits out a concurrent release.
            sqlx::query("UPDATE uploaded_attachments SET last_claimed_at = NOW() WHERE id = $1")
                .bind(id)
                .execute(&mut **tx)
                .await?;
            uploaded.push(AttachmentResponseItem {
                id,
                url: state
                    .attachment_service
                    .signed_content_url(id, &state.jwt_secret),
                content_type,
                name: original_name,
                size: size_bytes,
                sha256,
                metadata_remains,
            });
            continue;
        }

        // The shared limit protects the disk of the whole server. This early look takes no lock and
        // only spares writing a file that cannot fit; the locked check after the loop decides.
        if let Some(total_quota) = total_quota {
            let used = total_storage_used(tx).await?;
            if used.saturating_add(prepared.size_bytes) > total_quota {
                return Err(server_storage_full(total_quota));
            }
        }

        let user_quota = state.attachment_service.user_quota_bytes();
        let reserve_result = sqlx::query_scalar::<_, Uuid>(
            r#"UPDATE users
               SET storage_used_bytes = storage_used_bytes + $1
               WHERE id = $2
                 AND storage_used_bytes + $1 <= $3
               RETURNING id"#,
        )
        .bind(prepared.size_bytes)
        .bind(user_id)
        .bind(user_quota)
        .fetch_optional(&mut **tx)
        .await?;

        if reserve_result.is_none() {
            return Err(AppError::Validation(format!(
                "Storage quota exceeded ({}). Delete messages with files you no longer need; their space is freed shortly after.",
                format_quota(user_quota)
            )));
        }
        reserved_bytes = reserved_bytes.saturating_add(prepared.size_bytes);

        let store_started = std::time::Instant::now();
        let stored = state
            .attachment_service
            .store_prepared_file(prepared)
            .await?;
        stored_keys.push(stored.storage_key.clone());
        // One line per stored file, without names or users, to find where slow uploads spend time.
        tracing::info!(
            size_bytes = stored.size_bytes,
            content_type = %stored.content_type,
            read_ms,
            check_ms = prepare_timings.check_ms,
            metadata_ms = prepare_timings.metadata_ms,
            scan_ms = prepare_timings.scan_ms,
            store_ms = store_started.elapsed().as_millis(),
            "attachment upload timing"
        );

        let attachment_id = Uuid::new_v4();
        sqlx::query(
            r#"INSERT INTO uploaded_attachments (
                   id,
                   user_id,
                   storage_backend,
                   storage_key,
                   original_name,
                   content_type,
                   size_bytes,
                   sha256,
                   scan_status,
                   created_at
               )
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'clean',NOW())"#,
        )
        .bind(attachment_id)
        .bind(user_id)
        .bind(stored.storage_backend)
        .bind(&stored.storage_key)
        .bind(&stored.original_name)
        .bind(&stored.content_type)
        .bind(stored.size_bytes)
        .bind(&stored.sha256)
        .execute(&mut **tx)
        .await?;

        uploaded.push(AttachmentResponseItem {
            id: attachment_id,
            url: state
                .attachment_service
                .signed_content_url(attachment_id, &state.jwt_secret),
            content_type: stored.content_type,
            name: stored.original_name,
            size: stored.size_bytes,
            sha256: stored.sha256,
            metadata_remains,
        });
    }

    if uploaded.is_empty() {
        return Err(AppError::Validation(
            "No files received. Use multipart field name 'files'.".into(),
        ));
    }

    // Requests that add storage take this lock one at a time, only for the check and the commit
    // that follows it: reading, scanning and storing the files above run in parallel. Every
    // request reserves its bytes before it gets here, and the sum read under the lock counts
    // those of this request and of every request that passed before, so parallel requests
    // cannot pass the limit together.
    if let Some(total_quota) = total_quota.filter(|_| reserved_bytes > 0) {
        acquire_transaction_lock(tx, "attachments:total-quota").await?;
        if total_storage_used(tx).await? > total_quota {
            return Err(server_storage_full(total_quota));
        }
    }

    Ok(uploaded)
}

/// Storage used by all accounts, including what this transaction reserved so far.
async fn total_storage_used(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
) -> Result<i64, AppError> {
    Ok(
        sqlx::query_scalar("SELECT COALESCE(SUM(storage_used_bytes), 0)::BIGINT FROM users")
            .fetch_one(&mut **tx)
            .await?,
    )
}

fn server_storage_full(total_quota: i64) -> AppError {
    tracing::warn!(
        "Upload refused: the server-wide attachment quota of {} bytes is full",
        total_quota
    );
    AppError::Validation(
        "This server's file storage is full. Ask the server operator to free space, or try again later.".into(),
    )
}

async fn cleanup_failed_upload_files(state: &Arc<AppState>, stored_keys: &[String]) {
    for storage_key in stored_keys.iter().rev() {
        if let Err(error) = state
            .attachment_service
            .delete_file_by_storage_key(storage_key)
            .await
        {
            tracing::error!(
                storage_key,
                error = %error,
                "Failed to clean up attachment after upload rollback"
            );
        }
    }
}

#[derive(Debug, serde::Deserialize)]
struct AttachmentContentQuery {
    exp: i64,
    sig: String,
}

async fn get_attachment_content(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(attachment_id): Path<Uuid>,
    Query(query): Query<AttachmentContentQuery>,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    enforce_rate_limit(
        &state.redis,
        format!("attachments:content:user:{}", claims.sub),
        ATTACHMENT_CONTENT_USER_RATE_LIMIT_MAX,
        ATTACHMENT_CONTENT_RATE_LIMIT_WINDOW,
        "Attachment content rate limit exceeded. Please retry shortly.",
    )
    .await?;
    enforce_rate_limit(
        &state.redis,
        format!("attachments:content:item:{}:{}", claims.sub, attachment_id),
        ATTACHMENT_CONTENT_ITEM_RATE_LIMIT_MAX,
        ATTACHMENT_CONTENT_RATE_LIMIT_WINDOW,
        "Attachment content rate limit exceeded. Please retry shortly.",
    )
    .await?;

    let allowed = state.attachment_service.verify_signed_content_url(
        attachment_id,
        query.exp,
        &query.sig,
        &state.jwt_secret,
    );
    if !allowed {
        return Err(AppError::Forbidden("Attachment access denied".into()));
    }
    let row = viewable_attachment(&state, claims.sub, attachment_id).await?;
    attachment_response(&state, &row, &headers).await
}

#[derive(Debug, serde::Serialize)]
struct AttachmentLinkResponse {
    /// A new signed address of the file; the one in a message works for a few minutes.
    url: String,
    /// For a video or sound: the address a player reads it from.
    media_url: Option<String>,
}

fn is_media(content_type: &str) -> bool {
    content_type.starts_with("video/") || content_type.starts_with("audio/")
}

/// GET /api/attachments/link/{attachment_id} — new addresses of a file the user can see.
async fn get_attachment_link(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(attachment_id): Path<Uuid>,
) -> Result<
    (
        [(HeaderName, &'static str); 1],
        Json<AttachmentLinkResponse>,
    ),
    AppError,
> {
    enforce_rate_limit(
        &state.redis,
        format!("attachments:link:{}", claims.sub),
        ATTACHMENT_LINK_RATE_LIMIT_MAX,
        ATTACHMENT_CONTENT_RATE_LIMIT_WINDOW,
        "Attachment content rate limit exceeded. Please retry shortly.",
    )
    .await?;
    let row = viewable_attachment(&state, claims.sub, attachment_id).await?;
    let service = &state.attachment_service;
    let media_url = is_media(&row.content_type).then(|| {
        let grant = media_grant::issue(
            &state.jwt_secret,
            attachment_id,
            &image_proxy_grant::GrantSession::from_claims(&claims),
            crate::timestamp::Timestamp::now().timestamp(),
        );
        service.media_url(attachment_id, &grant)
    });
    Ok((
        [(header::CACHE_CONTROL, "no-store")],
        Json(AttachmentLinkResponse {
            url: service.signed_content_url(attachment_id, &state.jwt_secret),
            media_url,
        }),
    ))
}

#[derive(Debug, serde::Deserialize)]
struct AttachmentMediaQuery {
    grant: String,
}

/// GET /api/attachments/media/{attachment_id} — a video or sound for a player, whole or in parts.
async fn get_attachment_media(
    State(state): State<Arc<AppState>>,
    Path(attachment_id): Path<Uuid>,
    Query(query): Query<AttachmentMediaQuery>,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    let session = media_grant::verify(
        &state.jwt_secret,
        &query.grant,
        attachment_id,
        crate::timestamp::Timestamp::now().timestamp(),
    )
    .ok_or_else(|| AppError::Forbidden("Attachment access denied".into()))?;
    enforce_rate_limit(
        &state.redis,
        format!("attachments:media:{}", session.user_id),
        ATTACHMENT_MEDIA_RATE_LIMIT_MAX,
        ATTACHMENT_CONTENT_RATE_LIMIT_WINDOW,
        "Attachment content rate limit exceeded. Please retry shortly.",
    )
    .await?;
    if !image_proxy_grant::session_is_active(&state.db, &state.redis, &session).await {
        return Err(AppError::Forbidden("Attachment access denied".into()));
    }
    let row = viewable_attachment(&state, session.user_id, attachment_id).await?;
    if !is_media(&row.content_type) {
        return Err(AppError::NotFound("Attachment not found".into()));
    }
    attachment_response(&state, &row, &headers).await
}

async fn viewable_attachment(
    state: &Arc<AppState>,
    viewer_id: Uuid,
    attachment_id: Uuid,
) -> Result<UploadedAttachmentRecord, AppError> {
    ensure_attachment_view_access(state, viewer_id, attachment_id).await?;
    state
        .attachment_service
        .get_clean_attachment_by_id(&state.db, attachment_id)
        .await?
        .ok_or_else(|| AppError::NotFound("Attachment not found".into()))
}

/// The file, or the part of it the request's `Range` header names.
async fn attachment_response(
    state: &Arc<AppState>,
    row: &UploadedAttachmentRecord,
    request_headers: &HeaderMap,
) -> Result<Response, AppError> {
    let size = u64::try_from(row.size_bytes).unwrap_or_default();
    let requested = request_headers
        .get(header::RANGE)
        .and_then(|value| value.to_str().ok());
    let (status, range, length) = match byte_range::parse(requested, size) {
        RequestedRange::Whole => (StatusCode::OK, None, size),
        RequestedRange::Part(range) => (StatusCode::PARTIAL_CONTENT, Some(range), range.length()),
        RequestedRange::Unsatisfiable => {
            return Response::builder()
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header(header::CONTENT_RANGE, format!("bytes */{size}"))
                .body(Body::empty())
                .map_err(|e| AppError::Internal(format!("Attachment response failed: {e}")));
        }
    };

    let body = state
        .attachment_service
        .attachment_body(&row.storage_backend, &row.storage_key, range)
        .await?;

    let content_type = HeaderValue::from_str(&row.content_type)
        .unwrap_or_else(|_| HeaderValue::from_static("application/octet-stream"));
    let mut response = Response::new(body);
    *response.status_mut() = status;
    let headers = response.headers_mut();
    headers.insert(header::CONTENT_TYPE, content_type);
    headers.insert(header::CONTENT_LENGTH, HeaderValue::from(length));
    headers.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    if let Some(range) = range {
        let value = format!("bytes {}-{}/{size}", range.start, range.end);
        if let Ok(value) = HeaderValue::from_str(&value) {
            headers.insert(header::CONTENT_RANGE, value);
        }
    }
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, max-age=300, immutable"),
    );
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("default-src 'none'; style-src 'unsafe-inline'; sandbox"),
    );

    if should_force_attachment_download(&row.content_type, &row.original_name) {
        let safe_name = sanitize_content_disposition_filename(&row.original_name);
        let disposition = format!("attachment; filename=\"{}\"", safe_name);
        let value = HeaderValue::from_str(&disposition)
            .unwrap_or_else(|_| HeaderValue::from_static("attachment"));
        headers.insert(header::CONTENT_DISPOSITION, value);
    }

    Ok(response)
}

async fn ensure_attachment_view_access(
    state: &Arc<AppState>,
    viewer_id: Uuid,
    attachment_id: Uuid,
) -> Result<(), AppError> {
    let attachment_id_text = attachment_id.to_string();

    let owned = sqlx::query_scalar::<_, bool>(
        r#"SELECT EXISTS (
               SELECT 1
               FROM uploaded_attachments ua
               WHERE ua.id = $1 AND ua.user_id = $2 AND ua.scan_status = 'clean'
           )"#,
    )
    .bind(attachment_id)
    .bind(viewer_id)
    .fetch_one(&state.db)
    .await?;
    if owned {
        return Ok(());
    }

    let channel_ids = sqlx::query_scalar::<_, Uuid>(
        r#"SELECT DISTINCT m.channel_id
           FROM messages m
           WHERE m.attachments @> jsonb_build_array(jsonb_build_object('id', $1::text))"#,
    )
    .bind(&attachment_id_text)
    .fetch_all(&state.db)
    .await?;
    for channel_id in channel_ids {
        let perms =
            permissions::get_user_channel_permissions(&state.db, channel_id, viewer_id).await?;
        if perms.contains(Permissions::VIEW_SERVER) {
            return Ok(());
        }
    }

    let has_dm_access = sqlx::query_scalar::<_, bool>(
        r#"SELECT EXISTS (
               SELECT 1
               FROM dm_messages m
               INNER JOIN dm_channel_members dcm
                       ON dcm.channel_id = m.channel_id
                      AND dcm.user_id = $2
               WHERE m.attachments @> jsonb_build_array(jsonb_build_object('id', $1::text))
           )"#,
    )
    .bind(&attachment_id_text)
    .bind(viewer_id)
    .fetch_one(&state.db)
    .await?;
    if has_dm_access {
        return Ok(());
    }

    Err(AppError::Forbidden(
        "You do not have permission to view this attachment".into(),
    ))
}

#[cfg(test)]
mod tests {
    use super::{format_quota, should_force_attachment_download};

    #[test]
    fn quotas_read_as_whole_gigabytes_or_megabytes() {
        assert_eq!(format_quota(1_073_741_824), "1 GB");
        assert_eq!(format_quota(500 * 1024 * 1024), "500 MB");
        assert_eq!(format_quota(1_000), "1000 bytes");
    }

    #[test]
    fn archives_download_while_images_remain_previewable() {
        for (content_type, name, download) in [
            ("application/zip", "a.zip", true),
            ("application/x-zip-compressed", "a.zip", true),
            ("image/svg+xml", "a.svg", true),
            ("application/msword", "a.doc", true),
            ("text/plain", "theme.css", true),
            ("text/plain", "notes.txt", false),
            ("text/plain", "README", false),
            ("image/png", "a.png", false),
        ] {
            assert_eq!(
                should_force_attachment_download(content_type, name),
                download,
                "{name}"
            );
        }
    }
}
