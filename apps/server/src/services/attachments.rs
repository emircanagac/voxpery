//! Attachment upload, storage, malware scanning, and URL validation.

use std::{
    collections::HashMap,
    io::{Cursor, SeekFrom},
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};

use axum::body::Bytes;
use hmac::{Hmac, KeyInit, Mac};
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use tokio::{
    fs,
    io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt},
    net::TcpStream,
    sync::{Semaphore, SemaphorePermit},
    time::timeout,
};
use tokio_util::io::ReaderStream;
use uuid::Uuid;

use crate::{
    config::Config,
    errors::AppError,
    services::{
        avatar_images::strip_webp_metadata,
        byte_range::ByteRange,
        file_metadata::{overwrite_metadata, MetadataCleanup},
        file_names::readable_file_name,
        object_storage::{ObjectStore, ObjectStoreConfig},
    },
};

const MAX_URL_LEN: usize = 2048;
const DEFAULT_MAX_ATTACHMENTS_PER_MESSAGE: usize = 10;
const DEFAULT_URL_TTL_SECS: u64 = 15 * 60;
const MAX_SAFE_IMAGE_DIMENSION: u32 = 16_384;
const MAX_SAFE_IMAGE_ALLOC_BYTES: u64 = 128 * 1024 * 1024;
/// Files checked and stored at the same time; each is in memory meanwhile, others wait on disk.
const MAX_FILES_IN_PROCESS: usize = 3;
const GENERIC_BINARY_MIME: &str = "application/octet-stream";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum DetectedAttachmentKind {
    Jpeg,
    Png,
    Gif,
    Webp,
    Bmp,
    Tiff,
    Icon,
    Avif,
    Heic,
    Pdf,
    Zip,
    Mp3,
    Aac,
    OggAudio,
    OggVideo,
    Wav,
    Flac,
    Mp4Video,
    Mp4Audio,
    QuickTime,
    Webm,
    Matroska,
    Avi,
    MpegVideo,
    PlainText,
}

impl DetectedAttachmentKind {
    const ALL: [Self; 25] = [
        Self::Jpeg,
        Self::Png,
        Self::Gif,
        Self::Webp,
        Self::Bmp,
        Self::Tiff,
        Self::Icon,
        Self::Avif,
        Self::Heic,
        Self::Pdf,
        Self::Zip,
        Self::Mp3,
        Self::Aac,
        Self::OggAudio,
        Self::OggVideo,
        Self::Wav,
        Self::Flac,
        Self::Mp4Video,
        Self::Mp4Audio,
        Self::QuickTime,
        Self::Webm,
        Self::Matroska,
        Self::Avi,
        Self::MpegVideo,
        Self::PlainText,
    ];

    fn mime_type(self) -> &'static str {
        match self {
            Self::Jpeg => "image/jpeg",
            Self::Png => "image/png",
            Self::Gif => "image/gif",
            Self::Webp => "image/webp",
            Self::Bmp => "image/bmp",
            Self::Tiff => "image/tiff",
            Self::Icon => "image/x-icon",
            Self::Avif => "image/avif",
            Self::Heic => "image/heic",
            Self::Pdf => "application/pdf",
            Self::Zip => "application/zip",
            Self::Mp3 => "audio/mpeg",
            Self::Aac => "audio/aac",
            Self::OggAudio => "audio/ogg",
            Self::OggVideo => "video/ogg",
            Self::Wav => "audio/wav",
            Self::Flac => "audio/flac",
            Self::Mp4Video => "video/mp4",
            Self::Mp4Audio => "audio/mp4",
            Self::QuickTime => "video/quicktime",
            Self::Webm => "video/webm",
            Self::Matroska => "video/x-matroska",
            Self::Avi => "video/x-msvideo",
            Self::MpegVideo => "video/mpeg",
            Self::PlainText => "text/plain",
        }
    }
}

type HmacSha256 = Hmac<Sha256>;

#[derive(Clone)]
struct ClamAvConfig {
    enabled: bool,
    host: String,
    port: u16,
    timeout_ms: u64,
    fail_closed: bool,
}

#[derive(Clone)]
pub struct AttachmentService {
    local_storage_root: PathBuf,
    /// New files go here when configured; files already on the local disk stay readable.
    object_store: Option<ObjectStore>,
    public_base_url: String,
    key_prefix: String,
    url_ttl_secs: u64,
    max_file_bytes: usize,
    max_files_per_request: usize,
    allowed_mime_prefixes: Vec<String>,
    scanner: ClamAvConfig,
    user_quota_bytes: i64,
    total_quota_bytes: Option<i64>,
    in_process: Arc<Semaphore>,
}

#[derive(Debug, Clone)]
pub struct StoredAttachment {
    pub storage_backend: &'static str,
    pub storage_key: String,
    pub original_name: String,
    pub content_type: String,
    pub size_bytes: i64,
    pub sha256: String,
}

#[derive(Debug, Clone)]
pub struct PreparedAttachment {
    pub original_name: String,
    pub content_type: String,
    pub size_bytes: i64,
    pub sha256: String,
    pub timings: UploadTimings,
    /// The file may still say where or with what it was recorded.
    pub metadata_remains: bool,
    bytes: Bytes,
}

/// How long the checks of one upload took, in milliseconds; logged to find slow uploads.
#[derive(Clone, Copy, Debug, Default)]
pub struct UploadTimings {
    /// Size limits and content signature checks.
    pub check_ms: u64,
    /// Metadata removal (JPEG/PNG are decoded and written again).
    pub metadata_ms: u64,
    /// The optional ClamAV scan.
    pub scan_ms: u64,
}

fn elapsed_ms(since: std::time::Instant) -> u64 {
    u64::try_from(since.elapsed().as_millis()).unwrap_or(u64::MAX)
}

/// A local attachment key after its fixed, server-generated layout is verified.
///
/// Local files are intentionally addressed by a UUID rather than an arbitrary
/// path supplied by a record or legacy message payload.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct LocalAttachmentStorageKey {
    year: u16,
    month: u8,
    object_id: Uuid,
}

impl LocalAttachmentStorageKey {
    fn new(year: u16, month: u8, object_id: Uuid) -> Self {
        Self {
            year,
            month,
            object_id,
        }
    }

    fn parse(storage_key: &str, expected_prefix: &str) -> Result<Self, AppError> {
        let segments = parse_storage_key_segments(storage_key)?;
        let prefix_segments = parse_storage_key_segments(expected_prefix)?;

        if segments.len() != prefix_segments.len() + 3 || !segments.starts_with(&prefix_segments) {
            return Err(invalid_storage_key());
        }

        let year_segment = &segments[prefix_segments.len()];
        let month_segment = &segments[prefix_segments.len() + 1];
        let object_id_segment = &segments[prefix_segments.len() + 2];

        if year_segment.len() != 4
            || !year_segment.bytes().all(|byte| byte.is_ascii_digit())
            || month_segment.len() != 2
            || !month_segment.bytes().all(|byte| byte.is_ascii_digit())
        {
            return Err(invalid_storage_key());
        }

        let year = year_segment
            .parse::<u16>()
            .map_err(|_| invalid_storage_key())?;
        let month = month_segment
            .parse::<u8>()
            .map_err(|_| invalid_storage_key())?;
        if !(1..=12).contains(&month) {
            return Err(invalid_storage_key());
        }

        let object_id = Uuid::parse_str(object_id_segment).map_err(|_| invalid_storage_key())?;
        if object_id.to_string() != *object_id_segment {
            return Err(invalid_storage_key());
        }

        Ok(Self {
            year,
            month,
            object_id,
        })
    }

    fn storage_key(self, prefix: &str) -> String {
        format!(
            "{prefix}/{:04}/{:02}/{}",
            self.year, self.month, self.object_id
        )
    }

    fn local_path(self, storage_root: &Path) -> PathBuf {
        storage_root
            .join(format!("{:04}", self.year))
            .join(format!("{:02}", self.month))
            .join(self.object_id.to_string())
    }
}

#[derive(Debug, Serialize)]
pub struct AttachmentResponseItem {
    pub id: Uuid,
    pub url: String,
    #[serde(rename = "type")]
    pub content_type: String,
    pub name: String,
    pub size: i64,
    pub sha256: String,
    /// Set when the place or device details of a picture or video could not be removed, so the
    /// sender can be told before sending it.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub metadata_remains: bool,
}

#[derive(Debug, Clone, sqlx::FromRow)]
pub struct UploadedAttachmentRecord {
    pub id: Uuid,
    pub user_id: Uuid,
    pub storage_backend: String,
    pub storage_key: String,
    pub original_name: String,
    pub content_type: String,
    pub size_bytes: i64,
    pub sha256: String,
}

