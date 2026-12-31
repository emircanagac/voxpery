//! Two-step sign-in: the code step of a sign-in, and turning it on and off.
use super::*;
use crate::services::two_step::{self, CodeCheck, RecoveryCodes, Secret, TypedCode};

/// A sign-in that waits for its code, and a setup that waits for its first code.
const PENDING_TTL_SECS: u64 = 10 * 60;
/// Wrong codes one pending sign-in may cause before it has to start again.
const ATTEMPTS_PER_SIGN_IN: i64 = 5;
/// Wrong codes per account, counted apart for app and recovery codes: whoever knows a password
/// and guesses codes cannot use up the owner's recovery codes. With three valid codes at a time,
/// 50 guesses a day find one with a chance of about 1 in 7,000.
const WRONG_CODE_LIMITS: [(&str, i64, Duration); 2] = [
    ("short", 10, Duration::from_secs(15 * 60)),
    ("day", 50, Duration::from_secs(24 * 60 * 60)),
];

fn challenge_key(challenge: &str) -> String {
    format!("auth:two_step:sign_in:{challenge}")
}

fn setup_key(user_id: Uuid) -> String {
    format!("auth:two_step:setup:{user_id}")
}

fn redis_failed(error: redis::RedisError) -> AppError {
    AppError::Internal(format!("Redis two-step request failed: {error}"))
}

/// The one way from a proven account to a session. An account with two-step sign-in on gets no
/// session here, and nothing about it changes (no Google identity is linked): the caller gets
/// `TwoStepRequired` and the sign-in goes on in [`finish_two_step_sign_in`].
pub(super) async fn sign_in_or_ask_for_code(
    state: &Arc<AppState>,
    pending: &PendingSignIn,
    device: Device,
) -> Result<(String, User), AppError> {
    let user = pending.account(state).await?;
    if !two_step::is_on(&state.db, user.id).await? {
        return complete_sign_in(state, pending, device).await;
    }
    let challenge = Uuid::new_v4().simple().to_string();
    let payload = serde_json::to_string(pending)
        .map_err(|e| AppError::Internal(format!("Failed to encode a pending sign-in: {e}")))?;
    let mut conn = state.redis.connection().await.map_err(redis_failed)?;
    conn.set_ex::<_, _, ()>(challenge_key(&challenge), payload, PENDING_TTL_SECS)
        .await
        .map_err(redis_failed)?;
    Err(AppError::TwoStepRequired { challenge })
}

/// Checks a code of the account and uses it up. Each try is counted before it is checked and
/// given back when it was right, so guesses sent at the same moment cannot slip past the limits.
async fn require_code(state: &AppState, user_id: Uuid, input: &str) -> Result<(), AppError> {
    let typed = TypedCode::parse(input);
    let kind = match typed {
        Some(TypedCode::Recovery(_)) => "recovery",
        _ => "app",
    };
    let wrong = || {
        if kind == "recovery" {
            AppError::Forbidden("This recovery code is wrong or was already used".into())
        } else {
            AppError::Forbidden(
                "This code is wrong or was already used. Enter the newest one from your app."
                    .into(),
            )
        }
    };
    let Some(typed) = typed else {
        return Err(wrong());
    };
    let mut conn = state.redis.connection().await.map_err(redis_failed)?;
    let counters = WRONG_CODE_LIMITS.map(|(name, max, window)| {
        (
            format!("auth:two_step:wrong_{kind}:{user_id}:{name}"),
            max,
            window,
        )
    });
    let mut full = false;
    for (key, max, window) in &counters {
        // A full short counter stops here: tries it refuses must not fill the long one as well.
        if !full {
            let tries = increment_fixed_window_counter(&mut conn, key, *window)
                .await
                .map_err(redis_failed)?;
            full = tries > *max;
        }
    }
    if full {
        return Err(AppError::TooManyRequests(
            "Too many wrong codes. Please wait and try again later.".into(),
        ));
    }
    match two_step::use_code(&state.db, &state.two_step_secret, user_id, &typed).await? {
        CodeCheck::Accepted => {
            for (key, ..) in &counters {
                decrement_fixed_window_counter(&mut conn, key)
                    .await
                    .map_err(redis_failed)?;
            }
            Ok(())
        }
        CodeCheck::Refused => Err(wrong()),
        CodeCheck::SecretUnreadable => Err(AppError::FeatureDisabled(
            "This server cannot check codes from your app right now. Use a recovery code.".into(),
        )),
    }
}

#[derive(Debug, serde::Deserialize)]
pub(super) struct TwoStepSignInRequest {
    challenge: String,
    code: String,
}

