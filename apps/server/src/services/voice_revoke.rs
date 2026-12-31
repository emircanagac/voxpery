use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use jsonwebtoken::{encode, EncodingKey, Header};
use redis::AsyncCommands;
use reqwest::StatusCode;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::services::redact::ShortId;
use crate::{
    errors::AppError,
    services::{permissions::ServerPermissionSnapshot, voice_moderation::ServerVoiceModeration},
    ws::{self, access::can_join_voice_channel, WsEvent},
    AppState,
};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct LivekitAdminVideoGrant {
    room: String,
    room_admin: bool,
    /// LiveKit requires `roomCreate` for DeleteRoom; only room-closing tokens carry it.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    room_create: bool,
}

#[derive(Debug, Serialize)]
struct LivekitAdminClaims {
    iss: String,
    sub: String,
    nbf: usize,
    exp: usize,
    video: LivekitAdminVideoGrant,
}

#[derive(Debug, Serialize)]
struct RemoveParticipantRequest<'a> {
    room: &'a str,
    identity: &'a str,
}

#[derive(Debug, Serialize)]
struct UpdateParticipantRequest<'a> {
    room: &'a str,
    identity: &'a str,
    permission: LivekitParticipantPermission,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct LivekitParticipantPermission {
    can_publish: bool,
    can_subscribe: bool,
    can_publish_data: bool,
}

/// Matches the token grant (`livekit_video_grant`): Voxpery sends no LiveKit data messages, so a
/// permission update never turns data publishing on.
fn livekit_participant_permission(
    moderation: ServerVoiceModeration,
) -> LivekitParticipantPermission {
    LivekitParticipantPermission {
        can_publish: moderation.can_publish(),
        can_subscribe: moderation.can_subscribe(),
        can_publish_data: false,
    }
}

#[derive(Debug, Serialize)]
struct ListParticipantsRequest<'a> {
    room: &'a str,
}

#[derive(Debug, Serialize)]
struct DeleteRoomRequest<'a> {
    room: &'a str,
}

/// Waits between retries of a LiveKit removal that failed. Voxpery has already dropped the
/// voice session locally; the retries make sure the media connection is cut as well.
const LIVEKIT_RETRY_DELAYS: [Duration; 5] = [
    Duration::from_secs(1),
    Duration::from_secs(5),
    Duration::from_secs(15),
    Duration::from_secs(30),
    Duration::from_secs(60),
];

#[derive(Debug, Deserialize)]
struct ListParticipantsResponse {
    #[serde(default)]
    participants: Vec<LivekitParticipantInfo>,
}

#[derive(Debug, Deserialize)]
struct LivekitParticipantInfo {
    sid: String,
    identity: String,
}

async fn server_id_for_channel_from_state(state: &Arc<AppState>, channel_id: Uuid) -> Option<Uuid> {
    sqlx::query_scalar::<_, Uuid>("SELECT server_id FROM channels WHERE id = $1")
        .bind(channel_id)
        .fetch_optional(&state.db)
        .await
        .ok()
        .flatten()
}

fn cleanup_voice_channel_active_since_if_empty(state: &Arc<AppState>, channel_id: Uuid) {
    let still_has_participants = state
        .voice_sessions
        .iter()
        .any(|entry| *entry.value() == channel_id);
    if !still_has_participants {
        state.voice_channel_active_since_ms.remove(&channel_id);
    }
}

fn voice_control_event_from_state(
    user_id: Uuid,
    server_id: Option<Uuid>,
    channel_id: Uuid,
    state: (bool, bool, bool, bool, bool, bool),
) -> WsEvent {
    WsEvent::VoiceControlUpdate {
        user_id,
        server_id,
        channel_id: Some(channel_id),
        muted: state.0,
        deafened: state.1,
        server_muted: state.2,
        server_deafened: state.3,
        screen_sharing: state.4,
        camera_on: state.5,
    }
}

/// A server whose channels are being deleted, as it was before the deletion. Afterwards the
/// database can no longer tell who may see that people left those channels.
pub struct DeletedVoiceScope {
    server_id: Uuid,
    permissions: Arc<ServerPermissionSnapshot>,
}

impl DeletedVoiceScope {
    /// Must be called before the channels are deleted.
    pub async fn load(state: &AppState, server_id: Uuid) -> Result<Self, AppError> {
        Ok(Self {
            server_id,
            permissions: Arc::new(
                ServerPermissionSnapshot::load(&state.db, server_id, None).await?,
            ),
        })
    }
}

pub(crate) async fn clear_local_voice_session(
    state: &Arc<AppState>,
    user_id: Uuid,
    channel_id: Uuid,
    reason: &str,
) {
    end_local_voice_session(state, user_id, channel_id, reason, None).await;
}