impl AttachmentService {
    pub async fn from_config(config: &Config) -> Result<Self, AppError> {
        let key_prefix = config.attachments_key_prefix.trim_matches('/').to_string();
        let key_prefix = if key_prefix.is_empty() {
            "attachments".to_string()
        } else {
            key_prefix
        };
        let max_file_bytes = config.attachments_max_file_bytes;
        let max_files_per_request = config.attachments_max_files_per_request;
        let url_ttl_secs = config.attachments_url_ttl_secs.max(60);
        let allowed_mime_prefixes = config
            .attachments_allowed_mime_prefixes
            .iter()
            .map(|v| v.to_ascii_lowercase())
            .collect::<Vec<_>>();

        let scanner = ClamAvConfig {
            enabled: config.attachments_clamav_enabled,
            host: config.attachments_clamav_host.clone(),
            port: config.attachments_clamav_port,
            timeout_ms: config.attachments_clamav_timeout_ms,
            fail_closed: config.attachments_clamav_fail_closed,
        };

        let public_base_url = config
            .attachments_public_base_url
            .clone()
            .or_else(|| config.public_api_url.clone())
            .unwrap_or_else(|| "http://localhost:3001".to_string());
        let service = Self::new_local(
            PathBuf::from(config.attachments_local_dir.clone()),
            key_prefix,
            url_ttl_secs,
            max_file_bytes,
            max_files_per_request,
            allowed_mime_prefixes,
            scanner,
            public_base_url,
        )
        .await?
        .with_quotas(
            config.attachments_user_quota_bytes,
            config.attachments_total_quota_bytes,
        );
        let (endpoint, bucket) = match (
            config.attachments_s3_endpoint.clone(),
            config.attachments_s3_bucket.clone(),
        ) {
            (Some(endpoint), Some(bucket)) => (endpoint, bucket),
            (None, None) => return Ok(service),
            _ => {
                return Err(AppError::Validation(
                    "ATTACHMENTS_S3_ENDPOINT and ATTACHMENTS_S3_BUCKET must be set together".into(),
                ))
            }
        };
        Ok(
            service.with_object_store(ObjectStore::new(ObjectStoreConfig {
                endpoint,
                bucket,
                region: config.attachments_s3_region.clone(),
                access_key: config.attachments_s3_access_key.clone().unwrap_or_default(),
                secret_key: config.attachments_s3_secret_key.clone().unwrap_or_default(),
                virtual_host: config.attachments_s3_virtual_host,
            })?),
        )
    }

    /// Stores new files in `store`.
    pub fn with_object_store(mut self, store: ObjectStore) -> Self {
        self.object_store = Some(store);
        self
    }

    /// Sets the upload storage each account may use and, optionally, all accounts together.
    pub fn with_quotas(mut self, user_quota_bytes: i64, total_quota_bytes: Option<i64>) -> Self {
        self.user_quota_bytes = user_quota_bytes;
        self.total_quota_bytes = total_quota_bytes;
        self
    }

    pub fn user_quota_bytes(&self) -> i64 {
        self.user_quota_bytes
    }

    pub fn total_quota_bytes(&self) -> Option<i64> {
        self.total_quota_bytes
    }

    pub async fn new_local_for_tests(base_dir: PathBuf) -> Result<Self, AppError> {
        Self::new_local(
            base_dir,
            "attachments".to_string(),
            DEFAULT_URL_TTL_SECS,
            5 * 1024 * 1024,
            4,
            vec![
                "image/".to_string(),
                "video/".to_string(),
                "audio/".to_string(),
                "application/pdf".to_string(),
                "text/plain".to_string(),
                "application/zip".to_string(),
                "application/x-zip-compressed".to_string(),
                "application/octet-stream".to_string(),
            ],
            ClamAvConfig {
                enabled: false,
                host: "clamav".to_string(),
                port: 3310,
                timeout_ms: 5000,
                fail_closed: true,
            },
            "http://localhost:3001".to_string(),
        )
        .await
    }

    // Mirrors the configuration fields one to one; a parameter struct would only rename them.
    #[allow(clippy::too_many_arguments)]
    async fn new_local(
        local_dir: PathBuf,
        key_prefix: String,
        url_ttl_secs: u64,
        max_file_bytes: usize,
        max_files_per_request: usize,
        allowed_mime_prefixes: Vec<String>,
        scanner: ClamAvConfig,
        public_base_url: String,
    ) -> Result<Self, AppError> {
        fs::create_dir_all(&local_dir).await.map_err(|e| {
            AppError::Internal(format!("Failed to create attachment directory: {e}"))
        })?;
        let local_dir = fs::canonicalize(&local_dir).await.map_err(|e| {
            AppError::Internal(format!(
                "Failed to resolve attachment storage directory: {e}"
            ))
        })?;
        let normalized_key_prefix = sanitize_storage_key_prefix(&key_prefix);
        let prefix_segments = parse_storage_key_segments(&normalized_key_prefix)?;
        let local_storage_root = prefix_segments
            .iter()
            .fold(local_dir.clone(), |path, segment| path.join(segment));
        fs::create_dir_all(&local_storage_root).await.map_err(|e| {
            AppError::Internal(format!("Failed to create attachment key directory: {e}"))
        })?;
        let local_storage_root = fs::canonicalize(&local_storage_root).await.map_err(|e| {
            AppError::Internal(format!("Failed to resolve attachment key directory: {e}"))
        })?;
        if !local_storage_root.starts_with(&local_dir) {
            return Err(AppError::Validation(
                "Attachment storage root resolves outside storage directory".into(),
            ));
        }

        Ok(Self {
            local_storage_root,
            object_store: None,
            public_base_url: public_base_url.trim_end_matches('/').to_string(),
            key_prefix: normalized_key_prefix,
            url_ttl_secs: url_ttl_secs.max(60),
            max_file_bytes,
            max_files_per_request,
            allowed_mime_prefixes,
            scanner,
            user_quota_bytes: crate::config::DEFAULT_ATTACHMENTS_USER_QUOTA_BYTES,
            total_quota_bytes: None,
            in_process: Arc::new(Semaphore::new(MAX_FILES_IN_PROCESS)),
        })
    }

    pub fn local_storage_dir(&self) -> Option<PathBuf> {
        Some(self.local_storage_root.clone())
    }

    pub fn max_files_per_request(&self) -> usize {
        self.max_files_per_request
    }

    pub fn max_file_bytes(&self) -> usize {
        self.max_file_bytes
    }

    pub fn file_too_large(&self) -> AppError {
        AppError::Validation(format!(
            "Attachment file is too large (max {} MB)",
            self.max_file_bytes / (1024 * 1024)
        ))
    }