/// POST /api/auth/login/two-step — the second step of any sign-in.
pub(super) async fn finish_two_step_sign_in(
    State(state): State<Arc<AppState>>,
    connect_info: Option<Extension<ConnectInfo<SocketAddr>>>,
    headers: HeaderMap,
    Json(body): Json<TwoStepSignInRequest>,
) -> Result<(HeaderMap, Json<AuthResponse>), AppError> {
    if let Some(ip) = extract_client_ip(
        &state,
        &headers,
        connect_info.as_ref().map(|Extension(info)| info),
    ) {
        enforce_rate_limit(
            &state.redis,
            format!("auth:two_step_ip:{ip}"),
            60,
            Duration::from_secs(60),
            "Too many sign-in attempts. Please wait and try again.",
        )
        .await?;
    }
    let challenge = body.challenge.trim();
    if challenge.len() != 32 || !challenge.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(AppError::TwoStepExpired);
    }
    let key = challenge_key(challenge);
    let mut conn = state.redis.connection().await.map_err(redis_failed)?;
    let pending = conn
        .get::<_, Option<String>>(&key)
        .await
        .map_err(redis_failed)?
        .and_then(|raw| serde_json::from_str::<PendingSignIn>(&raw).ok())
        .ok_or(AppError::TwoStepExpired)?;
    let tries = increment_fixed_window_counter(
        &mut conn,
        &format!("{key}:tries"),
        Duration::from_secs(PENDING_TTL_SECS),
    )
    .await
    .map_err(redis_failed)?;
    if tries > ATTEMPTS_PER_SIGN_IN {
        conn.del::<_, ()>(&key).await.map_err(redis_failed)?;
        return Err(AppError::TwoStepExpired);
    }
    // A changed password or a disabled account ends the sign-in before a code is spent on it.
    let expired = |error| match error {
        AppError::Unauthorized => AppError::TwoStepExpired,
        other => other,
    };
    pending.account(&state).await.map_err(expired)?;
    require_code(&state, pending.user_id, &body.code).await?;
    // Deleted by one request only, so one sign-in never opens two sessions.
    if conn.del::<_, i64>(&key).await.map_err(redis_failed)? == 0 {
        return Err(AppError::TwoStepExpired);
    }
    let (token, user) = complete_sign_in(&state, &pending, Device::from_headers(&headers))
        .await
        .map_err(expired)?;
    Ok(signed_in(&state, token, user))
}

#[derive(Debug, serde::Serialize)]
pub(super) struct TwoStepStatus {
    enabled: bool,
    recovery_codes_left: i64,
}

/// GET /api/auth/two-step
pub(super) async fn two_step_status(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
) -> Result<Json<TwoStepStatus>, AppError> {
    let left = two_step::recovery_codes_left(&state.db, claims.sub).await?;
    Ok(Json(TwoStepStatus {
        enabled: left.is_some(),
        recovery_codes_left: left.unwrap_or(0),
    }))
}

async fn limit_changes(state: &AppState, claims: &Claims) -> Result<(), AppError> {
    enforce_rate_limit(
        &state.redis,
        format!("auth:two_step_change:{}", claims.sub),
        10,
        Duration::from_secs(15 * 60),
        "Too many requests. Please wait a moment and try again.",
    )
    .await
}

async fn own_account(state: &AppState, claims: &Claims) -> Result<User, AppError> {
    sqlx::query_as::<_, User>("SELECT * FROM users WHERE id = $1")
        .bind(claims.sub)
        .fetch_optional(&state.db)
        .await?
        .ok_or(AppError::Unauthorized)
}

async fn require_password(user: &User, password: Option<&str>) -> Result<(), AppError> {
    match password.filter(|password| !password.is_empty()) {
        Some(password) if verify_password_async(password, &user.password_hash).await? => Ok(()),
        _ => Err(wrong_current_password()),
    }
}

#[derive(Debug, serde::Serialize)]
pub(super) struct TwoStepSetup {
    /// For apps that cannot scan the picture.
    key: String,
    /// What the QR code says.
    uri: String,
}

fn already_on() -> AppError {
    AppError::Conflict("Two-step sign-in is already on".into())
}

fn is_off() -> AppError {
    AppError::Conflict("Two-step sign-in is off".into())
}

/// What stands in for the password of an account that has none.
fn require_recent_sign_in(claims: &Claims) -> Result<(), AppError> {
    let now = crate::timestamp::Timestamp::now().timestamp().max(0) as usize;
    if now.saturating_sub(claims.iat) > DATA_EXPORT_REAUTH_MAX_AGE_SECS {
        return Err(AppError::ReauthenticationRequired(
            "Sign in with Google again before turning on two-step sign-in".into(),
        ));
    }
    Ok(())
}