async fn end_local_voice_session(
    state: &Arc<AppState>,
    user_id: Uuid,
    channel_id: Uuid,
    reason: &str,
    deleted: Option<&DeletedVoiceScope>,
) {
    let removed = state
        .voice_sessions
        .remove_if(&user_id, |_, active_channel_id| {
            *active_channel_id == channel_id
        })
        .is_some();
    if !removed {
        return;
    }

    state.voice_participant_sids.remove(&user_id);
    state.voice_session_connections.remove(&user_id);
    clear_voice_claim(state, user_id, channel_id).await;
    ws::viewers::forget_user(state, user_id);
    let server_id = match deleted {
        Some(scope) => Some(scope.server_id),
        None => server_id_for_channel_from_state(state, channel_id).await,
    };
    let _ = state.voice_controls.remove(&user_id);
    cleanup_voice_channel_active_since_if_empty(state, channel_id);

    tracing::info!(
        "Revoked local voice session for user {} in channel {} ({})",
        ShortId(user_id),
        channel_id,
        reason
    );

    let left = WsEvent::VoiceStateUpdate {
        channel_id: None,
        user_id,
        server_id,
        channel_active_since_ms: None,
        previous_channel_id: Some(channel_id),
    };
    let controls = voice_control_event_from_state(
        user_id,
        server_id,
        channel_id,
        (false, false, false, false, false, false),
    );
    for event in [left, controls] {
        match deleted {
            Some(scope) => {
                ws::publish_deleted_channel_event(state, event, scope.permissions.clone()).await
            }
            None => ws::publish_event(state, event).await,
        }
    }
}

fn livekit_http_base_url(ws_url: &str) -> Option<String> {
    let trimmed = ws_url.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return None;
    }
    if let Some(rest) = trimmed.strip_prefix("wss://") {
        return Some(format!("https://{rest}"));
    }
    if let Some(rest) = trimmed.strip_prefix("ws://") {
        return Some(format!("http://{rest}"));
    }
    if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
        return Some(trimmed.to_string());
    }
    None
}

fn sign_livekit_admin_token(
    api_key: &str,
    api_secret: &str,
    room: &str,
    room_create: bool,
) -> Result<String, AppError> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or(Duration::from_secs(0))
        .as_secs() as usize;
    let key = EncodingKey::from_secret(api_secret.as_bytes())
        .map_err(|e| AppError::Internal(format!("Failed to sign LiveKit admin token: {e}")))?;
    let token = encode(
        &Header::default(),
        &LivekitAdminClaims {
            iss: api_key.to_string(),
            sub: "voxpery-server".to_string(),
            nbf: now,
            exp: now + 60,
            video: LivekitAdminVideoGrant {
                room: room.to_string(),
                room_admin: true,
                room_create,
            },
        },
        &key,
    )
    .map_err(|e| AppError::Internal(format!("Failed to sign LiveKit admin token: {e}")))?;
    Ok(token)
}

/// Runs `attempt` again in the background after a failed LiveKit call, until it succeeds or
/// the retry delays run out. Voice not being configured is not a failure.
fn retry_livekit_in_background<F, Fut>(description: String, attempt: F)
where
    F: Fn() -> Fut + Send + 'static,
    Fut: std::future::Future<Output = Result<(), AppError>> + Send + 'static,
{
    tokio::spawn(async move {
        for delay in LIVEKIT_RETRY_DELAYS {
            tokio::time::sleep(delay).await;
            crate::services::metrics::record_livekit_retry();
            match attempt().await {
                Ok(()) | Err(AppError::FeatureDisabled(_)) => return,
                Err(error) => tracing::warn!("Retrying {} failed: {}", description, error),
            }
        }
        crate::services::metrics::record_livekit_retries_exhausted();
        tracing::error!(
            "Giving up on {} after {} retries",
            description,
            LIVEKIT_RETRY_DELAYS.len()
        );
    });
}

/// Removes a participant from a LiveKit room; a failed request is retried in the background.
pub(crate) async fn remove_livekit_participant(
    state: &Arc<AppState>,
    channel_id: Uuid,
    user_id: Uuid,
    reason: &str,
) {
    match remove_livekit_participant_checked(state, channel_id, user_id, reason).await {
        Ok(()) | Err(AppError::FeatureDisabled(_)) => {}
        Err(e) => {
            tracing::warn!(
                "LiveKit participant revoke failed for user {} room {}: {}",
                ShortId(user_id),
                channel_id,
                e
            );
            let state = state.clone();
            let reason = reason.to_string();
            retry_livekit_in_background(
                format!("LiveKit participant revoke for user {user_id} room {channel_id}"),
                move || {
                    let state = state.clone();
                    let reason = reason.clone();
                    async move {
                        remove_livekit_participant_checked(&state, channel_id, user_id, &reason)
                            .await
                    }
                },
            );
        }
    }
}

