//! Cookie-bound, single-use registration after a verified Google callback.
use super::registration_page_texts::text;
use super::registration_pages::{
    form_error, legal_acknowledgement_inputs, new_pending_secret, page_language, pending_cookie,
    pending_cookie_hash, refusal_text, BrowserPage,
};
use super::*;
use axum::extract::Form;

const COOKIE: &str = "voxpery_google_registration";
const PATH: &str = "/api/auth/google/registration";

#[derive(sqlx::FromRow)]
struct Pending {
    csrf_token: String,
    google_id: String,
    email: String,
    username_seed: String,
    return_origin: String,
    redirect_path: String,
    code_challenge: Option<String>,
}

fn cookie(state: &AppState, value: &str, max_age: u32) -> String {
    pending_cookie(state, COOKIE, PATH, value, max_age)
}

fn cookie_hash(headers: &HeaderMap) -> Result<String, AppError> {
    pending_cookie_hash(headers, COOKIE)
}

pub(super) async fn begin(
    state: &Arc<AppState>,
    google_id: &str,
    email: &str,
    name: &str,
    origin: &str,
    redirect: &str,
    challenge: Option<&str>,
) -> Result<Response, AppError> {
    let (secret, hash) = new_pending_secret();
    let csrf = Uuid::new_v4().simple().to_string();
    crate::services::privacy::cleanup_expired_google_registrations(&state.db).await?;
    sqlx::query("INSERT INTO pending_google_registrations (cookie_hash, csrf_token, google_id, email, username_seed, return_origin, redirect_path, code_challenge) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)")
        .bind(hash).bind(csrf).bind(google_id).bind(email).bind(normalize_oauth_username_seed(name))
        .bind(origin).bind(redirect).bind(challenge).execute(&state.db).await?;
    let mut response = Redirect::to(PATH).into_response();
    response.headers_mut().append(
        header::SET_COOKIE,
        HeaderValue::from_str(&cookie(state, &secret, 600)).unwrap(),
    );
    response.headers_mut().append(
        header::SET_COOKIE,
        HeaderValue::from_str(&clear_oauth_state_cookie_header(state)).unwrap(),
    );
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(response)
}

fn page(
    state: &AppState,
    language: TextLanguage,
    pending: &Pending,
    error: Option<&str>,
    accepted: [bool; 3],
) -> Response {
    let nonce = Uuid::new_v4().simple().to_string();
    let content = format!(
        r#"{error}<form method="post" action="{PATH}"><input type="hidden" name="csrf_token" value="{csrf}"><div class="checks">{options}</div><button type="submit">{submit}</button></form><p class="small">{note}</p>"#,
        error = form_error(language, error),
        csrf = escape_html(&pending.csrf_token),
        options = legal_acknowledgement_inputs(state, language, accepted),
        submit = text(language, "Create account"),
        note = text(
            language,
            "You can close this page if you do not want an account."
        ),
    );
    let html = BrowserPage {
        language,
        nonce: &nonce,
        title: "Finish your account",
        lead: "One step left to sign up with Google: these documents.",
        wide: false,
        content: &content,
        script: "",
    }
    .html();
    let mut response = Html(html).into_response();
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response.headers_mut().insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    response.headers_mut().insert(HeaderName::from_static("content-security-policy"), HeaderValue::from_str(&format!("default-src 'none'; style-src 'nonce-{nonce}'; form-action 'self'; base-uri 'none'; frame-ancestors 'none' ")).unwrap());
    response
}

pub(super) async fn show(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    if !state.google_oauth_enabled {
        return Err(feature_disabled(
            "Google sign-in is disabled on this server",
        ));
    }
    let pending = sqlx::query_as::<_, Pending>(
        "SELECT * FROM pending_google_registrations WHERE cookie_hash=$1 AND expires_at>NOW()",
    )
    .bind(cookie_hash(&headers)?)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| {
        AppError::Validation("Registration expired. Return to Voxpery and sign in again.".into())
    })?;
    Ok(page(
        &state,
        page_language(&headers),
        &pending,
        None,
        [false; 3],
    ))
}

#[derive(serde::Deserialize)]
pub(super) struct Acceptance {
    csrf_token: String,
    terms_accepted: Option<String>,
    terms_version: String,
    privacy_notice_acknowledged: Option<String>,
    privacy_notice_version: String,
    kvkk_notice_acknowledged: Option<String>,
    kvkk_notice_version: String,
}