    /// Waits for a place among the files being checked and stored.
    pub async fn processing_permit(&self) -> Result<SemaphorePermit<'_>, AppError> {
        self.in_process
            .acquire()
            .await
            .map_err(|_| AppError::ServiceUnavailable)
    }

    pub fn signed_content_url(&self, attachment_id: Uuid, signing_secret: &str) -> String {
        let exp = crate::timestamp::Timestamp::now().timestamp() + self.url_ttl_secs as i64;
        let sig = compute_signature(signing_secret, attachment_id, exp);
        format!(
            "{}/api/attachments/content/{}?exp={}&sig={}",
            self.public_base_url, attachment_id, exp, sig
        )
    }

    /// The address a video or audio player reads the file from.
    pub fn media_url(&self, attachment_id: Uuid, grant: &str) -> String {
        format!(
            "{}/api/attachments/media/{attachment_id}?grant={grant}",
            self.public_base_url
        )
    }

    pub fn verify_signed_content_url(
        &self,
        attachment_id: Uuid,
        exp: i64,
        sig_hex: &str,
        signing_secret: &str,
    ) -> bool {
        if exp < crate::timestamp::Timestamp::now().timestamp() {
            return false;
        }
        verify_signature(signing_secret, attachment_id, exp, sig_hex)
    }

    pub async fn normalize_attachments_for_storage(
        &self,
        db: &sqlx::PgPool,
        owner_id: Uuid,
        attachments: Option<&Value>,
    ) -> Result<Option<Value>, AppError> {
        let Some(raw) = attachments else {
            return Ok(None);
        };
        let arr = raw
            .as_array()
            .ok_or_else(|| AppError::Validation("Attachments must be an array".into()))?;
        if arr.len() > DEFAULT_MAX_ATTACHMENTS_PER_MESSAGE {
            return Err(AppError::Validation(format!(
                "At most {} attachments allowed",
                DEFAULT_MAX_ATTACHMENTS_PER_MESSAGE
            )));
        }

        let mut normalized = Vec::with_capacity(arr.len());
        for (idx, item) in arr.iter().enumerate() {
            let obj = item.as_object().ok_or_else(|| {
                AppError::Validation(format!("Attachment {} must be an object", idx + 1))
            })?;

            let attachment_id = obj
                .get("id")
                .and_then(Value::as_str)
                .and_then(|s| Uuid::parse_str(s).ok());
            let source_url = obj.get("url").and_then(Value::as_str);

            let record = if let Some(id) = attachment_id {
                self.find_attachment_by_id_for_owner(db, id, owner_id)
                    .await?
            } else if let Some(url) = source_url {
                if let Some(id) = parse_attachment_id_from_content_url(url) {
                    self.find_attachment_by_id_for_owner(db, id, owner_id)
                        .await?
                } else if let Some(storage_key) = parse_storage_key_from_legacy_upload_url(url) {
                    self.find_attachment_by_storage_key_for_owner(db, &storage_key, owner_id)
                        .await?
                } else {
                    None
                }
            } else {
                None
            };

            let Some(record) = record else {
                return Err(AppError::Validation(format!(
                    "Attachment {} reference is invalid or unavailable",
                    idx + 1
                )));
            };

            normalized.push(serde_json::json!({
                "id": record.id,
                "name": readable_file_name(&record.original_name),
                "type": record.content_type,
                "size": record.size_bytes,
                "sha256": record.sha256,
            }));
        }

        if normalized.is_empty() {
            Ok(None)
        } else {
            Ok(Some(Value::Array(normalized)))
        }
    }

    pub async fn hydrate_attachments_for_output(
        &self,
        db: &sqlx::PgPool,
        signing_secret: &str,
        attachments: Option<Value>,
    ) -> Result<Option<Value>, AppError> {
        let mut hydrated = self
            .hydrate_attachment_lists_for_output(db, signing_secret, vec![attachments])
            .await?;
        Ok(hydrated.pop().flatten())
    }

    /// Hydrates the stored attachments of many messages, looking up every referenced upload
    /// with one query (plus one for legacy upload URLs) instead of one query per attachment.
    pub async fn hydrate_attachment_lists_for_output(
        &self,
        db: &sqlx::PgPool,
        signing_secret: &str,
        lists: Vec<Option<Value>>,
    ) -> Result<Vec<Option<Value>>, AppError> {
        let mut ids = Vec::new();
        let mut storage_keys = Vec::new();
        for item in lists.iter().flatten().filter_map(Value::as_array).flatten() {
            match item.as_object().map(stored_attachment_ref) {
                Some(StoredAttachmentRef::Id(id)) => ids.push(id),
                Some(StoredAttachmentRef::StorageKey(key)) => storage_keys.push(key),
                _ => {}
            }
        }

        let mut by_id = HashMap::new();
        if !ids.is_empty() {
            let rows = sqlx::query_as::<_, UploadedAttachmentRecord>(
                r#"SELECT id, user_id, storage_backend, storage_key, original_name, content_type, size_bytes, sha256
                   FROM uploaded_attachments
                   WHERE id = ANY($1) AND scan_status = 'clean'"#,
            )
            .bind(&ids)
            .fetch_all(db)
            .await?;
            by_id.extend(rows.into_iter().map(|record| (record.id, record)));
        }
        let mut by_storage_key = HashMap::new();
        if !storage_keys.is_empty() {
            let rows = sqlx::query_as::<_, UploadedAttachmentRecord>(
                r#"SELECT id, user_id, storage_backend, storage_key, original_name, content_type, size_bytes, sha256
                   FROM uploaded_attachments
                   WHERE storage_key = ANY($1) AND scan_status = 'clean'"#,
            )
            .bind(&storage_keys)
            .fetch_all(db)
            .await?;
            by_storage_key.extend(
                rows.into_iter()
                    .map(|record| (record.storage_key.clone(), record)),
            );
        }

        let hydrate_item = |item: &Value| -> Value {
            let record = match item.as_object().map(stored_attachment_ref) {
                Some(StoredAttachmentRef::Id(id)) => by_id.get(&id),
                Some(StoredAttachmentRef::StorageKey(key)) => by_storage_key.get(&key),
                _ => None,
            };
            match record {
                Some(record) => serde_json::json!({
                    "id": record.id,
                    "url": self.signed_content_url(record.id, signing_secret),
                    "type": record.content_type,
                    "name": readable_file_name(&record.original_name),
                    "size": record.size_bytes,
                    "sha256": record.sha256,
                }),
                None => item.clone(),
            }
        };
        Ok(lists
            .into_iter()
            .map(|raw| match raw {
                Some(Value::Array(items)) => {
                    Some(Value::Array(items.iter().map(&hydrate_item).collect()))
                }
                other => other,
            })
            .collect())
    }

    pub async fn get_clean_attachment_by_id(
        &self,
        db: &sqlx::PgPool,
        attachment_id: Uuid,
    ) -> Result<Option<UploadedAttachmentRecord>, AppError> {
        self.find_attachment_by_id(db, attachment_id).await
    }

    pub async fn read_local_attachment_bytes(
        &self,
        storage_key: &str,
    ) -> Result<Vec<u8>, AppError> {
        let storage_key = LocalAttachmentStorageKey::parse(storage_key, &self.key_prefix)?;
        let path = self.resolve_existing_local_path(storage_key).await?;
        fs::read(path)
            .await
            .map_err(|e| AppError::NotFound(format!("Attachment file missing: {e}")))
    }

    pub async fn open_local_attachment_file(
        &self,
        storage_key: &str,
    ) -> Result<fs::File, AppError> {
        let storage_key = LocalAttachmentStorageKey::parse(storage_key, &self.key_prefix)?;
        let path = self.resolve_existing_local_path(storage_key).await?;
        fs::File::open(path)
            .await
            .map_err(|e| AppError::NotFound(format!("Attachment file missing: {e}")))
    }

    /// Reads a stored file from the place its record names.
    pub async fn read_attachment_bytes(
        &self,
        storage_backend: &str,
        storage_key: &str,
    ) -> Result<Vec<u8>, AppError> {
        if storage_backend != "s3" {
            return self.read_local_attachment_bytes(storage_key).await;
        }
        LocalAttachmentStorageKey::parse(storage_key, &self.key_prefix)?;
        let bytes = self
            .required_object_store()?
            .get(storage_key, None)
            .await?
            .bytes()
            .await
            .map_err(|_| AppError::Internal("Object storage read failed".into()))?;
        Ok(bytes.to_vec())
    }

    /// A response body that streams a stored file, or one part of it.
    pub async fn attachment_body(
        &self,
        storage_backend: &str,
        storage_key: &str,
        range: Option<ByteRange>,
    ) -> Result<axum::body::Body, AppError> {
        if storage_backend != "s3" {
            let mut file = self.open_local_attachment_file(storage_key).await?;
            if let Some(range) = range {
                file.seek(SeekFrom::Start(range.start))
                    .await
                    .map_err(|e| AppError::Internal(format!("Attachment read failed: {e}")))?;
                let part = file.take(range.length());
                return Ok(axum::body::Body::from_stream(ReaderStream::new(part)));
            }
            return Ok(axum::body::Body::from_stream(ReaderStream::new(file)));
        }
        LocalAttachmentStorageKey::parse(storage_key, &self.key_prefix)?;
        let response = self
            .required_object_store()?
            .get(storage_key, range)
            .await?;
        Ok(axum::body::Body::from_stream(response.bytes_stream()))
    }

    fn required_object_store(&self) -> Result<&ObjectStore, AppError> {
        self.object_store.as_ref().ok_or_else(|| {
            AppError::Internal("This file is in object storage, which is not configured".into())
        })
    }

    async fn find_attachment_by_id_for_owner(
        &self,
        db: &sqlx::PgPool,
        attachment_id: Uuid,
        owner_id: Uuid,
    ) -> Result<Option<UploadedAttachmentRecord>, AppError> {
        let row = sqlx::query_as::<_, UploadedAttachmentRecord>(
            r#"SELECT id, user_id, storage_backend, storage_key, original_name, content_type,
                      size_bytes, sha256
               FROM uploaded_attachments
               WHERE id = $1 AND user_id = $2 AND scan_status = 'clean'
               LIMIT 1"#,
        )
        .bind(attachment_id)
        .bind(owner_id)
        .fetch_optional(db)
        .await?;
        Ok(row)
    }

    async fn find_attachment_by_storage_key_for_owner(
        &self,
        db: &sqlx::PgPool,
        storage_key: &str,
        owner_id: Uuid,
    ) -> Result<Option<UploadedAttachmentRecord>, AppError> {
        let row = sqlx::query_as::<_, UploadedAttachmentRecord>(
            r#"SELECT id, user_id, storage_backend, storage_key, original_name, content_type,
                      size_bytes, sha256
               FROM uploaded_attachments
               WHERE storage_key = $1 AND user_id = $2 AND scan_status = 'clean'
               LIMIT 1"#,
        )
        .bind(storage_key)
        .bind(owner_id)
        .fetch_optional(db)
        .await?;
        Ok(row)
    }

    async fn find_attachment_by_id(
        &self,
        db: &sqlx::PgPool,
        attachment_id: Uuid,
    ) -> Result<Option<UploadedAttachmentRecord>, AppError> {
        let row = sqlx::query_as::<_, UploadedAttachmentRecord>(
            r#"SELECT id, user_id, storage_backend, storage_key, original_name, content_type,
                      size_bytes, sha256
               FROM uploaded_attachments
               WHERE id = $1 AND scan_status = 'clean'
               LIMIT 1"#,
        )
        .bind(attachment_id)
        .fetch_optional(db)
        .await?;
        Ok(row)
    }

    pub fn validate_upload_file_meta(
        &self,
        content_type: &str,
        size_bytes: usize,
    ) -> Result<(), AppError> {
        if size_bytes == 0 {
            return Err(AppError::Validation("Attachment cannot be empty".into()));
        }
        if size_bytes > self.max_file_bytes {
            return Err(self.file_too_large());
        }

        let declared = normalize_mime_type(content_type);
        if is_active_markup_mime(&declared) {
            return Err(active_markup_refused());
        }
        let normalized = if is_text_file_mime(&declared) {
            "text/plain"
        } else if is_office_mime(&declared) {
            "application/zip"
        } else {
            declared.as_str()
        };
        if !self
            .allowed_mime_prefixes
            .iter()
            .any(|prefix| normalized.starts_with(prefix))
        {
            if declared == GENERIC_BINARY_MIME {
                return Err(unidentified_content());
            }
            return Err(AppError::Validation(format!(
                "Files of type '{declared}' cannot be sent here"
            )));
        }

        Ok(())
    }

    pub async fn scan_file_bytes(&self, bytes: &[u8]) -> Result<(), AppError> {
        if !self.scanner.enabled {
            return Ok(());
        }

        match self.scan_with_clamav(bytes).await {
            Ok(ScanResult::Clean) => Ok(()),
            Ok(ScanResult::Infected(signature)) => {
                // The signature names the scan engine's rule; only operators see it.
                tracing::warn!("Attachment blocked by the malware scanner: {}", signature);
                Err(AppError::AttachmentRefused(
                    "This file did not pass the security scan".into(),
                ))
            }
            Err(err) => {
                tracing::warn!("Attachment malware scan unavailable: {}", err);
                if self.scanner.fail_closed {
                    Err(AppError::ServiceUnavailable)
                } else {
                    Ok(())
                }
            }
        }
    }

    /// Takes the place, the device and the time of the recording out of pictures and videos.
    /// JPEG and PNG are written anew; every other type keeps its picture and sound byte for byte.
    async fn remove_metadata(
        &self,
        content_type: &str,
        source: Bytes,
    ) -> Result<(Bytes, MetadataCleanup), AppError> {
        let Some(format) = image_format_for_metadata_strip(content_type) else {
            if !["image/", "video/", "audio/"]
                .iter()
                .any(|kind| content_type.starts_with(kind))
            {
                return Ok((source, MetadataCleanup::Clean));
            }
            let content_type = content_type.to_string();
            return tokio::task::spawn_blocking(move || clean_in_place(&content_type, source))
                .await
                .map_err(|e| AppError::Internal(format!("Metadata cleanup task failed: {e}")));
        };

        let reencoded = tokio::task::spawn_blocking(move || -> Result<Bytes, String> {
            let mut reader = image::ImageReader::with_format(Cursor::new(&source), format);
            let mut limits = image::Limits::default();
            limits.max_image_width = Some(MAX_SAFE_IMAGE_DIMENSION);
            limits.max_image_height = Some(MAX_SAFE_IMAGE_DIMENSION);
            limits.max_alloc = Some(MAX_SAFE_IMAGE_ALLOC_BYTES);
            reader.limits(limits);
            let image = reader.decode().map_err(|e| format!("decode failed: {e}"))?;
            let mut output = Cursor::new(Vec::<u8>::with_capacity(source.len()));
            image
                .write_to(&mut output, format)
                .map_err(|e| format!("encode failed: {e}"))?;
            Ok(output.into_inner().into())
        })
        .await
        .map_err(|e| AppError::Internal(format!("Image metadata cleanup task failed: {e}")))?;

        let bytes = reencoded.map_err(|e| {
            AppError::Validation(format!(
                "Uploaded image could not be processed safely ({e}). Try a different file."
            ))
        })?;
        Ok((bytes, MetadataCleanup::Clean))
    }

    pub async fn store_file(
        &self,
        original_name: &str,
        content_type: &str,
        bytes: impl Into<Bytes>,
    ) -> Result<StoredAttachment, AppError> {
        let prepared = self
            .prepare_file_for_storage(original_name, content_type, bytes)
            .await?;
        self.store_prepared_file(prepared).await
    }

    pub async fn prepare_file_for_storage(
        &self,
        original_name: &str,
        content_type: &str,
        bytes: impl Into<Bytes>,
    ) -> Result<PreparedAttachment, AppError> {
        let bytes = bytes.into();
        // Before the checks below, which also read the ending of the name.
        let original_name = readable_file_name(original_name);
        let original_name = original_name.as_ref();
        let content_type = known_declared_type(content_type);
        let content_type = content_type.as_str();
        let mut timings = UploadTimings::default();
        let started = std::time::Instant::now();
        self.validate_upload_file_meta(content_type, bytes.len())?;
        let detected_content_type =
            validate_upload_content(original_name, content_type, &bytes)?.to_string();
        self.validate_upload_file_meta(&detected_content_type, bytes.len())?;
        timings.check_ms = elapsed_ms(started);
        let started = std::time::Instant::now();
        let (prepared_bytes, cleanup) = self.remove_metadata(&detected_content_type, bytes).await?;
        timings.metadata_ms = elapsed_ms(started);
        let started = std::time::Instant::now();
        self.validate_upload_file_meta(&detected_content_type, prepared_bytes.len())?;
        let stored_content_type =
            validate_upload_content(original_name, &detected_content_type, &prepared_bytes)?;
        timings.check_ms += elapsed_ms(started);
        let started = std::time::Instant::now();
        self.scan_file_bytes(&prepared_bytes).await?;
        timings.scan_ms = elapsed_ms(started);

        Ok(PreparedAttachment {
            original_name: original_name.to_string(),
            content_type: stored_content_type.to_string(),
            size_bytes: prepared_bytes.len() as i64,
            sha256: hex_encode(&Sha256::digest(&prepared_bytes)),
            timings,
            metadata_remains: cleanup == MetadataCleanup::MayRemain,
            bytes: prepared_bytes,
        })
    }

    /// Stores a file the server has already checked, such as an avatar.
    pub async fn store_generated_file(
        &self,
        name: &str,
        content_type: &str,
        bytes: Vec<u8>,
    ) -> Result<StoredAttachment, AppError> {
        self.store_prepared_file(PreparedAttachment {
            original_name: name.to_string(),
            content_type: content_type.to_string(),
            size_bytes: bytes.len() as i64,
            sha256: hex_encode(&Sha256::digest(&bytes)),
            timings: UploadTimings::default(),
            metadata_remains: false,
            bytes: bytes.into(),
        })
        .await
    }

    pub async fn store_prepared_file(
        &self,
        prepared: PreparedAttachment,
    ) -> Result<StoredAttachment, AppError> {
        let PreparedAttachment {
            original_name,
            content_type,
            size_bytes,
            sha256,
            bytes,
            ..
        } = prepared;

        let now = crate::timestamp::Timestamp::now();
        let storage_key =
            LocalAttachmentStorageKey::new(now.year() as u16, now.month(), Uuid::new_v4());
        let key = storage_key.storage_key(&self.key_prefix);
        if let Some(store) = &self.object_store {
            store.put(&key, bytes, &content_type).await?;
            return Ok(StoredAttachment {
                storage_backend: "s3",
                storage_key: key,
                original_name,
                content_type,
                size_bytes,
                sha256,
            });
        }
        let path = self.resolve_local_path(storage_key);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).await.map_err(|e| {
                AppError::Internal(format!("Failed to prepare local upload directory: {e}"))
            })?;
        }
        write_file_atomically(&path, &bytes).await?;
        Ok(StoredAttachment {
            storage_backend: "local",
            storage_key: key,
            original_name,
            content_type,
            size_bytes,
            sha256,
        })
    }

    /// Removes a file wherever it is; a file that is already gone counts as removed.
    pub async fn delete_file_by_storage_key(&self, storage_key: &str) -> Result<(), AppError> {
        if let Some(store) = &self.object_store {
            store.delete(storage_key).await?;
        }
        self.delete_local_file_by_storage_key(storage_key).await
    }

    async fn delete_local_file_by_storage_key(&self, storage_key: &str) -> Result<(), AppError> {
        let storage_key = LocalAttachmentStorageKey::parse(storage_key, &self.key_prefix)?;
        let path = self.resolve_local_path(storage_key);
        match fs::remove_file(path).await {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(AppError::Internal(format!(
                "Failed to delete local attachment file: {e}"
            ))),
        }
    }

    fn resolve_local_path(&self, storage_key: LocalAttachmentStorageKey) -> PathBuf {
        storage_key.local_path(&self.local_storage_root)
    }

    async fn resolve_existing_local_path(
        &self,
        storage_key: LocalAttachmentStorageKey,
    ) -> Result<PathBuf, AppError> {
        let path = self.resolve_local_path(storage_key);
        let canonical = fs::canonicalize(&path)
            .await
            .map_err(|e| AppError::NotFound(format!("Attachment file missing: {e}")))?;
        if !canonical.starts_with(&self.local_storage_root) {
            return Err(AppError::Validation(
                "Attachment storage key resolves outside storage root".into(),
            ));
        }
        Ok(canonical)
    }

    async fn scan_with_clamav(&self, bytes: &[u8]) -> Result<ScanResult, String> {
        let addr = format!("{}:{}", self.scanner.host, self.scanner.port);
        let mut stream = timeout(
            Duration::from_millis(self.scanner.timeout_ms),
            TcpStream::connect(&addr),
        )
        .await
        .map_err(|_| "ClamAV connect timeout".to_string())?
        .map_err(|e| format!("ClamAV connect failed: {e}"))?;

        timeout(
            Duration::from_millis(self.scanner.timeout_ms),
            stream.write_all(b"zINSTREAM\0"),
        )
        .await
        .map_err(|_| "ClamAV command timeout".to_string())?
        .map_err(|e| format!("ClamAV command write failed: {e}"))?;

        for chunk in bytes.chunks(8192) {
            let len = (chunk.len() as u32).to_be_bytes();
            timeout(
                Duration::from_millis(self.scanner.timeout_ms),
                stream.write_all(&len),
            )
            .await
            .map_err(|_| "ClamAV chunk header timeout".to_string())?
            .map_err(|e| format!("ClamAV chunk header write failed: {e}"))?;
            timeout(
                Duration::from_millis(self.scanner.timeout_ms),
                stream.write_all(chunk),
            )
            .await
            .map_err(|_| "ClamAV chunk write timeout".to_string())?
            .map_err(|e| format!("ClamAV chunk write failed: {e}"))?;
        }

        timeout(
            Duration::from_millis(self.scanner.timeout_ms),
            stream.write_all(&0u32.to_be_bytes()),
        )
        .await
        .map_err(|_| "ClamAV final chunk timeout".to_string())?
        .map_err(|e| format!("ClamAV final chunk write failed: {e}"))?;
        stream
            .flush()
            .await
            .map_err(|e| format!("ClamAV flush failed: {e}"))?;

        let mut response = Vec::with_capacity(128);
        timeout(
            Duration::from_millis(self.scanner.timeout_ms),
            stream.read_to_end(&mut response),
        )
        .await
        .map_err(|_| "ClamAV response timeout".to_string())?
        .map_err(|e| format!("ClamAV response read failed: {e}"))?;

        let text = String::from_utf8_lossy(&response).replace('\0', "");
        let normalized = text.to_ascii_uppercase();
        if normalized.contains("FOUND") {
            let signature = text.trim().to_string();
            return Ok(ScanResult::Infected(signature));
        }
        if normalized.contains("OK") {
            return Ok(ScanResult::Clean);
        }

        Err(format!("Unexpected ClamAV response: {}", text.trim()))
    }
}