/// How long to wait after an explicit voice leave before removing the LiveKit participant.
/// Leaving normally disconnects LiveKit too; this covers a closed tab or browser whose LiveKit
/// leave never arrived, which LiveKit would otherwise only notice after its own timeout.
pub(crate) const DEPARTED_VOICE_LEAVE_DELAY: Duration = Duration::from_millis(1500);
/// How long the voice session of a dropped WebSocket survives before the user is shown as gone
/// and their LiveKit participant is removed. A client that reconnects and rejoins the same
/// channel within it keeps the call, and nobody sees it leave and come back.
pub(crate) const VOICE_RECONNECT_GRACE: Duration = Duration::from_secs(10);
/// After the grace, a dropped connection's voice session goes on while its LiveKit participant
/// is still in the room (a phone browser in the background keeps the call but often loses the
/// WebSocket). It is checked again this often: against LiveKit, the session the connection was
/// opened with, and channel access.
pub(crate) const VOICE_DETACHED_CHECK_INTERVAL: Duration = Duration::from_secs(30);
/// The longest a voice session goes on without a WebSocket.
pub(crate) const VOICE_DETACHED_MAX: Duration = Duration::from_secs(60 * 60);
/// Failed LiveKit lookups in a row after which a detached voice session ends.
pub(crate) const VOICE_DETACHED_MAX_LOOKUP_FAILURES: u8 = 3;
/// How long a LiveKit participant may exist before its client reports the join over the
/// WebSocket. The client connects to LiveKit first and publishes the microphone before it
/// sends `JoinVoice`.
pub(crate) const VOICE_JOIN_CLAIM_WINDOW: Duration = Duration::from_secs(30);
/// Lets another backend instance see a join reported to this one, also when LiveKit reconnects
/// the participant later in the call (voice sessions are process-local; see docs/DEPLOYMENT.md).
/// Leaving clears it; the expiry only covers an instance that stopped without doing so.
const VOICE_JOIN_CLAIM_TTL_SECS: u64 = 60 * 60;

fn voice_join_claim_key(user_id: Uuid, channel_id: Uuid) -> String {
    format!("voice:join_claim:{user_id}:{channel_id}")
}

/// Whoever returns to the same channel within this time never really left, as far as the others
/// are told: a connection that dropped, or a short way out and back.
const VOICE_RETURN_WINDOW_SECS: u64 = 5 * 60;

fn voice_left_key(user_id: Uuid, channel_id: Uuid) -> String {
    format!("voice:left:{user_id}:{channel_id}")
}

/// Records that the user reported this voice join, and says whether they arrived: `false` for
/// someone who was in the channel until just now. Best effort, like the check that reads it.
pub async fn record_voice_claim(state: &AppState, user_id: Uuid, channel_id: Uuid) -> bool {
    let result: Result<(bool, bool), redis::RedisError> = async {
        let mut conn = state.redis.connection().await?;
        redis::pipe()
            .atomic()
            .exists(voice_join_claim_key(user_id, channel_id))
            .exists(voice_left_key(user_id, channel_id))
            .set_ex(
                voice_join_claim_key(user_id, channel_id),
                1,
                VOICE_JOIN_CLAIM_TTL_SECS,
            )
            .ignore()
            .query_async(&mut conn)
            .await
    }
    .await;
    match result {
        Ok((still_there, just_left)) => !still_there && !just_left,
        Err(error) => {
            tracing::warn!("Voice join claim could not be recorded: {}", error);
            false
        }
    }
}

pub async fn clear_voice_claim(state: &AppState, user_id: Uuid, channel_id: Uuid) {
    let result: Result<(), redis::RedisError> = async {
        let mut conn = state.redis.connection().await?;
        redis::pipe()
            .atomic()
            .del(voice_join_claim_key(user_id, channel_id))
            .set_ex(
                voice_left_key(user_id, channel_id),
                1,
                VOICE_RETURN_WINDOW_SECS,
            )
            .ignore()
            .query_async(&mut conn)
            .await
    }
    .await;
    if let Err(error) = result {
        tracing::warn!("Voice join claim could not be cleared: {}", error);
    }
}

/// How long a moderator's removal holds against a client that comes back from a network outage
/// without having heard of it. LiveKit reconnects for less than a minute and its join token is
/// valid for five.
const VOICE_REMOVAL_HOLD_SECS: u64 = 5 * 60;