/// POST /api/auth/two-step/setup — a new key for an authenticator app. Nothing changes until
/// [`turn_on_two_step`] gets a code made with it.
pub(super) async fn set_up_two_step(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
) -> Result<Response, AppError> {
    limit_changes(&state, &claims).await?;
    let user = own_account(&state, &claims).await?;
    // Otherwise somebody could register another person's address, turn this on and lock the
    // owner of the address out of signing in with Google.
    if state.email_verification_enabled && !user.email_verified {
        return Err(AppError::Validation(
            "Verify your email address before you turn on two-step sign-in".into(),
        ));
    }
    if two_step::is_on(&state.db, claims.sub).await? {
        return Err(already_on());
    }
    // Asked for before the key is shown: signing in again would throw it away.
    if user.password_hash == "oauth" {
        require_recent_sign_in(&claims)?;
    }
    let secret = Secret::generate();
    let sealed = BASE64.encode(two_step::seal(&state.two_step_secret, claims.sub, &secret)?);
    let mut conn = state.redis.connection().await.map_err(redis_failed)?;
    conn.set_ex::<_, _, ()>(setup_key(claims.sub), sealed, PENDING_TTL_SECS)
        .await
        .map_err(redis_failed)?;
    Ok((
        [(header::CACHE_CONTROL, "no-store")],
        Json(TwoStepSetup {
            key: secret.to_base32(),
            uri: secret.uri(&user.username),
        }),
    )
        .into_response())
}

#[derive(serde::Deserialize)]
pub(super) struct TwoStepProof {
    code: String,
    password: Option<String>,
}

fn recovery_codes_response(codes: RecoveryCodes) -> Response {
    (
        [(header::CACHE_CONTROL, "no-store")],
        Json(serde_json::json!({ "recovery_codes": codes.shown })),
    )
        .into_response()
}

/// POST /api/auth/two-step/enable — needs a code made with the new key and the password, or a
/// recent Google sign-in for an account without one. Returns the recovery codes, once.
pub(super) async fn turn_on_two_step(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Json(body): Json<TwoStepProof>,
) -> Result<Response, AppError> {
    limit_changes(&state, &claims).await?;
    let user = own_account(&state, &claims).await?;
    if user.password_hash == "oauth" {
        require_recent_sign_in(&claims)?;
    } else {
        require_password(&user, body.password.as_deref()).await?;
    }
    let mut conn = state.redis.connection().await.map_err(redis_failed)?;
    let sealed = conn
        .get::<_, Option<String>>(setup_key(claims.sub))
        .await
        .map_err(redis_failed)?
        .and_then(|raw| BASE64.decode(raw).ok());
    let Some((sealed, secret)) = sealed.and_then(|sealed| {
        let secret = two_step::open(&state.two_step_secret, claims.sub, &sealed)?;
        Some((sealed, secret))
    }) else {
        return Err(AppError::Validation(
            "This took too long. Close the window and start again.".into(),
        ));
    };
    let step = match TypedCode::parse(&body.code) {
        Some(TypedCode::App(code)) => {
            secret.matching_step(&code, crate::timestamp::Timestamp::now().timestamp())
        }
        _ => None,
    };
    let Some(step) = step else {
        return Err(AppError::Validation(
            "This code does not match. Enter the newest one, and check that the time of your phone is set automatically.".into(),
        ));
    };
    let codes = RecoveryCodes::generate().await?;
    if !two_step::turn_on(&state.db, claims.sub, &sealed, step, &codes).await? {
        return Err(already_on());
    }
    conn.del::<_, ()>(setup_key(claims.sub))
        .await
        .map_err(redis_failed)?;
    Ok(recovery_codes_response(codes))
}

/// The password (for an account that has one) and a code together: neither a stolen password nor
/// an unlocked phone is enough to weaken the account.
async fn require_both_steps(
    state: &AppState,
    claims: &Claims,
    proof: &TwoStepProof,
) -> Result<(), AppError> {
    limit_changes(state, claims).await?;
    if !two_step::is_on(&state.db, claims.sub).await? {
        return Err(is_off());
    }
    let user = own_account(state, claims).await?;
    if user.password_hash != "oauth" {
        require_password(&user, proof.password.as_deref()).await?;
    }
    require_code(state, claims.sub, &proof.code).await
}

/// POST /api/auth/two-step/disable
pub(super) async fn turn_off_two_step(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Json(body): Json<TwoStepProof>,
) -> Result<StatusCode, AppError> {
    require_both_steps(&state, &claims, &body).await?;
    two_step::turn_off(&state.db, claims.sub).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// POST /api/auth/two-step/recovery-codes — ten new codes; the earlier ones stop working.
pub(super) async fn renew_recovery_codes(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Json(body): Json<TwoStepProof>,
) -> Result<Response, AppError> {
    require_both_steps(&state, &claims, &body).await?;
    let codes = RecoveryCodes::generate().await?;
    if !two_step::replace_recovery_codes(&state.db, claims.sub, &codes).await? {
        return Err(is_off());
    }
    Ok(recovery_codes_response(codes))
}
