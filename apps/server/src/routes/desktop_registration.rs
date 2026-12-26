//! Browser-hosted email registration for desktop builds.
//!
//! Tauri's Linux WebKit origin is not a supported Turnstile origin. This flow
//! keeps CAPTCHA in the trusted web/API origin and returns only a short-lived
//! PKCE-bound desktop code to the application.

use super::registration_page_texts::{text, CAPTCHA_TEXTS};
use super::registration_pages::{
    form_error, language_cookie, legal_acknowledgement_inputs, new_pending_secret, page_language,
    pending_cookie, pending_cookie_hash, refusal_text, BrowserPage,
};
use super::*;
use axum::extract::Form;

const COOKIE: &str = "voxpery_desktop_registration";
const PATH: &str = "/api/auth/desktop-registration";

#[derive(sqlx::FromRow)]
struct Pending {
    csrf_token: String,
    return_origin: String,
    redirect_path: String,
    code_challenge: String,
}

#[derive(Debug, serde::Deserialize)]
pub(super) struct StartQuery {
    origin: Option<String>,
    redirect: Option<String>,
    code_challenge: Option<String>,
    /// Language of the app that opened the page.
    language: Option<String>,
}

#[derive(serde::Deserialize)]
pub(super) struct RegistrationForm {
    csrf_token: String,
    username: String,
    email: String,
    password: String,
    confirm_password: String,
    terms_accepted: Option<String>,
    terms_version: String,
    privacy_notice_acknowledged: Option<String>,
    privacy_notice_version: String,
    kvkk_notice_acknowledged: Option<String>,
    kvkk_notice_version: String,
    captcha_token: Option<String>,
    /// Asked for only when the server is invite-only and the app passed no invite link.
    invite_code: Option<String>,
}

fn cookie(state: &AppState, value: &str, max_age: u32) -> String {
    pending_cookie(state, COOKIE, PATH, value, max_age)
}

fn cookie_hash(headers: &HeaderMap) -> Result<String, AppError> {
    pending_cookie_hash(headers, COOKIE)
}

fn safe_redirect_path(value: Option<&str>) -> String {
    let value = value.unwrap_or("/").trim();
    if value.starts_with('/') && !value.starts_with("//") && !value.contains(['\\', '\n', '\r']) {
        value.to_string()
    } else {
        "/".into()
    }
}

fn valid_origin(origin: &str) -> bool {
    origin == DESKTOP_OAUTH_ORIGIN
}

/// Non-secret values echoed back after a failed submission. Passwords are never re-rendered.
#[derive(Default, Clone, Copy)]
struct Prefill<'a> {
    username: &'a str,
    email: &'a str,
    invite_code: &'a str,
}

/// Errors the user can fix in the same form; everything else ends the browser flow.
fn recoverable_status(error: &AppError) -> Option<StatusCode> {
    match error {
        AppError::Validation(_) => Some(StatusCode::BAD_REQUEST),
        AppError::UserAlreadyExists => Some(StatusCode::CONFLICT),
        AppError::TooManyRequests(_) => Some(StatusCode::TOO_MANY_REQUESTS),
        _ => None,
    }
}