fn voice_removed_key(user_id: Uuid, channel_id: Uuid) -> String {
    format!("voice:removed:{user_id}:{channel_id}")
}

/// Records that a moderator removed the user from this call. Best effort.
pub async fn hold_voice_removal(state: &AppState, user_id: Uuid, channel_id: Uuid) {
    let result: Result<(), redis::RedisError> = async {
        let mut conn = state.redis.connection().await?;
        conn.set_ex(
            voice_removed_key(user_id, channel_id),
            1,
            VOICE_REMOVAL_HOLD_SECS,
        )
        .await
    }
    .await;
    if let Err(error) = result {
        tracing::warn!("Voice removal could not be recorded: {}", error);
    }
}

/// The user asked to join again, which a removal does not forbid.
pub async fn lift_voice_removal(state: &AppState, user_id: Uuid, channel_id: Uuid) {
    let result: Result<(), redis::RedisError> = async {
        let mut conn = state.redis.connection().await?;
        conn.del(voice_removed_key(user_id, channel_id)).await
    }
    .await;
    if let Err(error) = result {
        tracing::warn!("Voice removal could not be lifted: {}", error);
    }
}

pub async fn voice_removal_holds(state: &AppState, user_id: Uuid, channel_id: Uuid) -> bool {
    let result: Result<bool, redis::RedisError> = async {
        let mut conn = state.redis.connection().await?;
        conn.exists(voice_removed_key(user_id, channel_id)).await
    }
    .await;
    result.unwrap_or(false)
}

/// How long after startup clients get to reconnect and rejoin voice before the leftovers of the
/// previous process are cleaned up.
const STARTUP_VOICE_RECONCILIATION_DELAY: Duration = Duration::from_secs(60);

fn parse_voice_join_claim_key(key: &str) -> Option<(Uuid, Uuid)> {
    let (user_id, channel_id) = key.strip_prefix("voice:join_claim:")?.split_once(':')?;
    Some((
        Uuid::parse_str(user_id).ok()?,
        Uuid::parse_str(channel_id).ok()?,
    ))
}

/// Runs [`reconcile_orphaned_voice_claims`] once, after clients had time to come back.
pub fn spawn_startup_voice_reconciliation(state: Arc<AppState>) {
    tokio::spawn(async move {
        tokio::time::sleep(STARTUP_VOICE_RECONCILIATION_DELAY).await;
        reconcile_orphaned_voice_claims(&state).await;
    });
}

/// A server that stops keeps voice claims and LiveKit participants so calls survive a restart.
/// A claim whose user has no voice session on any instance belongs to a client that did not
/// come back: its LiveKit participant would stay audible without appearing in the voice list,
/// so it is removed and the departure is announced. Returns how many claims were cleared.
pub async fn reconcile_orphaned_voice_claims(state: &Arc<AppState>) -> usize {
    // Sessions held by other instances must be known first; without them every claim would
    // look orphaned.
    if let Err(error) = ws::cluster::sync_peers(state).await {
        tracing::warn!(
            "Voice reconciliation skipped, instance sync failed: {}",
            error
        );
        return 0;
    }
    let keys: Result<Vec<String>, redis::RedisError> = async {
        let mut conn = state.redis.connection().await?;
        let mut iter = conn.scan_match::<_, String>("voice:join_claim:*").await?;
        let mut keys = Vec::new();
        while let Some(key) = iter.next_item().await {
            keys.push(key?);
        }
        Ok(keys)
    }
    .await;
    let keys = match keys {
        Ok(keys) => keys,
        Err(error) => {
            tracing::warn!("Voice reconciliation skipped, claims unreadable: {}", error);
            return 0;
        }
    };

    let mut cleared = 0;
    for (user_id, channel_id) in keys
        .iter()
        .filter_map(|key| parse_voice_join_claim_key(key))
    {
        let session_channel = state.voice_sessions.get(&user_id).map(|entry| *entry);
        if session_channel == Some(channel_id) {
            continue;
        }
        clear_voice_claim(state, user_id, channel_id).await;
        remove_livekit_participant(state, channel_id, user_id, "no voice session after restart")
            .await;
        cleared += 1;
        // In another channel by now: only the room left behind needed cleaning.
        if session_channel.is_some() {
            continue;
        }
        let server_id = server_id_for_channel_from_state(state, channel_id).await;
        ws::publish_event(
            state,
            WsEvent::VoiceStateUpdate {
                channel_id: None,
                user_id,
                server_id,
                channel_active_since_ms: None,
                previous_channel_id: Some(channel_id),
            },
        )
        .await;
    }
    if cleared > 0 {
        tracing::info!(
            "Voice reconciliation cleared {} orphaned voice claims",
            cleared
        );
    }
    cleared
}