async fn write_file_atomically(path: &Path, bytes: &[u8]) -> Result<(), AppError> {
    let temporary_path = path.with_extension(format!("uploading-{}", Uuid::new_v4()));
    let mut temporary_file = match fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&temporary_path)
        .await
    {
        Ok(file) => file,
        Err(error) => {
            let _ = fs::remove_file(&temporary_path).await;
            return Err(AppError::Internal(format!(
                "Failed to create temporary attachment file: {error}"
            )));
        }
    };

    let write_result = async {
        temporary_file.write_all(bytes).await?;
        temporary_file.flush().await?;
        temporary_file.sync_all().await
    }
    .await;
    drop(temporary_file);

    if let Err(error) = write_result {
        let _ = fs::remove_file(&temporary_path).await;
        return Err(AppError::Internal(format!(
            "Failed to write uploaded attachment: {error}"
        )));
    }

    if let Err(error) = fs::rename(&temporary_path, path).await {
        let _ = fs::remove_file(&temporary_path).await;
        return Err(AppError::Internal(format!(
            "Failed to finalize uploaded attachment: {error}"
        )));
    }

    Ok(())
}

fn clean_in_place(content_type: &str, source: Bytes) -> (Bytes, MetadataCleanup) {
    if content_type == "image/webp" {
        return match strip_webp_metadata(&source) {
            Some(cleaned) => (cleaned.into(), MetadataCleanup::Clean),
            None => (source, MetadataCleanup::MayRemain),
        };
    }
    // The upload is the only holder of these bytes, so this normally copies nothing.
    let mut bytes = source
        .try_into_mut()
        .unwrap_or_else(|shared| shared.as_ref().into());
    let cleanup = overwrite_metadata(content_type, &mut bytes);
    (bytes.freeze(), cleanup)
}