pub(super) async fn complete(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Form(body): Form<Acceptance>,
) -> Result<Response, AppError> {
    if !state.google_oauth_enabled {
        return Err(feature_disabled(
            "Google sign-in is disabled on this server",
        ));
    }
    let hash = cookie_hash(&headers)?;
    enforce_rate_limit(
        &state.redis,
        format!("auth:google_registration:{hash}"),
        state.auth_rate_limit_max,
        Duration::from_secs(state.auth_rate_limit_window_secs),
        "Too many registration attempts",
    )
    .await?;
    let mut tx = state.db.begin().await?;
    let pending = sqlx::query_as::<_, Pending>("SELECT * FROM pending_google_registrations WHERE cookie_hash=$1 AND expires_at>NOW() FOR UPDATE")
        .bind(&hash).fetch_optional(&mut *tx).await?
        .ok_or_else(|| AppError::Validation("Registration expired. Return to Voxpery and sign in again.".into()))?;
    if !constant_time_eq(&pending.csrf_token, &body.csrf_token) {
        return Err(AppError::Forbidden("Cross-site request rejected".into()));
    }
    let accepted = [
        body.terms_accepted.as_deref() == Some("true"),
        body.privacy_notice_acknowledged.as_deref() == Some("true"),
        body.kvkk_notice_acknowledged.as_deref() == Some("true"),
    ];
    if let Err(error) = validate_current_legal_documents(
        accepted[0],
        &body.terms_version,
        accepted[1],
        &body.privacy_notice_version,
        accepted[2],
        &body.kvkk_notice_version,
    ) {
        let current_versions = body.terms_version == current_terms_version()
            && body.privacy_notice_version == current_privacy_notice_version()
            && body.kvkk_notice_version == current_kvkk_notice_version();
        return Ok(page(
            &state,
            page_language(&headers),
            &pending,
            Some(&refusal_text(&error)),
            if current_versions {
                accepted
            } else {
                [false; 3]
            },
        ));
    }
    let admission = registration::admit(
        &state.db,
        state.registration_mode,
        registration::invite_code_from_redirect(&pending.redirect_path),
    )
    .await?;
    let account = registration::insert_google_account(
        &mut tx,
        &pending.google_id,
        &pending.email,
        &normalize_oauth_username_seed(&pending.username_seed),
        admission,
    )
    .await?;
    let user = &account.user;
    sqlx::query("DELETE FROM pending_google_registrations WHERE cookie_hash=$1")
        .bind(hash)
        .execute(&mut *tx)
        .await?;
    let desktop = is_desktop_oauth_origin(&pending.return_origin);
    // Issue the PKCE handoff before committing, so a failure retains the pending registration.
    let mut response = if desktop {
        let challenge = pending
            .code_challenge
            .as_deref()
            .filter(|v| is_valid_pkce_component(v))
            .ok_or(AppError::Unauthorized)?;
        let code = issue_desktop_oauth_code(&state, PendingSignIn::new(user), challenge).await?;
        desktop_oauth_handoff_response(
            page_language(&headers),
            &format!(
                "{DESKTOP_OAUTH_ORIGIN}{}",
                append_query_param(&pending.redirect_path, "code", &code)
            ),
            Handoff::SignedIn,
        )
    } else {
        let origin = normalize_oauth_origin(&state, &pending.return_origin);
        let mut response =
            Redirect::to(&format!("{origin}{}", pending.redirect_path)).into_response();
        // Desktop signs in through the PKCE exchange only; the system browser stays signed out.
        let (token, _) = sessions::start(
            &mut tx,
            user,
            Device::from_headers(&headers),
            &state.jwt_secret,
            state.jwt_expiration,
        )
        .await?;
        response
            .headers_mut()
            .extend(auth_cookie_header(&state, &token));
        response
    };
    tx.commit().await?;
    announce_invited_join(&state, &account).await;
    if let Err(error) = ensure_default_server_join(&state.db, user.id).await {
        tracing::warn!("Default server join after registration failed: {error}");
    }
    response.headers_mut().append(
        header::SET_COOKIE,
        HeaderValue::from_str(&cookie(&state, "", 0)).unwrap(),
    );
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(response)
}