/// When Redis cannot answer this says yes: a working call must not end over an outage.
async fn voice_claim_exists(state: &AppState, user_id: Uuid, channel_id: Uuid) -> bool {
    let result: Result<bool, redis::RedisError> = async {
        let mut conn = state.redis.connection().await?;
        conn.exists(voice_join_claim_key(user_id, channel_id)).await
    }
    .await;
    result.unwrap_or(true)
}

/// A LiveKit participant without a voice session is not in the voice list and escapes voice
/// moderation, so after the claim window it is removed. For a participant that does have a
/// session, this replaces the SID the client reported with the one LiveKit knows.
pub(crate) fn schedule_unclaimed_participant_check(
    state: Arc<AppState>,
    channel_id: Uuid,
    user_id: Uuid,
    participant_sid: Option<String>,
) {
    tokio::spawn(async move {
        tokio::time::sleep(VOICE_JOIN_CLAIM_WINDOW).await;
        end_unclaimed_participant(state, channel_id, user_id, participant_sid).await;
    });
}

/// The check behind [`schedule_unclaimed_participant_check`], once the claim window is over.
pub async fn end_unclaimed_participant(
    state: Arc<AppState>,
    channel_id: Uuid,
    user_id: Uuid,
    participant_sid: Option<String>,
) {
    let current_sid = match livekit_participant_sid(&state, channel_id, user_id).await {
        Ok(Some(sid)) => sid,
        Ok(None) | Err(AppError::FeatureDisabled(_)) => return,
        Err(error) => {
            tracing::warn!(
                "Voice participant lookup failed for user {}: {}",
                ShortId(user_id),
                error
            );
            return;
        }
    };
    // A newer connection replaced this participant and gets a check of its own.
    if participant_sid
        .as_deref()
        .is_some_and(|sid| sid != current_sid)
    {
        return;
    }
    let has_session = state
        .voice_sessions
        .get(&user_id)
        .is_some_and(|entry| *entry == channel_id);
    if has_session {
        state
            .voice_participant_sids
            .insert(user_id, current_sid.clone());
        crate::ws::publish_cluster_update(
            &state,
            crate::ws::cluster::ClusterUpdate::ParticipantSid {
                user_id,
                participant_sid: current_sid,
            },
        )
        .await;
        return;
    }
    if voice_claim_exists(&state, user_id, channel_id).await {
        return;
    }
    remove_livekit_participant(&state, channel_id, user_id, "no active voice session").await;
}

/// Removes the LiveKit participant of a user who left voice, after `delay`, so the rest of the
/// room sees the departure at once. Only the departed session is removed: nothing happens when
/// the user has rejoined voice meanwhile. A different participant SID, or any participant when
/// the departed session never reported its SID, may be a new connection that has yet to report
/// its join, so it gets the claim window instead. Best effort; a failure leaves LiveKit's own
/// timeout in charge.
pub(crate) fn schedule_departed_participant_removal(
    state: Arc<AppState>,
    channel_id: Uuid,
    user_id: Uuid,
    departed_sid: Option<String>,
    delay: Duration,
) {
    tokio::spawn(async move {
        tokio::time::sleep(delay).await;
        // A rejoin of the same room keeps its participant; a move to another room (for example
        // from another device) still removes the one left behind.
        if state
            .voice_sessions
            .get(&user_id)
            .is_some_and(|entry| *entry == channel_id)
        {
            return;
        }
        let current_sid = match livekit_participant_sid(&state, channel_id, user_id).await {
            Ok(Some(sid)) => sid,
            Ok(None) | Err(AppError::FeatureDisabled(_)) => return,
            Err(error) => {
                tracing::debug!(
                    "Departed voice participant lookup failed for user {}: {}",
                    ShortId(user_id),
                    error
                );
                return;
            }
        };
        // Removal goes by identity, so it is safe only when the participant is the departed one.
        if departed_sid.as_deref() != Some(current_sid.as_str()) {
            schedule_unclaimed_participant_check(
                state.clone(),
                channel_id,
                user_id,
                Some(current_sid),
            );
            return;
        }
        if let Err(error) =
            remove_livekit_participant_checked(&state, channel_id, user_id, "left voice").await
        {
            tracing::debug!(
                "Departed voice participant removal failed for user {}: {}",
                ShortId(user_id),
                error
            );
        }
    });
}

fn livekit_admin_request_parts(
    state: &AppState,
    channel_id: Uuid,
) -> Result<(String, String, String), AppError> {
    livekit_admin_request_parts_with(state, channel_id, false)
}