/// The declared type, or the one for "undeclared" when nothing here knows it. Browsers invent
/// names for files they do not know, so such a name says no more than none: the content decides.
/// Types that can run code are kept, so that they are refused.
fn known_declared_type(content_type: &str) -> String {
    let declared = normalize_mime_type(content_type);
    let known = is_active_or_executable_mime(&declared)
        || is_text_file_mime(&declared)
        || is_office_mime(&declared)
        || DetectedAttachmentKind::ALL
            .iter()
            .any(|kind| declared_mime_matches_detected(&declared, kind.mime_type()));
    if known {
        declared
    } else {
        GENERIC_BINARY_MIME.to_string()
    }
}

fn validate_upload_content(
    original_name: &str,
    declared_content_type: &str,
    bytes: &[u8],
) -> Result<&'static str, AppError> {
    if has_blocked_executable_extension(original_name) {
        return Err(AppError::Validation(
            "Executable files and installers are not allowed as attachments".into(),
        ));
    }

    let declared = normalize_mime_type(declared_content_type);
    if is_active_or_executable_mime(&declared) || has_executable_signature(bytes) {
        return Err(AppError::Validation(
            "Executable or active attachment content is not allowed".into(),
        ));
    }

    if looks_like_active_markup(bytes) {
        return Err(active_markup_refused());
    }

    let office_mime = office_mime_for_name(original_name);
    let detected_mime = match detect_attachment_kind(bytes) {
        Some(DetectedAttachmentKind::Zip) => {
            office_mime.unwrap_or(DetectedAttachmentKind::Zip.mime_type())
        }
        Some(kind) => kind.mime_type(),
        // Installers use this format too, so only the names of old Office documents pass.
        None if bytes.starts_with(OLE_SIGNATURE) => office_mime.ok_or_else(unidentified_content)?,
        None => return Err(unidentified_content()),
    };

    // Pictures saved from the web often have the ending of another picture type, and browsers name
    // the type after the ending. The real type is the one that is checked, stored and served.
    let both_pictures = declared.starts_with("image/") && detected_mime.starts_with("image/");
    if !both_pictures && !declared_mime_matches_detected(&declared, detected_mime) {
        return Err(AppError::Validation(
            "The content of this file does not match its name. Give it the right ending, or put it in a ZIP file and send that."
                .into(),
        ));
    }

    Ok(detected_mime)
}

const OLE_SIGNATURE: &[u8] = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1";

fn unidentified_content() -> AppError {
    AppError::Validation(
        "This kind of file cannot be sent. Put it in a ZIP file and send that instead.".into(),
    )
}

fn normalize_mime_type(content_type: &str) -> String {
    content_type
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase()
}

/// Files that are plain text whatever a browser calls them (Markdown, CSS, JSON, source code):
/// they pass the same checks and are stored and served as `text/plain`.
fn is_text_file_mime(mime: &str) -> bool {
    if is_active_or_executable_mime(mime) {
        return false;
    }
    mime.starts_with("text/")
        || matches!(
            mime,
            "application/json"
                | "application/ld+json"
                | "application/toml"
                | "application/yaml"
                | "application/x-yaml"
                | "application/sql"
                | "application/x-sql"
                | "application/rtf"
                | "application/x-tex"
                | "application/typescript"
                | "application/x-typescript"
        )
}

/// Office documents, which are ZIP archives (or, before 2007, OLE files): the type served for a
/// name with that extension. Documents with macros stay ordinary archives.
const OFFICE_TYPES: [(&str, &str); 9] = [
    (
        "docx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ),
    (
        "xlsx",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ),
    (
        "pptx",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ),
    ("odt", "application/vnd.oasis.opendocument.text"),
    ("ods", "application/vnd.oasis.opendocument.spreadsheet"),
    ("odp", "application/vnd.oasis.opendocument.presentation"),
    ("doc", "application/msword"),
    ("xls", "application/vnd.ms-excel"),
    ("ppt", "application/vnd.ms-powerpoint"),
];

pub fn is_office_mime(mime: &str) -> bool {
    OFFICE_TYPES.iter().any(|(_, office)| *office == mime)
}

fn office_mime_for_name(name: &str) -> Option<&'static str> {
    let extension = file_extension(name);
    OFFICE_TYPES
        .iter()
        .find(|(candidate, _)| *candidate == extension)
        .map(|(_, mime)| *mime)
}

pub fn file_extension(name: &str) -> String {
    Path::new(name.trim().trim_end_matches([' ', '.']))
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
}

fn declared_mime_matches_detected(declared: &str, detected: &str) -> bool {
    if declared == GENERIC_BINARY_MIME || declared == detected {
        return true;
    }
    // Browsers know a .ts file as an MPEG stream.
    if detected == "text/plain" && (is_text_file_mime(declared) || declared == "video/mp2t") {
        return true;
    }
    if is_office_mime(detected) {
        return is_office_mime(declared)
            || matches!(
                declared,
                "application/zip" | "application/x-zip-compressed" | "application/x-zip"
            );
    }

    matches!(
        (declared, detected),
        ("image/jpg", "image/jpeg")
            | ("image/vnd.microsoft.icon", "image/x-icon")
            | ("image/heif", "image/heic")
            | ("application/x-zip-compressed", "application/zip")
            | ("application/x-zip", "application/zip")
            | ("audio/mp3", "audio/mpeg")
            | ("audio/x-wav", "audio/wav")
            | ("audio/wave", "audio/wav")
            | ("audio/x-flac", "audio/flac")
            | ("audio/x-m4a", "audio/mp4")
            | ("video/x-m4v", "video/mp4")
            | ("video/avi", "video/x-msvideo")
            | ("application/ogg", "audio/ogg")
            | ("application/ogg", "video/ogg")
    )
}

fn has_blocked_executable_extension(original_name: &str) -> bool {
    matches!(
        file_extension(original_name).as_str(),
        "exe"
            | "dll"
            | "com"
            | "scr"
            | "msi"
            | "msp"
            | "msix"
            | "msixbundle"
            | "appx"
            | "appxbundle"
            | "cpl"
            | "sys"
            | "drv"
            | "bat"
            | "cmd"
            | "ps1"
            | "psm1"
            | "vbs"
            | "vbe"
            | "wsf"
            | "wsh"
            | "hta"
            | "reg"
            | "desktop"
            | "command"
            | "app"
            | "dmg"
            | "pkg"
            | "deb"
            | "rpm"
            | "apk"
            | "ipa"
            | "jar"
            | "class"
            | "wasm"
            | "lnk"
    )
}

fn active_markup_refused() -> AppError {
    AppError::Validation(
        "HTML, XML and SVG files cannot be sent, because they can run code. Put them in a ZIP file."
            .into(),
    )
}

fn is_active_markup_mime(content_type: &str) -> bool {
    content_type.ends_with("+xml")
        || matches!(content_type, "text/html" | "text/xml" | "application/xml")
}

fn is_active_or_executable_mime(content_type: &str) -> bool {
    is_active_markup_mime(content_type)
        || matches!(
            content_type,
            "text/javascript"
                | "application/javascript"
                | "application/x-javascript"
                | "application/x-httpd-php"
                | "application/x-msdownload"
                | "application/x-dosexec"
                | "application/vnd.microsoft.portable-executable"
                | "application/x-executable"
                | "application/x-sharedlib"
                | "application/wasm"
                | "application/java-archive"
                | "application/java-vm"
                | "application/vnd.android.package-archive"
                | "application/x-apple-diskimage"
        )
}

fn has_executable_signature(bytes: &[u8]) -> bool {
    bytes.starts_with(b"MZ")
        || bytes.starts_with(b"\x7fELF")
        || bytes.starts_with(&[0xfe, 0xed, 0xfa, 0xce])
        || bytes.starts_with(&[0xce, 0xfa, 0xed, 0xfe])
        || bytes.starts_with(&[0xfe, 0xed, 0xfa, 0xcf])
        || bytes.starts_with(&[0xcf, 0xfa, 0xed, 0xfe])
        || bytes.starts_with(&[0xca, 0xfe, 0xba, 0xbe])
        || bytes.starts_with(&[0xca, 0xfe, 0xba, 0xbf])
        || bytes.starts_with(&[0xbf, 0xba, 0xfe, 0xca])
        || bytes.starts_with(b"dex\n")
        || bytes.starts_with(b"\0asm")
        || strip_utf8_bom_and_ascii_whitespace(bytes).starts_with(b"#!")
}

fn looks_like_active_markup(bytes: &[u8]) -> bool {
    let prefix = strip_utf8_bom_and_ascii_whitespace(bytes);
    let prefix = &prefix[..prefix.len().min(512)];
    let lower = String::from_utf8_lossy(prefix).to_ascii_lowercase();
    lower.starts_with("<svg")
        || lower.starts_with("<?xml")
        || lower.starts_with("<!doctype html")
        || lower.starts_with("<html")
}