/// Shown when the account exists but the one-time app handoff could not be issued.
fn account_created_page(language: TextLanguage) -> Response {
    let nonce = Uuid::new_v4().simple().to_string();
    let html = BrowserPage {
        language,
        nonce: &nonce,
        title: "Your account is ready",
        lead: "Voxpery could not be opened from here. Return to the app and sign in with your email and password.",
        wide: false,
        content: &format!(
            "<p class=small>{}</p>",
            text(language, "You can close this page.")
        ),
        script: "",
    }
    .html();
    let mut response = Html(html).into_response();
    response.headers_mut().insert(
        HeaderName::from_static("content-security-policy"),
        HeaderValue::from_str(&format!(
            "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; style-src 'nonce-{nonce}'"
        ))
        .unwrap(),
    );
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

fn page(
    state: &AppState,
    language: TextLanguage,
    pending: &Pending,
    error: Option<&str>,
    accepted: [bool; 3],
    prefill: Prefill<'_>,
) -> Response {
    let nonce = Uuid::new_v4().simple().to_string();
    let t = |english| text(language, english);
    let captcha = state
        .turnstile_site_key
        .as_deref()
        .map(|key| {
            let texts: std::collections::BTreeMap<_, _> = CAPTCHA_TEXTS
                .iter()
                .map(|english| (*english, t(english)))
                .collect();
            let texts = serde_json::to_string(&texts).unwrap_or_default();
            format!(
                "<div class=cf-turnstile id=registration-captcha data-sitekey=\"{}\" data-texts=\"{}\"></div><p id=registration-captcha-status class=small role=status>{}</p><button type=button class=quiet id=registration-captcha-retry hidden>{}</button>",
                escape_html(key),
                escape_html(&texts),
                t("Loading CAPTCHA..."),
                t("Retry CAPTCHA"),
            )
        })
        .unwrap_or_default();
    // An invite-only server asks for the code here unless the app already passed an invite link.
    let invite = if state.registration_mode == registration::RegistrationMode::Invite
        && registration::invite_code_from_redirect(&pending.redirect_path).is_none()
    {
        format!(
            "<div class=full><div class=field-head><label for=invite_code>{}</label></div><input id=invite_code name=invite_code type=text maxlength=32 required autocomplete=off value=\"{}\"></div>",
            t("Invite code"),
            escape_html(prefill.invite_code)
        )
    } else {
        String::new()
    };
    let content = format!(
        r#"{error}<form method="post" action="{PATH}"><input type="hidden" name="csrf_token" value="{csrf}">
<div class="fields">
<div><div class="field-head"><label for="username">{username_label}</label></div><input id="username" name="username" type="text" minlength="3" maxlength="32" required autocomplete="username" value="{username}"></div>
<div><div class="field-head"><label for="email">{email_label}</label></div><input id="email" name="email" type="email" maxlength="255" required autocomplete="email" value="{email}"></div>
<div><div class="field-head"><label for="password">{password_label}</label><small id="password-hint">{password_hint}</small></div><input id="password" name="password" type="password" minlength="8" required autocomplete="new-password" aria-describedby="password-hint"></div>
<div><div class="field-head"><label for="confirm_password">{again_label}</label></div><input id="confirm_password" name="confirm_password" type="password" minlength="8" required autocomplete="new-password"></div>
{invite}</div>
{captcha}<div class="checks">{options}</div><button type="submit"{captcha_disabled}>{submit}</button></form>"#,
        error = form_error(language, error),
        csrf = escape_html(&pending.csrf_token),
        username_label = t("Username"),
        username = escape_html(prefill.username),
        email_label = t("Email"),
        email = escape_html(prefill.email),
        password_label = t("Password"),
        password_hint = t("At least 8"),
        again_label = t("Password again"),
        options = legal_acknowledgement_inputs(state, language, accepted),
        captcha_disabled = if captcha.is_empty() { "" } else { " disabled" },
        submit = t("Create account"),
    );
    let html = BrowserPage {
        language,
        nonce: &nonce,
        title: "Create your account",
        lead: "Voxpery opens again when your account is ready.",
        wide: true,
        content: &content,
        script: if captcha.is_empty() {
            ""
        } else {
            include_str!("desktop_registration_captcha.js")
        },
    }
    .html();
    let mut response = Html(html).into_response();
    let csp = format!(
        "default-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; style-src 'nonce-{nonce}'; script-src 'nonce-{nonce}' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; connect-src https://challenges.cloudflare.com"
    );
    response.headers_mut().insert(
        HeaderName::from_static("content-security-policy"),
        HeaderValue::from_str(&csp).unwrap(),
    );
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

pub(super) async fn show(
    State(state): State<Arc<AppState>>,
    Query(query): Query<StartQuery>,
    connect_info: Option<Extension<ConnectInfo<SocketAddr>>>,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    if state.registration_mode == registration::RegistrationMode::Closed {
        return Err(AppError::Forbidden(
            registration::REGISTRATION_CLOSED_MESSAGE.into(),
        ));
    }
    if state.turnstile_secret_key.is_some() && state.turnstile_site_key.is_none() {
        return Err(AppError::Validation(
            "CAPTCHA is not configured for browser registration".into(),
        ));
    }
    if query.origin.is_none() && query.code_challenge.is_none() {
        let pending = sqlx::query_as::<_, Pending>(
            "SELECT * FROM pending_desktop_registrations WHERE cookie_hash=$1 AND expires_at>NOW()",
        )
        .bind(cookie_hash(&headers)?)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| {
            AppError::Validation("Registration expired. Return to Voxpery and try again.".into())
        })?;
        if !valid_origin(&pending.return_origin) {
            return Err(AppError::Forbidden(
                "Invalid desktop registration origin".into(),
            ));
        }
        return Ok(page(
            &state,
            page_language(&headers),
            &pending,
            None,
            [false; 3],
            Prefill::default(),
        ));
    }
    let origin = query.origin.as_deref().unwrap_or("").trim();
    let challenge = query
        .code_challenge
        .as_deref()
        .map(str::trim)
        .filter(|value| is_valid_pkce_component(value))
        .ok_or_else(|| AppError::Validation("Missing or invalid desktop PKCE challenge".into()))?;
    if !valid_origin(origin) {
        return Err(AppError::Forbidden(
            "Desktop registration requires the Voxpery app".into(),
        ));
    }
    let client_ip = extract_client_ip(
        &state,
        &headers,
        connect_info.as_ref().map(|Extension(info)| info),
    );
    // Without a trusted client IP, share one wider bucket instead of skipping the limit.
    let (bucket, limit) = match client_ip.as_deref() {
        Some(ip) => (ip, 20),
        None => ("unknown", 200),
    };
    enforce_rate_limit(
        &state.redis,
        format!("auth:desktop_registration_start:{bucket}"),
        limit,
        Duration::from_secs(3600),
        "Too many registration attempts",
    )
    .await?;
    let redirect_path = safe_redirect_path(query.redirect.as_deref());
    let (secret, hash) = new_pending_secret();
    let csrf = Uuid::new_v4().simple().to_string();
    crate::services::privacy::cleanup_expired_desktop_registrations(&state.db).await?;
    sqlx::query("INSERT INTO pending_desktop_registrations (cookie_hash, csrf_token, return_origin, redirect_path, code_challenge) VALUES ($1,$2,$3,$4,$5)")
        .bind(hash)
        .bind(&csrf)
        .bind(origin)
        .bind(redirect_path)
        .bind(challenge)
        .execute(&state.db)
        .await?;
    let pending = Pending {
        csrf_token: csrf,
        return_origin: origin.to_string(),
        redirect_path: safe_redirect_path(query.redirect.as_deref()),
        code_challenge: challenge.to_string(),
    };
    let language = match query.language.as_deref() {
        Some(code) => TextLanguage::from_code(Some(code)),
        None => page_language(&headers),
    };
    let mut response = page(
        &state,
        language,
        &pending,
        None,
        [false; 3],
        Prefill::default(),
    );
    if let Some(cookie) = language_cookie(&state, query.language.as_deref()) {
        response.headers_mut().append(header::SET_COOKIE, cookie);
    }
    response.headers_mut().append(
        header::SET_COOKIE,
        HeaderValue::from_str(&cookie(&state, &secret, 600)).unwrap(),
    );
    Ok(response)
}

pub(super) async fn complete(
    State(state): State<Arc<AppState>>,
    connect_info: Option<Extension<ConnectInfo<SocketAddr>>>,
    headers: HeaderMap,
    Form(form): Form<RegistrationForm>,
) -> Result<Response, AppError> {
    let language = page_language(&headers);
    let hash = cookie_hash(&headers)?;
    enforce_rate_limit(
        &state.redis,
        format!("auth:desktop_registration:{hash}"),
        state.auth_rate_limit_max,
        Duration::from_secs(state.auth_rate_limit_window_secs),
        "Too many registration attempts",
    )
    .await?;
    let mut tx = state.db.begin().await?;
    let pending = sqlx::query_as::<_, Pending>("SELECT csrf_token, return_origin, redirect_path, code_challenge FROM pending_desktop_registrations WHERE cookie_hash=$1 AND expires_at>NOW() FOR UPDATE")
        .bind(&hash).fetch_optional(&mut *tx).await?
        .ok_or_else(|| AppError::Validation("Registration expired. Return to Voxpery and sign in again.".into()))?;
    if !valid_origin(&pending.return_origin) {
        return Err(AppError::Forbidden(
            "Invalid desktop registration origin".into(),
        ));
    }
    if !constant_time_eq(&pending.csrf_token, &form.csrf_token) {
        return Err(AppError::Forbidden("Cross-site request rejected".into()));
    }
    let accepted = [
        form.terms_accepted.as_deref() == Some("true"),
        form.privacy_notice_acknowledged.as_deref() == Some("true"),
        form.kvkk_notice_acknowledged.as_deref() == Some("true"),
    ];
    let prefill = Prefill {
        username: form.username.trim(),
        email: form.email.trim(),
        invite_code: form.invite_code.as_deref().map(str::trim).unwrap_or(""),
    };
    if let Err(error) = validate_current_legal_documents(
        accepted[0],
        form.terms_version.trim(),
        accepted[1],
        form.privacy_notice_version.trim(),
        accepted[2],
        form.kvkk_notice_version.trim(),
    ) {
        drop(tx);
        let current_versions = form.terms_version.trim() == current_terms_version()
            && form.privacy_notice_version.trim() == current_privacy_notice_version()
            && form.kvkk_notice_version.trim() == current_kvkk_notice_version();
        return Ok(page(
            &state,
            language,
            &pending,
            Some(&refusal_text(&error)),
            if current_versions {
                accepted
            } else {
                [false; 3]
            },
            prefill,
        ));
    }

    let typed_invite = form
        .invite_code
        .as_deref()
        .map(str::trim)
        .filter(|code| !code.is_empty());
    let invite_code =
        typed_invite.or_else(|| registration::invite_code_from_redirect(&pending.redirect_path));
    let account = match create_account(
        &state,
        &headers,
        connect_info.as_ref(),
        &form,
        invite_code,
        &mut tx,
    )
    .await
    {
        Ok(account) => account,
        Err(error) => {
            drop(tx);
            let Some(status) = recoverable_status(&error) else {
                return Err(error);
            };
            let message = match &error {
                AppError::Validation(message) | AppError::TooManyRequests(message) => {
                    message.clone()
                }
                _ => "An account with this username or email already exists".to_string(),
            };
            let mut response = page(
                &state,
                language,
                &pending,
                Some(&message),
                accepted,
                prefill,
            );
            *response.status_mut() = status;
            return Ok(response);
        }
    };
    sqlx::query("DELETE FROM pending_desktop_registrations WHERE cookie_hash=$1")
        .bind(&hash)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    announce_invited_join(&state, &account).await;
    let user = account.user;

    // Issue the single-use code only for a committed account.
    let token = generate_token(
        user.id,
        &user.username,
        user.token_version,
        &state.jwt_secret,
        state.jwt_expiration,
    )?;
    let code = match issue_desktop_oauth_code(&state, &token, &pending.code_challenge).await {
        Ok(code) => code,
        Err(error) => {
            // The account is committed and the pending context consumed: do not invite a retry
            // that would end in "expired" or "already exists"; send the user to sign in instead.
            tracing::warn!("Desktop registration handoff failed after account creation: {error}");
            if let Err(error) = ensure_default_server_join(&state.db, user.id).await {
                tracing::warn!("Default server join after desktop registration failed: {error}");
            }
            let mut response = account_created_page(language);
            response.headers_mut().append(
                header::SET_COOKIE,
                HeaderValue::from_str(&cookie(&state, "", 0)).unwrap(),
            );
            return Ok(response);
        }
    };
    if let Err(error) = ensure_default_server_join(&state.db, user.id).await {
        tracing::warn!("Default server join after desktop registration failed: {error}");
    }
    let redirect = format!(
        "{}{}",
        pending.return_origin,
        append_query_param(&pending.redirect_path, "code", &code)
    );
    let mut response = desktop_oauth_handoff_response(language, &redirect, true);
    response.headers_mut().append(
        header::SET_COOKIE,
        HeaderValue::from_str(&cookie(&state, "", 0)).unwrap(),
    );
    Ok(response)
}

/// Checks the submission and stores the account inside the caller's transaction.
async fn create_account(
    state: &Arc<AppState>,
    headers: &HeaderMap,
    connect_info: Option<&Extension<ConnectInfo<SocketAddr>>>,
    form: &RegistrationForm,
    invite_code: Option<&str>,
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
) -> Result<NewAccount, AppError> {
    if form.password != form.confirm_password {
        return Err(AppError::Validation("Passwords do not match".into()));
    }
    let client_ip = extract_client_ip(state, headers, connect_info.map(|Extension(info)| info));
    let signup = registration::prepare_password_signup(
        state,
        PasswordSignup {
            username: &form.username,
            email: &form.email,
            password: &form.password,
            captcha_token: form.captcha_token.as_deref(),
            client_ip: client_ip.as_deref(),
            invite_code,
        },
    )
    .await?;
    registration::insert_password_account(tx, signup).await
}

#[cfg(test)]
mod tests {
    use super::{account_created_page, safe_redirect_path, TextLanguage};

    #[test]
    fn account_created_page_points_to_sign_in_without_codes_or_scripts() {
        let response = account_created_page(TextLanguage::Turkish);
        assert_eq!(response.headers()["cache-control"], "no-store");
        let csp = response.headers()["content-security-policy"]
            .to_str()
            .unwrap();
        assert!(csp.contains("default-src 'none'") && !csp.contains("script-src"));
    }

    #[test]
    fn desktop_registration_keeps_redirects_on_the_app_origin() {
        assert_eq!(safe_redirect_path(Some("/app/friends")), "/app/friends");
        assert_eq!(safe_redirect_path(Some("//evil.example")), "/");
        assert_eq!(safe_redirect_path(Some("https://evil.example")), "/");
        assert_eq!(
            safe_redirect_path(Some("/safe\r\nLocation: https://evil.example")),
            "/"
        );
    }
}