fn livekit_admin_request_parts_with(
    state: &AppState,
    channel_id: Uuid,
    room_create: bool,
) -> Result<(String, String, String), AppError> {
    let api_url = state
        .livekit_api_url
        .as_deref()
        .or(state.livekit_ws_url.as_deref())
        .ok_or_else(|| AppError::FeatureDisabled("Voice service is not configured.".into()))?;
    let api_key = state
        .livekit_api_key
        .as_deref()
        .ok_or_else(|| AppError::FeatureDisabled("Voice service is not configured.".into()))?;
    let api_secret = state
        .livekit_api_secret
        .as_deref()
        .ok_or_else(|| AppError::FeatureDisabled("Voice service is not configured.".into()))?;
    let base_url = livekit_http_base_url(api_url)
        .ok_or_else(|| AppError::Internal("LIVEKIT_API_URL or LIVEKIT_WS_URL is invalid".into()))?;

    let room = channel_id.to_string();
    let token = sign_livekit_admin_token(api_key, api_secret, &room, room_create)?;
    Ok((base_url, room, token))
}

/// Closes the LiveKit room for a voice channel, disconnecting everyone in it.
async fn delete_livekit_room_checked(
    state: &Arc<AppState>,
    channel_id: Uuid,
) -> Result<(), AppError> {
    let (base_url, room, token) = livekit_admin_request_parts_with(state, channel_id, true)?;
    let url = format!("{base_url}/twirp/livekit.RoomService/DeleteRoom");
    let response = state
        .release_http_client
        .post(url)
        .bearer_auth(token)
        .timeout(Duration::from_secs(3))
        .json(&DeleteRoomRequest { room: &room })
        .send()
        .await
        .map_err(|e| AppError::Internal(format!("LiveKit room deletion failed: {e}")))?;
    if response.status().is_success() || response.status() == StatusCode::NOT_FOUND {
        return Ok(());
    }
    Err(AppError::Internal(format!(
        "LiveKit room deletion returned {}",
        response.status()
    )))
}

/// Ends voice in channels that are being removed (channel or server deletion): clears the
/// local sessions and closes the LiveKit rooms, retrying in the background on failure.
pub async fn close_voice_rooms(
    state: &Arc<AppState>,
    scope: &DeletedVoiceScope,
    channel_ids: &[Uuid],
    reason: &str,
) {
    for &channel_id in channel_ids {
        let user_ids: Vec<Uuid> = state
            .voice_sessions
            .iter()
            .filter(|entry| *entry.value() == channel_id)
            .map(|entry| *entry.key())
            .collect();
        for user_id in user_ids {
            end_local_voice_session(state, user_id, channel_id, reason, Some(scope)).await;
        }
        match delete_livekit_room_checked(state, channel_id).await {
            Ok(()) | Err(AppError::FeatureDisabled(_)) => {}
            Err(error) => {
                tracing::warn!(
                    "LiveKit room close failed for room {}: {}",
                    channel_id,
                    error
                );
                let state = state.clone();
                retry_livekit_in_background(
                    format!("LiveKit room close for room {channel_id}"),
                    move || {
                        let state = state.clone();
                        async move { delete_livekit_room_checked(&state, channel_id).await }
                    },
                );
            }
        }
    }
}

pub(crate) async fn update_livekit_voice_permissions(
    state: &Arc<AppState>,
    channel_id: Uuid,
    user_id: Uuid,
    moderation: ServerVoiceModeration,
) -> Result<(), AppError> {
    let (base_url, room, token) = livekit_admin_request_parts(state, channel_id)?;
    let identity = user_id.to_string();
    let url = format!("{base_url}/twirp/livekit.RoomService/UpdateParticipant");
    let response = state
        .release_http_client
        .post(url)
        .bearer_auth(token)
        .timeout(Duration::from_secs(3))
        .json(&UpdateParticipantRequest {
            room: &room,
            identity: &identity,
            permission: livekit_participant_permission(moderation),
        })
        .send()
        .await
        .map_err(|error| {
            AppError::Internal(format!("LiveKit permission update failed: {error}"))
        })?;

    if response.status() == StatusCode::NOT_FOUND {
        return Ok(());
    }
    if !response.status().is_success() {
        return Err(AppError::Internal(format!(
            "LiveKit permission update returned {}",
            response.status()
        )));
    }
    Ok(())
}