fn detect_attachment_kind(bytes: &[u8]) -> Option<DetectedAttachmentKind> {
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        return Some(DetectedAttachmentKind::Jpeg);
    }
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Some(DetectedAttachmentKind::Png);
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return Some(DetectedAttachmentKind::Gif);
    }
    if bytes.len() >= 12 && bytes.starts_with(b"RIFF") {
        return match &bytes[8..12] {
            b"WEBP" => Some(DetectedAttachmentKind::Webp),
            b"WAVE" => Some(DetectedAttachmentKind::Wav),
            b"AVI " => Some(DetectedAttachmentKind::Avi),
            _ => None,
        };
    }
    if bytes.starts_with(b"BM") {
        return Some(DetectedAttachmentKind::Bmp);
    }
    if bytes.starts_with(b"II*\0") || bytes.starts_with(b"MM\0*") {
        return Some(DetectedAttachmentKind::Tiff);
    }
    if bytes.starts_with(&[0, 0, 1, 0]) {
        return Some(DetectedAttachmentKind::Icon);
    }
    if let Some(kind) = detect_iso_base_media_kind(bytes) {
        return Some(kind);
    }

    let trimmed = strip_utf8_bom_and_ascii_whitespace(bytes);
    if trimmed.starts_with(b"%PDF-") {
        return Some(DetectedAttachmentKind::Pdf);
    }
    if bytes.starts_with(b"PK\x03\x04")
        || bytes.starts_with(b"PK\x05\x06")
        || bytes.starts_with(b"PK\x07\x08")
    {
        return Some(DetectedAttachmentKind::Zip);
    }
    if bytes.starts_with(b"ID3")
        || matches!(bytes, [0xff, second, ..] if second & 0xe0 == 0xe0 && second & 0x06 != 0)
    {
        return Some(DetectedAttachmentKind::Mp3);
    }
    if matches!(bytes, [0xff, second, ..] if second & 0xf6 == 0xf0) {
        return Some(DetectedAttachmentKind::Aac);
    }
    if bytes.starts_with(b"fLaC") {
        return Some(DetectedAttachmentKind::Flac);
    }
    if bytes.starts_with(b"OggS") {
        let header = &bytes[..bytes.len().min(128)];
        if contains_bytes(header, b"theora") {
            return Some(DetectedAttachmentKind::OggVideo);
        }
        return Some(DetectedAttachmentKind::OggAudio);
    }
    if bytes.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]) {
        let header = &bytes[..bytes.len().min(4096)];
        if contains_bytes(header, b"webm") {
            return Some(DetectedAttachmentKind::Webm);
        }
        return Some(DetectedAttachmentKind::Matroska);
    }
    if bytes.starts_with(&[0, 0, 1, 0xba]) || bytes.starts_with(&[0, 0, 1, 0xb3]) {
        return Some(DetectedAttachmentKind::MpegVideo);
    }
    if looks_like_plain_text(bytes) {
        return Some(DetectedAttachmentKind::PlainText);
    }

    None
}

fn detect_iso_base_media_kind(bytes: &[u8]) -> Option<DetectedAttachmentKind> {
    if bytes.len() < 12 || &bytes[4..8] != b"ftyp" {
        return None;
    }

    let brands = &bytes[8..bytes.len().min(64)];
    if contains_aligned_brand(brands, &[b"avif", b"avis"]) {
        return Some(DetectedAttachmentKind::Avif);
    }
    if contains_aligned_brand(
        brands,
        &[b"heic", b"heix", b"hevc", b"hevx", b"mif1", b"msf1"],
    ) {
        return Some(DetectedAttachmentKind::Heic);
    }
    if contains_aligned_brand(brands, &[b"M4A ", b"M4B ", b"M4P "]) {
        return Some(DetectedAttachmentKind::Mp4Audio);
    }
    if contains_aligned_brand(brands, &[b"qt  "]) {
        return Some(DetectedAttachmentKind::QuickTime);
    }

    Some(DetectedAttachmentKind::Mp4Video)
}

fn contains_aligned_brand(haystack: &[u8], needles: &[&[u8; 4]]) -> bool {
    haystack
        .as_chunks::<4>()
        .0
        .iter()
        .any(|brand| needles.contains(&brand))
}

fn contains_bytes(haystack: &[u8], needle: &[u8]) -> bool {
    !needle.is_empty()
        && haystack
            .windows(needle.len())
            .any(|window| window == needle)
}

fn strip_utf8_bom_and_ascii_whitespace(mut bytes: &[u8]) -> &[u8] {
    if bytes.starts_with(&[0xef, 0xbb, 0xbf]) {
        bytes = &bytes[3..];
    }
    while matches!(bytes.first(), Some(b' ' | b'\t' | b'\r' | b'\n')) {
        bytes = &bytes[1..];
    }
    bytes
}

fn looks_like_plain_text(bytes: &[u8]) -> bool {
    let Ok(text) = std::str::from_utf8(bytes) else {
        return false;
    };
    text.chars()
        .all(|ch| !ch.is_control() || matches!(ch, '\n' | '\r' | '\t'))
}

fn image_format_for_metadata_strip(content_type: &str) -> Option<image::ImageFormat> {
    let normalized = content_type.trim().to_ascii_lowercase();
    if normalized.starts_with("image/jpeg") || normalized.starts_with("image/jpg") {
        Some(image::ImageFormat::Jpeg)
    } else if normalized.starts_with("image/png") {
        Some(image::ImageFormat::Png)
    } else {
        None
    }
}

enum ScanResult {
    Clean,
    Infected(String),
}

fn hex_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{:02x}", b);
    }
    out
}

/// Validates the attachments JSON before persisting.
/// Rejects unsafe URLs and blocks `data:` URLs to force server-side scanned uploads.
pub fn validate_attachments(attachments: Option<&Value>) -> Result<(), AppError> {
    let Some(att) = attachments else {
        return Ok(());
    };
    let arr = match att.as_array() {
        Some(a) => a,
        None => return Err(AppError::Validation("Attachments must be an array".into())),
    };
    if arr.len() > DEFAULT_MAX_ATTACHMENTS_PER_MESSAGE {
        return Err(AppError::Validation(format!(
            "At most {} attachments allowed",
            DEFAULT_MAX_ATTACHMENTS_PER_MESSAGE
        )));
    }
    for (i, item) in arr.iter().enumerate() {
        let obj = item.as_object().ok_or_else(|| {
            AppError::Validation(format!("Attachment {} must be an object", i + 1))
        })?;
        let url = obj.get("url").and_then(Value::as_str).ok_or_else(|| {
            AppError::Validation(format!("Attachment {} must have a 'url' string", i + 1))
        })?;
        validate_attachment_url(url)
            .map_err(|e| AppError::Validation(format!("Attachment {}: {}", i + 1, e)))?;
    }
    Ok(())
}

fn validate_attachment_url(url: &str) -> Result<(), String> {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return Err("URL cannot be empty".into());
    }
    let lower = trimmed.to_lowercase();

    if lower.starts_with("data:") {
        return Err("data: URLs are not allowed. Upload files via /api/attachments/upload".into());
    }

    if trimmed.len() > MAX_URL_LEN {
        return Err(format!("URL must be at most {} characters", MAX_URL_LEN));
    }
    const BLOCKED_SCHEMES: &[&str] = &["javascript:", "vbscript:", "file:", "blob:", "content:"];
    for scheme in BLOCKED_SCHEMES {
        if lower.starts_with(scheme) {
            return Err("URL scheme not allowed for attachments".into());
        }
    }
    if !lower.starts_with("http://") && !lower.starts_with("https://") {
        return Err("Attachment URL must use https:// or http://".into());
    }
    Ok(())
}

enum StoredAttachmentRef {
    Id(Uuid),
    StorageKey(String),
    Unresolvable,
}

/// How a stored attachment points at its upload: by id, by a content URL carrying the id, or by
/// a legacy `/uploads/` URL carrying the storage key. An id is used even when it does not match.
fn stored_attachment_ref(obj: &serde_json::Map<String, Value>) -> StoredAttachmentRef {
    if let Some(id) = obj
        .get("id")
        .and_then(Value::as_str)
        .and_then(|s| Uuid::parse_str(s).ok())
    {
        return StoredAttachmentRef::Id(id);
    }
    let Some(url) = obj.get("url").and_then(Value::as_str) else {
        return StoredAttachmentRef::Unresolvable;
    };
    if let Some(id) = parse_attachment_id_from_content_url(url) {
        StoredAttachmentRef::Id(id)
    } else if let Some(storage_key) = parse_storage_key_from_legacy_upload_url(url) {
        StoredAttachmentRef::StorageKey(storage_key)
    } else {
        StoredAttachmentRef::Unresolvable
    }
}

fn parse_attachment_id_from_content_url(url: &str) -> Option<Uuid> {
    let marker = "/api/attachments/content/";
    let start = url.find(marker)? + marker.len();
    let rest = &url[start..];
    let id_part = rest
        .split(['?', '#', '/'])
        .next()
        .map(str::trim)
        .filter(|s| !s.is_empty())?;
    Uuid::parse_str(id_part).ok()
}

fn parse_storage_key_from_legacy_upload_url(url: &str) -> Option<String> {
    let marker = "/uploads/";
    let start = url.find(marker)? + marker.len();
    let rest = &url[start..];
    let key = rest
        .split(['?', '#'])
        .next()
        .map(str::trim)
        .filter(|s| !s.is_empty())?;
    if !is_safe_storage_key(key) {
        return None;
    }
    Some(key.to_string())
}