pub(crate) async fn livekit_participant_sid(
    state: &Arc<AppState>,
    channel_id: Uuid,
    user_id: Uuid,
) -> Result<Option<String>, AppError> {
    let (base_url, room, token) = livekit_admin_request_parts(state, channel_id)?;
    let identity = user_id.to_string();
    let url = format!("{base_url}/twirp/livekit.RoomService/GetParticipant");
    let response = state
        .release_http_client
        .post(url)
        .bearer_auth(token)
        .json(&RemoveParticipantRequest {
            room: &room,
            identity: &identity,
        })
        .send()
        .await
        .map_err(|e| AppError::Internal(format!("LiveKit participant lookup failed: {e}")))?;

    if response.status() == StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if !response.status().is_success() {
        return Err(AppError::Internal(format!(
            "LiveKit participant lookup returned {}",
            response.status()
        )));
    }

    let participant = response
        .json::<LivekitParticipantInfo>()
        .await
        .map_err(|e| AppError::Internal(format!("Invalid LiveKit participant response: {e}")))?;
    if participant.identity != identity || participant.sid.trim().is_empty() {
        return Err(AppError::Internal(
            "LiveKit returned an unexpected participant identity or SID".into(),
        ));
    }
    Ok(Some(participant.sid))
}

pub(crate) async fn remove_livekit_participant_checked(
    state: &Arc<AppState>,
    channel_id: Uuid,
    user_id: Uuid,
    reason: &str,
) -> Result<(), AppError> {
    let (base_url, room, token) = livekit_admin_request_parts(state, channel_id)?;
    let identity = user_id.to_string();

    let url = format!("{base_url}/twirp/livekit.RoomService/RemoveParticipant");
    let response = state
        .release_http_client
        .post(url)
        .bearer_auth(token)
        .json(&RemoveParticipantRequest {
            room: &room,
            identity: &identity,
        })
        .send()
        .await;

    match response {
        Ok(response) if response.status().is_success() => {
            tracing::info!(
                "Removed LiveKit participant {} from room {} ({})",
                ShortId(user_id),
                channel_id,
                reason
            );
            Ok(())
        }
        Ok(response) if response.status() == StatusCode::NOT_FOUND => {
            tracing::debug!(
                "LiveKit participant {} was not present in room {} during revoke ({})",
                ShortId(user_id),
                channel_id,
                reason
            );
            Ok(())
        }
        Ok(response) => {
            let status = response.status();
            let body = response.text().await.unwrap_or_default();
            tracing::warn!(
                "LiveKit participant revoke failed for user {} room {}: status={} body_length={}",
                ShortId(user_id),
                channel_id,
                status,
                body.len()
            );
            Err(AppError::Internal(format!(
                "LiveKit participant removal returned {status}"
            )))
        }
        Err(e) => {
            tracing::warn!(
                "LiveKit participant revoke request failed for user {} room {}: {}",
                ShortId(user_id),
                channel_id,
                e
            );
            Err(AppError::Internal(format!(
                "LiveKit participant removal request failed: {e}"
            )))
        }
    }
}

/// User ids connected to the LiveKit room for `channel_id`, whether or not they reported
/// the session to Voxpery. `None` when voice is not configured.
async fn livekit_room_user_ids(
    state: &Arc<AppState>,
    channel_id: Uuid,
) -> Result<Option<Vec<Uuid>>, AppError> {
    let (base_url, room, token) = match livekit_admin_request_parts(state, channel_id) {
        Ok(parts) => parts,
        Err(AppError::FeatureDisabled(_)) => return Ok(None),
        Err(error) => return Err(error),
    };
    let url = format!("{base_url}/twirp/livekit.RoomService/ListParticipants");
    let response = state
        .release_http_client
        .post(url)
        .bearer_auth(token)
        .json(&ListParticipantsRequest { room: &room })
        .send()
        .await
        .map_err(|e| AppError::Internal(format!("LiveKit participant listing failed: {e}")))?;
    if response.status() == StatusCode::NOT_FOUND {
        return Ok(Some(Vec::new()));
    }
    if !response.status().is_success() {
        return Err(AppError::Internal(format!(
            "LiveKit participant listing returned {}",
            response.status()
        )));
    }
    let body = response
        .json::<ListParticipantsResponse>()
        .await
        .map_err(|e| AppError::Internal(format!("Invalid LiveKit participant list: {e}")))?;
    Ok(Some(
        body.participants
            .iter()
            .filter_map(|participant| Uuid::parse_str(&participant.identity).ok())
            .collect(),
    ))
}

async fn voice_channel_ids_for_server(
    state: &Arc<AppState>,
    server_id: Uuid,
) -> Result<Vec<Uuid>, AppError> {
    let channel_ids = sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM channels WHERE server_id = $1 AND channel_type = 'voice'",
    )
    .bind(server_id)
    .fetch_all(&state.db)
    .await?;
    Ok(channel_ids)
}

/// Revoke a user's voice access after server membership was removed.
///
/// This clears Voxpery's runtime voice state and also asks LiveKit to remove the
/// participant from every voice room in that server so a modified client cannot
/// keep listening with a previously minted token.
pub async fn revoke_user_voice_access_for_server(
    state: &Arc<AppState>,
    server_id: Uuid,
    user_id: Uuid,
    reason: &str,
) -> Result<(), AppError> {
    let voice_channel_ids = voice_channel_ids_for_server(state, server_id).await?;

    if let Some(active_channel_id) = state.voice_sessions.get(&user_id).map(|entry| *entry) {
        if voice_channel_ids.contains(&active_channel_id) {
            clear_local_voice_session(state, user_id, active_channel_id, reason).await;
        }
    }

    for channel_id in voice_channel_ids {
        remove_livekit_participant(state, channel_id, user_id, reason).await;
    }

    Ok(())
}

/// Re-check active voice sessions after permission or channel visibility changes.
pub async fn revoke_invalid_voice_sessions_for_server(
    state: &Arc<AppState>,
    server_id: Uuid,
    reason: &str,
) -> Result<(), AppError> {
    let voice_channel_ids = voice_channel_ids_for_server(state, server_id).await?;
    let active_sessions: Vec<(Uuid, Uuid)> = state
        .voice_sessions
        .iter()
        .map(|entry| (*entry.key(), *entry.value()))
        .filter(|(_, channel_id)| voice_channel_ids.contains(channel_id))
        .collect();

    for (user_id, channel_id) in active_sessions {
        if !can_join_voice_channel(&state.db, user_id, channel_id).await? {
            clear_local_voice_session(state, user_id, channel_id, reason).await;
            remove_livekit_participant(state, channel_id, user_id, reason).await;
        }
    }

    // A client can connect to LiveKit with its token without reporting the session to
    // Voxpery, so also recheck everyone actually present in each room. A room that cannot be
    // checked now is checked again in the background instead of being skipped.
    for channel_id in voice_channel_ids {
        if let Err(error) = recheck_livekit_room(state, channel_id, reason).await {
            tracing::warn!(
                "LiveKit participant recheck failed for room {}: {}",
                channel_id,
                error
            );
            let state = state.clone();
            let reason = reason.to_string();
            retry_livekit_in_background(
                format!("LiveKit participant recheck for room {channel_id}"),
                move || {
                    let state = state.clone();
                    let reason = reason.clone();
                    async move { recheck_livekit_room(&state, channel_id, &reason).await }
                },
            );
        }
    }

    Ok(())
}

/// Removes everyone connected to the LiveKit room of `channel_id` who may no longer join it.
/// Listing or permission lookup errors are returned so the caller can retry the room.
async fn recheck_livekit_room(
    state: &Arc<AppState>,
    channel_id: Uuid,
    reason: &str,
) -> Result<(), AppError> {
    let Some(user_ids) = livekit_room_user_ids(state, channel_id).await? else {
        return Ok(());
    };
    for user_id in user_ids {
        if !can_join_voice_channel(&state.db, user_id, channel_id).await? {
            remove_livekit_participant(state, channel_id, user_id, reason).await;
        }
    }
    Ok(())
}

/// Revoke a single active voice session, used by moderation controls that
/// disconnect one participant from the current channel.
pub async fn revoke_active_voice_session(
    state: &Arc<AppState>,
    user_id: Uuid,
    reason: &str,
) -> Result<(), AppError> {
    let Some(channel_id) = state.voice_sessions.get(&user_id).map(|entry| *entry) else {
        return Ok(());
    };
    clear_local_voice_session(state, user_id, channel_id, reason).await;
    remove_livekit_participant(state, channel_id, user_id, reason).await;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{livekit_http_base_url, livekit_participant_permission, ServerVoiceModeration};

    #[test]
    fn permission_updates_never_allow_data_messages() {
        for (muted, deafened) in [(false, false), (true, false), (false, true), (true, true)] {
            let moderation = ServerVoiceModeration { muted, deafened };
            let permission =
                serde_json::to_value(livekit_participant_permission(moderation)).unwrap();

            assert_eq!(permission["canPublish"], moderation.can_publish());
            assert_eq!(permission["canSubscribe"], moderation.can_subscribe());
            assert_eq!(permission["canPublishData"], false);
        }
    }

    #[test]
    fn derives_livekit_http_base_url_from_websocket_url() {
        assert_eq!(
            livekit_http_base_url("wss://livekit.voxpery.com/"),
            Some("https://livekit.voxpery.com".to_string())
        );
        assert_eq!(
            livekit_http_base_url("ws://localhost:7880"),
            Some("http://localhost:7880".to_string())
        );
        assert_eq!(
            livekit_http_base_url("https://livekit.voxpery.com"),
            Some("https://livekit.voxpery.com".to_string())
        );
        assert_eq!(livekit_http_base_url(""), None);
    }
}