fn sanitize_storage_key_prefix(prefix: &str) -> String {
    let trimmed = prefix.trim_matches('/');
    if trimmed.is_empty() {
        return "attachments".to_string();
    }
    if is_safe_storage_key(trimmed) {
        trimmed.to_string()
    } else {
        "attachments".to_string()
    }
}

fn is_safe_storage_key(storage_key: &str) -> bool {
    parse_storage_key_segments(storage_key).is_ok()
}

fn invalid_storage_key() -> AppError {
    AppError::Validation("Invalid attachment storage key".into())
}

fn parse_storage_key_segments(storage_key: &str) -> Result<Vec<String>, AppError> {
    if storage_key.is_empty()
        || storage_key.len() > 1024
        || storage_key.starts_with('/')
        || storage_key.contains('\\')
        || storage_key.contains(':')
    {
        return Err(invalid_storage_key());
    }

    let mut segments = Vec::new();
    for segment in storage_key.split('/') {
        if segment.is_empty()
            || segment == "."
            || segment == ".."
            || !segment
                .chars()
                .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '.'))
        {
            return Err(invalid_storage_key());
        }
        segments.push(segment.to_string());
    }

    if segments.is_empty() {
        return Err(invalid_storage_key());
    }

    Ok(segments)
}

fn compute_signature(secret: &str, attachment_id: Uuid, exp: i64) -> String {
    let mut mac =
        HmacSha256::new_from_slice(secret.as_bytes()).expect("HMAC accepts keys of any size");
    mac.update(format!("{}:{}", attachment_id, exp).as_bytes());
    let sig = mac.finalize().into_bytes();
    hex_encode(&sig)
}

fn verify_signature(secret: &str, attachment_id: Uuid, exp: i64, sig_hex: &str) -> bool {
    let Ok(sig_bytes) = hex_decode(sig_hex) else {
        return false;
    };
    let mut mac =
        HmacSha256::new_from_slice(secret.as_bytes()).expect("HMAC accepts keys of any size");
    mac.update(format!("{}:{}", attachment_id, exp).as_bytes());
    mac.verify_slice(&sig_bytes).is_ok()
}

fn hex_decode(input: &str) -> Result<Vec<u8>, ()> {
    let bytes = input.as_bytes();
    if bytes.is_empty() || !bytes.len().is_multiple_of(2) {
        return Err(());
    }
    let mut out = Vec::with_capacity(bytes.len() / 2);
    let mut i = 0usize;
    while i < bytes.len() {
        let hi = hex_nibble(bytes[i]).ok_or(())?;
        let lo = hex_nibble(bytes[i + 1]).ok_or(())?;
        out.push((hi << 4) | lo);
        i += 2;
    }
    Ok(out)
}

fn hex_nibble(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(10 + (b - b'a')),
        b'A'..=b'F' => Some(10 + (b - b'A')),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::fs;

    #[test]
    fn allows_https_urls() {
        let v = serde_json::json!([{ "url": "https://example.com/file.png" }]);
        assert!(validate_attachments(Some(&v)).is_ok());
    }

    #[test]
    fn allows_http_urls() {
        let v = serde_json::json!([{ "url": "http://localhost/foo" }]);
        assert!(validate_attachments(Some(&v)).is_ok());
    }

    #[test]
    fn rejects_data_urls() {
        let v = serde_json::json!([{ "url": "data:image/png;base64,iVBORw0KGgo=" }]);
        assert!(validate_attachments(Some(&v)).is_err());
    }

    #[test]
    fn rejects_javascript() {
        let v = serde_json::json!([{ "url": "javascript:alert(1)" }]);
        assert!(validate_attachments(Some(&v)).is_err());
    }

    #[test]
    fn rejects_empty_array_items_without_url() {
        let v = serde_json::json!([{}]);
        assert!(validate_attachments(Some(&v)).is_err());
    }

    #[test]
    fn allows_none() {
        assert!(validate_attachments(None).is_ok());
    }

    #[test]
    fn storage_key_validation_rejects_path_escape_inputs() {
        for key in [
            "",
            "/attachments/2026/05/file",
            "attachments/../secret",
            "attachments//file",
            "attachments\\file",
            "C:/attachments/file",
            "attachments/%2e%2e/file",
        ] {
            assert!(
                parse_storage_key_segments(key).is_err(),
                "{key} should fail"
            );
        }

        assert!(parse_storage_key_segments("attachments/2026/05/file-01_abc.png").is_ok());
    }

    #[test]
    fn local_storage_key_requires_the_configured_uuid_layout() {
        let object_id = Uuid::new_v4();
        let valid = format!("attachments/2026/05/{object_id}");
        let parsed = LocalAttachmentStorageKey::parse(&valid, "attachments")
            .expect("generated key should parse");
        assert_eq!(parsed.storage_key("attachments"), valid);

        let nested_prefix = format!("community/media/2026/05/{object_id}");
        assert!(LocalAttachmentStorageKey::parse(&nested_prefix, "community/media").is_ok());

        for key in [
            format!("other-prefix/2026/05/{object_id}"),
            format!("attachments/2026/13/{object_id}"),
            format!("attachments/26/05/{object_id}"),
            "attachments/2026/05/not-a-uuid".to_string(),
            format!(
                "attachments/2026/05/{}",
                object_id.to_string().to_uppercase()
            ),
        ] {
            assert!(
                LocalAttachmentStorageKey::parse(&key, "attachments").is_err(),
                "{key} should fail"
            );
        }
    }

    #[tokio::test]
    async fn infected_upload_error_does_not_name_the_scanner_signature() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind fake scanner");
        let port = listener.local_addr().expect("addr").port();
        let payload = b"not really a virus";
        // zINSTREAM\0, one length-prefixed chunk, then the zero-length end marker.
        let expected_len = 10 + 4 + payload.len() + 4;
        let scanner = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.expect("accept");
            let mut received = Vec::new();
            let mut buffer = [0u8; 256];
            while received.len() < expected_len {
                let read = socket.read(&mut buffer).await.expect("read");
                if read == 0 {
                    break;
                }
                received.extend_from_slice(&buffer[..read]);
            }
            socket
                .write_all(b"stream: Eicar-Test-Signature FOUND\0")
                .await
                .expect("write");
            socket.shutdown().await.expect("shutdown");
        });

        let test_root = std::env::temp_dir().join(format!("voxpery-att-test-{}", Uuid::new_v4()));
        let mut service = AttachmentService::new_local_for_tests(test_root.clone())
            .await
            .expect("service");
        service.scanner = ClamAvConfig {
            enabled: true,
            host: "127.0.0.1".to_string(),
            port,
            timeout_ms: 2_000,
            fail_closed: true,
        };

        let error = service
            .scan_file_bytes(payload)
            .await
            .expect_err("an infected file is refused");
        scanner.await.expect("fake scanner");
        match error {
            AppError::AttachmentRefused(message) => {
                assert_eq!(message, "This file did not pass the security scan");
            }
            other => panic!("unexpected error: {other:?}"),
        }
        let _ = fs::remove_dir_all(test_root).await;
    }

    #[tokio::test]
    async fn local_read_and_open_reject_traversal_keys() {
        let test_root = std::env::temp_dir().join(format!("voxpery-att-test-{}", Uuid::new_v4()));
        let service = AttachmentService::new_local_for_tests(test_root.clone())
            .await
            .expect("service");

        for key in ["../secret", "attachments/2026/05/../../secret"] {
            assert!(matches!(
                service.read_local_attachment_bytes(key).await,
                Err(AppError::Validation(_))
            ));
            assert!(matches!(
                service.open_local_attachment_file(key).await,
                Err(AppError::Validation(_))
            ));
        }

        fs::remove_dir_all(test_root).await.expect("cleanup");
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn local_read_and_open_reject_symlink_escape() {
        use std::os::unix::fs::symlink;

        let test_base = std::env::temp_dir().join(format!("voxpery-att-test-{}", Uuid::new_v4()));
        let test_root = test_base.join("storage");
        let outside_file = test_base.join("outside.txt");
        let service = AttachmentService::new_local_for_tests(test_root)
            .await
            .expect("service");
        fs::write(&outside_file, b"outside")
            .await
            .expect("outside file");

        let storage_key = format!("attachments/2026/08/{}", Uuid::new_v4());
        let parsed_key = LocalAttachmentStorageKey::parse(&storage_key, "attachments")
            .expect("generated storage key");
        let linked_path = service.resolve_local_path(parsed_key);
        fs::create_dir_all(linked_path.parent().expect("storage parent"))
            .await
            .expect("storage parent");
        symlink(&outside_file, &linked_path).expect("outside symlink");

        assert!(matches!(
            service.read_local_attachment_bytes(&storage_key).await,
            Err(AppError::Validation(_))
        ));
        assert!(matches!(
            service.open_local_attachment_file(&storage_key).await,
            Err(AppError::Validation(_))
        ));

        fs::remove_dir_all(test_base).await.expect("cleanup");
    }

    #[tokio::test]
    async fn upload_meta_allows_windows_zip_mime_but_rejects_executables() {
        let test_root = std::env::temp_dir().join(format!("voxpery-att-test-{}", Uuid::new_v4()));
        let service = AttachmentService::new_local_for_tests(test_root.clone())
            .await
            .expect("service");

        assert!(service
            .validate_upload_file_meta("application/x-zip-compressed", 1024)
            .is_ok());
        assert!(service
            .validate_upload_file_meta("application/x-msdownload", 1024)
            .is_err());

        fs::remove_dir_all(test_root).await.expect("cleanup");
    }

    #[test]
    fn upload_content_uses_magic_bytes_and_canonical_mime() {
        let png = b"\x89PNG\r\n\x1a\nrest";
        assert_eq!(
            validate_upload_content("image.png", GENERIC_BINARY_MIME, png).unwrap(),
            "image/png"
        );

        let zip = b"PK\x03\x04archive";
        assert_eq!(
            validate_upload_content("archive.zip", "application/x-zip-compressed", zip).unwrap(),
            "application/zip"
        );

        assert_eq!(
            validate_upload_content("notes.txt", "text/plain; charset=utf-8", b"safe notes")
                .unwrap(),
            "text/plain"
        );
    }

    #[test]
    fn markdown_uploads_are_stored_as_plain_text() {
        for declared in [
            "text/markdown",
            "text/markdown; charset=utf-8",
            "text/x-markdown",
        ] {
            assert_eq!(
                validate_upload_content("notes.md", declared, b"# Notes\n\n- one\n").unwrap(),
                "text/plain"
            );
        }
        assert_eq!(
            validate_upload_content(
                "readme.md",
                "text/markdown",
                b"<h1 align=\"center\">Hi</h1>"
            )
            .unwrap(),
            "text/plain"
        );
    }

    #[test]
    fn office_documents_and_text_files_are_accepted_under_the_names_browsers_give_them() {
        let zip = b"PK\x03\x04[Content_Types].xml";
        let docx = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
        for declared in [docx, "application/zip", GENERIC_BINARY_MIME] {
            assert_eq!(
                validate_upload_content("report.DOCX", declared, zip).unwrap(),
                docx
            );
        }
        let old = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1rest";
        assert_eq!(
            validate_upload_content("old.xls", "application/vnd.ms-excel", old).unwrap(),
            "application/vnd.ms-excel"
        );
        assert!(validate_upload_content("setup.dat", GENERIC_BINARY_MIME, old).is_err());

        for (name, declared) in [
            ("theme.css", "text/css"),
            ("data.json", "application/json"),
            ("main.ts", "video/mp2t"),
            ("main.rs", GENERIC_BINARY_MIME),
        ] {
            assert_eq!(
                validate_upload_content(name, declared, b"a { b: c }").unwrap(),
                "text/plain",
                "{name}"
            );
        }
        for declared in ["text/html", "image/svg+xml", "text/css"] {
            assert!(validate_upload_content("page", declared, b"<!doctype html>").is_err());
        }
    }

    #[test]
    fn markdown_type_does_not_excuse_active_or_binary_content() {
        let png = b"\x89PNG\r\n\x1a\nrest";
        assert!(validate_upload_content("fake.md", "text/markdown", png).is_err());
        assert!(
            validate_upload_content("page.md", "text/markdown", b"<!doctype html><script>")
                .is_err()
        );
        assert!(validate_upload_content("run.ps1", "text/markdown", b"# not markdown").is_err());
    }

    #[test]
    fn a_picture_with_the_ending_of_another_picture_type_keeps_its_real_type() {
        let png = b"\x89PNG\r\n\x1a\nrest";
        for (name, declared) in [("photo.jpg", "image/jpeg"), ("photo.webp", "image/webp")] {
            assert_eq!(
                validate_upload_content(name, declared, png).unwrap(),
                "image/png"
            );
        }
        // SVG is a document that can run scripts, not one of these pictures.
        assert!(validate_upload_content("photo.svg", "image/svg+xml", png).is_err());
    }

    #[test]
    fn upload_content_rejects_mime_spoofing_and_unknown_binary() {
        let png = b"\x89PNG\r\n\x1a\nrest";
        assert!(validate_upload_content("fake.pdf", "application/pdf", png).is_err());
        assert!(validate_upload_content("fake.mp4", "video/mp4", png).is_err());
        assert!(validate_upload_content("fake.jpg", "image/jpeg", b"%PDF-1.7").is_err());
        assert!(
            validate_upload_content("unknown.bin", GENERIC_BINARY_MIME, &[0, 159, 146, 150])
                .is_err()
        );
    }

    #[tokio::test]
    async fn a_type_nobody_knows_counts_as_undeclared() {
        let root = std::env::temp_dir().join(format!("voxpery-att-test-{}", Uuid::new_v4()));
        let service = AttachmentService::new_local_for_tests(root.clone())
            .await
            .expect("service");
        let send = async |name: &str, declared: &str, content: &'static [u8]| {
            service
                .prepare_file_for_storage(name, declared, content)
                .await
                .map(|file| file.content_type)
                .map_err(|error| error.to_string())
        };

        let water = b"3\nwater\nO 0 0 0\nH 0 0 1\nH 0 1 0\n";
        assert_eq!(
            send("water.xyz", "chemical/x-xyz", water).await.unwrap(),
            "text/plain"
        );
        assert_eq!(
            send("photo.dng", "image/x-adobe-dng", b"PK\x03\x04archive")
                .await
                .unwrap(),
            "application/zip"
        );
        for (name, declared) in [("part.stl", "model/stl"), ("a.ttf", "font/ttf")] {
            let refusal = send(name, declared, &[0, 1, 0, 0, 200]).await.unwrap_err();
            assert!(refusal.contains("ZIP"), "{refusal}");
        }

        // What can run code stays out, whatever it is called.
        for (name, declared, content) in [
            ("a.xyz", "chemical/x-xyz", b"<svg></svg>".as_slice()),
            ("a.xyz", "chemical/x-xyz", b"MZprogram"),
            ("a.exe", "chemical/x-xyz", water),
            ("a", "application/x-msdownload", water),
            ("a", "application/atom+xml", water),
        ] {
            assert!(
                send(name, declared, content).await.is_err(),
                "{name} {declared}"
            );
        }
        fs::remove_dir_all(root).await.expect("cleanup");
    }

    #[test]
    fn upload_content_rejects_executables_and_active_markup() {
        assert!(validate_upload_content(
            "payload.bin",
            GENERIC_BINARY_MIME,
            b"MZfake-portable-executable"
        )
        .is_err());
        assert!(validate_upload_content(
            "renamed.txt",
            "text/plain",
            b"<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>"
        )
        .is_err());
        assert!(validate_upload_content(
            "renamed.zip.ExE. ",
            GENERIC_BINARY_MIME,
            b"PK\x03\x04archive"
        )
        .is_err());
        assert!(
            validate_upload_content("startup.ps1", "text/plain", b"Write-Host 'payload'").is_err()
        );
    }

    #[test]
    fn upload_content_detects_common_audio_and_video_containers() {
        let wav = b"RIFF\x10\0\0\0WAVEfmt ";
        assert_eq!(
            validate_upload_content("clip.wav", "audio/x-wav", wav).unwrap(),
            "audio/wav"
        );

        let mp4 = b"\0\0\0\x18ftypisom\0\0\0\0isom";
        assert_eq!(
            validate_upload_content("clip.mp4", "video/mp4", mp4).unwrap(),
            "video/mp4"
        );
    }

    #[tokio::test]
    async fn prepare_png_decodes_reencodes_and_keeps_canonical_mime() {
        let test_root = std::env::temp_dir().join(format!("voxpery-att-test-{}", Uuid::new_v4()));
        let service = AttachmentService::new_local_for_tests(test_root.clone())
            .await
            .expect("service");
        let image = image::DynamicImage::new_rgba8(1, 1);
        let mut source = Cursor::new(Vec::new());
        image
            .write_to(&mut source, image::ImageFormat::Png)
            .expect("encode source png");

        let prepared = service
            .prepare_file_for_storage("pixel.png", GENERIC_BINARY_MIME, source.into_inner())
            .await
            .expect("prepare png");

        assert_eq!(prepared.content_type, "image/png");
        assert!(prepared.size_bytes > 0);
        fs::remove_dir_all(test_root).await.expect("cleanup");
    }

    #[tokio::test]
    async fn store_file_uses_uuid_storage_key_not_original_filename() {
        let test_root = std::env::temp_dir().join(format!("voxpery-att-test-{}", Uuid::new_v4()));
        let service = AttachmentService::new_local_for_tests(test_root.clone())
            .await
            .expect("service");

        let stored = service
            .store_file(
                "../../very-unsafe-name.png",
                "application/octet-stream",
                b"hello".as_slice(),
            )
            .await
            .expect("store_file");

        assert!(stored.storage_key.starts_with("attachments/"));
        assert!(!stored.storage_key.contains("unsafe-name"));
        let object_id = stored
            .storage_key
            .split('/')
            .next_back()
            .expect("last storage key segment");
        assert!(Uuid::parse_str(object_id).is_ok());
        let parsed_key = LocalAttachmentStorageKey::parse(&stored.storage_key, "attachments")
            .expect("stored key");
        let stored_path = service.resolve_local_path(parsed_key);
        assert_eq!(
            fs::read(&stored_path).await.expect("stored bytes"),
            b"hello"
        );
        let mut sibling_entries = fs::read_dir(stored_path.parent().expect("storage parent"))
            .await
            .expect("storage directory");
        while let Some(entry) = sibling_entries.next_entry().await.expect("storage entry") {
            assert!(
                !entry.file_name().to_string_lossy().contains(".uploading-"),
                "successful writes must not leave temporary files"
            );
        }

        fs::remove_dir_all(test_root).await.expect("cleanup");
    }

    #[tokio::test]
    async fn atomic_write_removes_temporary_file_when_finalize_fails() {
        let test_root = std::env::temp_dir().join(format!("voxpery-att-test-{}", Uuid::new_v4()));
        fs::create_dir_all(&test_root).await.expect("test root");
        let target_path = test_root.join("existing-directory");
        fs::create_dir(&target_path)
            .await
            .expect("conflicting target");

        let error = write_file_atomically(&target_path, b"temporary payload")
            .await
            .expect_err("renaming a file over a directory must fail");
        assert!(error.to_string().contains("Failed to finalize"));

        let mut entries = fs::read_dir(&test_root).await.expect("test root entries");
        while let Some(entry) = entries.next_entry().await.expect("test root entry") {
            assert!(
                !entry.file_name().to_string_lossy().contains(".uploading-"),
                "failed finalization must remove temporary files"
            );
        }

        fs::remove_dir_all(test_root).await.expect("cleanup");
    }
}
