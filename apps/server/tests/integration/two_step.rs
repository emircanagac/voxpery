//! Two-step sign-in: turning it on and off, and the code step of every way to sign in.
use super::*;
use hmac::{Hmac, KeyInit, Mac};

const NEW_PASSWORD: &str = "An0ther-password-now";

fn from_base32(text: &str) -> Vec<u8> {
    let (mut bits, mut count, mut out) = (0u32, 0, Vec::new());
    for c in text.bytes() {
        let value = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
            .iter()
            .position(|a| *a == c)
            .unwrap() as u32;
        bits = bits << 5 | value;
        count += 5;
        if count >= 8 {
            count -= 8;
            out.push((bits >> count) as u8);
            bits &= (1 << count) - 1;
        }
    }
    out
}

/// What an authenticator app shows `ahead` steps from now.
fn app_code(key: &str, ahead: i64) -> String {
    let step = voxpery_server::timestamp::Timestamp::now().timestamp() / 30 + ahead;
    let mut mac = Hmac::<sha1::Sha1>::new_from_slice(&from_base32(key)).unwrap();
    mac.update(&step.to_be_bytes());
    let digest = mac.finalize().into_bytes();
    let offset = (digest[19] & 15) as usize;
    let value = u32::from_be_bytes(digest[offset..offset + 4].try_into().unwrap()) & 0x7fff_ffff;
    format!("{:06}", value % 1_000_000)
}

/// A code the app never shows around now.
fn wrong_code(key: &str) -> String {
    let near: Vec<_> = (-3..=3).map(|ahead| app_code(key, ahead)).collect();
    (0..)
        .map(|n| format!("{n:06}"))
        .find(|code| !near.contains(code))
        .unwrap()
}

struct Account {
    auth: String,
    id: Uuid,
    username: String,
    password: &'static str,
    key: String,
    recovery: Vec<String>,
}

/// An account with two-step sign-in on, whose app code was not used yet.
async fn account_with_two_steps(app: &mut axum::Router, state: &AppState, label: &str) -> Account {
    let (auth, id, password) = register_named_user(app, label).await;
    let username = sqlx::query_scalar("SELECT username FROM users WHERE id = $1")
        .bind(id)
        .fetch_one(&state.db)
        .await
        .unwrap();
    let (status, setup) = api_json(app, "POST", "/api/auth/two-step/setup", &auth, None).await;
    assert_eq!(status, StatusCode::OK, "{setup}");
    let key = setup["key"].as_str().unwrap().to_string();
    assert!(setup["uri"].as_str().unwrap().contains(&key));
    let (status, body) = api_json(
        app,
        "POST",
        "/api/auth/two-step/enable",
        &auth,
        Some(json!({"password": password, "code": app_code(&key, 0)})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let recovery = body["recovery_codes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|code| code.as_str().unwrap().to_string())
        .collect();
    let account = Account {
        auth,
        id,
        username,
        password,
        key,
        recovery,
    };
    forget_used_code(state, account.id).await;
    account
}

/// As if the last code had been used long ago.
async fn forget_used_code(state: &AppState, id: Uuid) {
    sqlx::query("UPDATE user_two_step SET last_used_step = 0 WHERE user_id = $1")
        .bind(id)
        .execute(&state.db)
        .await
        .unwrap();
}

async fn post(
    app: &axum::Router,
    uri: &str,
    body: serde_json::Value,
) -> (StatusCode, serde_json::Value, bool) {
    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(uri)
                .header("content-type", "application/json")
                .body(Body::from(body.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let cookie = response.headers().contains_key("set-cookie");
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (status, serde_json::from_slice(&bytes).unwrap(), cookie)
}

/// Signs in with the password and returns the challenge of the code step.
async fn challenge(app: &axum::Router, account: &Account, password: &str) -> String {
    let (status, body, cookie) = post(
        app,
        "/api/auth/login",
        json!({"identifier": account.username, "password": password}),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    assert_eq!(body["code"], "TWO_STEP_REQUIRED");
    assert!(!cookie && body.get("token").is_none() && body.get("user").is_none());
    body["challenge"].as_str().unwrap().to_string()
}

async fn send_code(
    app: &axum::Router,
    challenge: &str,
    code: &str,
) -> (StatusCode, serde_json::Value, bool) {
    post(
        app,
        "/api/auth/login/two-step",
        json!({"challenge": challenge, "code": code}),
    )
    .await
}

#[tokio::test]
async fn turning_it_on_needs_the_password_and_a_code_of_the_new_key() {
    let (mut app, state) = setup_app().await;
    let (auth, id, password) = register_named_user(&mut app, "two_step_on").await;
    let status = |body: &serde_json::Value| {
        (
            body["enabled"].as_bool().unwrap(),
            body["recovery_codes_left"].as_i64().unwrap(),
        )
    };
    let (_, before) = api_json(&mut app, "GET", "/api/auth/two-step", &auth, None).await;
    assert_eq!(status(&before), (false, 0));

    let enable = "/api/auth/two-step/enable";
    let (code, _) = api_json(
        &mut app,
        "POST",
        enable,
        &auth,
        Some(json!({"password": password, "code": "123456"})),
    )
    .await;
    assert_eq!(code, StatusCode::BAD_REQUEST, "no setup was started");
    let (_, setup) = api_json(&mut app, "POST", "/api/auth/two-step/setup", &auth, None).await;
    let key = setup["key"].as_str().unwrap();
    for (password, code, expected) in [
        ("wrong-password", app_code(key, 0), StatusCode::FORBIDDEN),
        (password, wrong_code(key), StatusCode::BAD_REQUEST),
        (password, "k7qm-4trx".into(), StatusCode::BAD_REQUEST),
    ] {
        let (status, body) = api_json(
            &mut app,
            "POST",
            enable,
            &auth,
            Some(json!({"password": password, "code": code})),
        )
        .await;
        assert_eq!(status, expected, "{body}");
    }
    let (_, still_off) = api_json(&mut app, "GET", "/api/auth/two-step", &auth, None).await;
    assert_eq!(status(&still_off), (false, 0));

    let (ok, body) = api_json(
        &mut app,
        "POST",
        enable,
        &auth,
        Some(json!({"password": password, "code": app_code(key, 0)})),
    )
    .await;
    assert_eq!(ok, StatusCode::OK, "{body}");
    assert_eq!(body["recovery_codes"].as_array().unwrap().len(), 10);
    let (_, on) = api_json(&mut app, "GET", "/api/auth/two-step", &auth, None).await;
    assert_eq!(status(&on), (true, 10));
    let (again, _) = api_json(&mut app, "POST", "/api/auth/two-step/setup", &auth, None).await;
    assert_eq!(again, StatusCode::CONFLICT);

    // Neither the key nor a recovery code is stored readably.
    let stored: String = sqlx::query_scalar(
        "SELECT encode(secret, 'escape') || (
             SELECT string_agg(encode(code_hash, 'escape'), ' ') FROM user_recovery_codes c
             WHERE c.user_id = t.user_id)
         FROM user_two_step t WHERE user_id = $1",
    )
    .bind(id)
    .fetch_one(&state.db)
    .await
    .unwrap();
    assert!(!stored.contains(key));
    assert!(!stored.contains(&body["recovery_codes"][0].as_str().unwrap().replace('-', "")));
}

#[tokio::test]
async fn an_unverified_address_cannot_be_locked_with_a_code() {
    let (mut app, state) = setup_app_with_auth_features(true, false).await;
    let (auth, id, _) = register_named_user(&mut app, "two_step_mail").await;
    let setup = "/api/auth/two-step/setup";
    assert_eq!(
        api_json(&mut app, "POST", setup, &auth, None).await.0,
        StatusCode::BAD_REQUEST
    );
    sqlx::query("UPDATE users SET email_verified = TRUE WHERE id = $1")
        .bind(id)
        .execute(&state.db)
        .await
        .unwrap();
    assert_eq!(
        api_json(&mut app, "POST", setup, &auth, None).await.0,
        StatusCode::OK
    );
}

#[tokio::test]
async fn a_password_sign_in_asks_for_a_code_and_takes_each_code_once() {
    let (mut app, state) = setup_app().await;
    let account = account_with_two_steps(&mut app, &state, "two_step_in").await;

    // A wrong password is answered as for every account.
    let (status, body, _) = post(
        &app,
        "/api/auth/login",
        json!({"identifier": account.username, "password": "wrong-password"}),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert!(body.get("challenge").is_none());

    let first = challenge(&app, &account, account.password).await;
    let (status, _, cookie) = send_code(&app, &first, &wrong_code(&account.key)).await;
    assert_eq!((status, cookie), (StatusCode::FORBIDDEN, false));
    // Two sign-ins at the same moment with the same code: one gets in.
    let second = challenge(&app, &account, account.password).await;
    let code = app_code(&account.key, 0);
    let (one, two) = tokio::join!(
        send_code(&app, &first, &code),
        send_code(&app, &second, &code)
    );
    let mut results = [one, two];
    results.sort_by_key(|(status, ..)| *status);
    assert_eq!(results[0].0, StatusCode::OK, "{results:?}");
    assert!(results[0].2, "browsers get their cookie");
    assert_eq!(results[1].0, StatusCode::FORBIDDEN);
    let token = format!("Bearer {}", results[0].1["token"].as_str().unwrap());
    assert_eq!(
        api_json(&mut app, "GET", "/api/servers", &token, None)
            .await
            .0,
        StatusCode::OK
    );

    // The code stays used for later sign-ins, and a finished sign-in cannot be finished again.
    let third = challenge(&app, &account, account.password).await;
    assert_eq!(
        send_code(&app, &third, &code).await.0,
        StatusCode::FORBIDDEN
    );
    let recovery = &account.recovery[0];
    assert_eq!(
        send_code(&app, &third, &recovery.to_uppercase()).await.0,
        StatusCode::OK
    );
    let (status, body, _) = send_code(&app, &third, &account.recovery[1]).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body["code"], "TWO_STEP_EXPIRED");
    let fourth = challenge(&app, &account, account.password).await;
    assert_eq!(
        send_code(&app, &fourth, recovery).await.0,
        StatusCode::FORBIDDEN
    );
    let (_, left) = api_json(&mut app, "GET", "/api/auth/two-step", &account.auth, None).await;
    assert_eq!(left["recovery_codes_left"], 9);
}

#[tokio::test]
async fn guessing_codes_ends_the_sign_in_and_then_the_guessing() {
    let (mut app, state) = setup_app().await;
    let account = account_with_two_steps(&mut app, &state, "two_step_guess").await;
    let wrong = wrong_code(&account.key);
    for _ in 0..2 {
        let pending = challenge(&app, &account, account.password).await;
        for _ in 0..5 {
            let (status, body, _) = send_code(&app, &pending, &wrong).await;
            assert_eq!(status, StatusCode::FORBIDDEN);
            assert!(body.get("code").is_none());
        }
        let (_, body, _) = send_code(&app, &pending, &app_code(&account.key, 0)).await;
        assert_eq!(body["code"], "TWO_STEP_EXPIRED");
    }
    // Ten wrong codes: even the right one has to wait now, but a recovery code lets the owner in.
    let pending = challenge(&app, &account, account.password).await;
    let (status, ..) = send_code(&app, &pending, &app_code(&account.key, 0)).await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(
        send_code(&app, &pending, &account.recovery[0]).await.0,
        StatusCode::OK
    );
    // Refused tries do not eat into the limit of the day.
    let mut redis = state.redis.connection().await.unwrap();
    let day: i64 = redis::cmd("GET")
        .arg(format!("auth:two_step:wrong_app:{}:day", account.id))
        .query_async(&mut redis)
        .await
        .unwrap();
    assert_eq!(day, 10);

    for bad in ["", "x", &"a".repeat(32), &"0".repeat(5000)] {
        let (status, body, _) = send_code(&app, bad, "123456").await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        assert_eq!(body["code"], "TWO_STEP_EXPIRED");
    }
}

#[tokio::test]
async fn a_new_password_does_not_skip_the_code_and_ends_waiting_sign_ins() {
    let (mut app, state) = setup_app_with_auth_features(false, true).await;
    let account = account_with_two_steps(&mut app, &state, "two_step_reset").await;
    let waiting = challenge(&app, &account, account.password).await;

    let token = seed_password_reset_token(
        &state,
        account.id,
        voxpery_server::timestamp::Timestamp::now() + time::Duration::minutes(10),
    )
    .await;
    let (status, body) = oneshot(&mut app, reset_password_request(&token, NEW_PASSWORD)).await;
    assert_eq!(status, StatusCode::OK);
    assert!(!String::from_utf8_lossy(&body).contains("eyJ"));

    let (_, body, _) = send_code(&app, &waiting, &app_code(&account.key, 0)).await;
    assert_eq!(body["code"], "TWO_STEP_EXPIRED");
    let pending = challenge(&app, &account, NEW_PASSWORD).await;
    // The refused sign-in did not use the code up.
    assert_eq!(
        send_code(&app, &pending, &app_code(&account.key, 0))
            .await
            .0,
        StatusCode::OK
    );
}

#[tokio::test]
async fn a_google_sign_in_asks_for_the_code_before_it_links_or_opens_anything() {
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    let (mut app, state) = setup_app().await;
    let account = account_with_two_steps(&mut app, &state, "two_step_google").await;
    let google_id = Uuid::new_v4().to_string();
    let email: String = sqlx::query_scalar("SELECT email FROM users WHERE id = $1")
        .bind(account.id)
        .fetch_one(&state.db)
        .await
        .unwrap();
    // What the Google callback leaves for the desktop app.
    let verifier = "a".repeat(64);
    let code = Uuid::new_v4().simple().to_string();
    let mut redis = state.redis.connection().await.unwrap();
    redis::cmd("SET")
        .arg(format!("auth:oauth:desktop_code:{code}"))
        .arg(
            json!({
                "sign_in": {
                    "user_id": account.id,
                    "token_version": 0,
                    "google_link": {"google_id": google_id, "email": email},
                },
                "code_challenge": URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes())),
            })
            .to_string(),
        )
        .arg("EX")
        .arg(90)
        .query_async::<()>(&mut redis)
        .await
        .unwrap();
    let google_state = || {
        let db = state.db.clone();
        async move {
            sqlx::query_as::<_, (Option<String>, i64, i64)>(
                "SELECT google_id, token_version,
                        (SELECT COUNT(*) FROM user_sessions s WHERE s.user_id = u.id)
                 FROM users u WHERE id = $1",
            )
            .bind(account.id)
            .fetch_one(&db)
            .await
            .unwrap()
        }
    };
    let before = google_state().await;
    let (status, body) = oneshot(&mut app, desktop_exchange_request(&code, &verifier)).await;
    let body: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body["code"], "TWO_STEP_REQUIRED");
    assert_eq!(google_state().await, before);
    assert_eq!(before.0, None);
    let pending = body["challenge"].as_str().unwrap();
    send_code(&app, pending, &wrong_code(&account.key)).await;
    assert_eq!(google_state().await, before);

    let (status, body, _) = send_code(&app, pending, &app_code(&account.key, 0)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["user"]["google_connected"], true);
    let (linked, version, sessions) = google_state().await;
    assert_eq!(linked, Some(google_id));
    assert_eq!(version, 1);
    assert_eq!(sessions, 1, "linking ended the earlier sign-ins");
    let token = format!("Bearer {}", body["token"].as_str().unwrap());
    assert_eq!(
        api_json(&mut app, "GET", "/api/servers", &token, None)
            .await
            .0,
        StatusCode::OK
    );
}

#[tokio::test]
async fn an_account_without_a_password_turns_it_on_after_a_recent_google_sign_in() {
    let (mut app, state) = setup_app().await;
    let (auth, id, _) = register_named_user(&mut app, "two_step_nopass").await;
    sqlx::query("UPDATE users SET google_id = $2, password_hash = 'oauth' WHERE id = $1")
        .bind(id)
        .bind(Uuid::new_v4().to_string())
        .execute(&state.db)
        .await
        .unwrap();
    let (_, setup) = api_json(&mut app, "POST", "/api/auth/two-step/setup", &auth, None).await;
    let key = setup["key"].as_str().unwrap();
    let now = voxpery_server::timestamp::Timestamp::now().timestamp();
    let old = jsonwebtoken::encode(
        &jsonwebtoken::Header::default(),
        &json!({"sub": id, "username": "x", "ver": 0, "iat": now - 3600, "exp": now + 3600}),
        &jsonwebtoken::EncodingKey::from_secret(state.jwt_secret.as_bytes()).unwrap(),
    )
    .unwrap();
    let enable = "/api/auth/two-step/enable";
    let proof = json!({"code": app_code(key, 0)});
    let old = format!("Bearer {old}");
    for uri in ["/api/auth/two-step/setup", enable] {
        let (status, body) = api_json(&mut app, "POST", uri, &old, Some(proof.clone())).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        assert_eq!(body["code"], "REAUTH_REQUIRED");
    }
    let (status, body) = api_json(&mut app, "POST", enable, &auth, Some(proof)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    // Without a password the code alone turns it off again.
    let recovery = body["recovery_codes"][0].as_str().unwrap();
    let (status, _) = api_json(
        &mut app,
        "POST",
        "/api/auth/two-step/disable",
        &auth,
        Some(json!({"code": recovery})),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn turning_it_off_and_new_recovery_codes_need_both_steps() {
    let (mut app, state) = setup_app().await;
    let account = account_with_two_steps(&mut app, &state, "two_step_off").await;
    let renew = "/api/auth/two-step/recovery-codes";
    let disable = "/api/auth/two-step/disable";
    for uri in [renew, disable] {
        for proof in [
            json!({"code": app_code(&account.key, 0), "password": null}),
            json!({"code": wrong_code(&account.key), "password": account.password}),
        ] {
            let (status, body) = api_json(&mut app, "POST", uri, &account.auth, Some(proof)).await;
            assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
        }
    }
    let proof = json!({"code": app_code(&account.key, 0), "password": account.password});
    let (status, body) =
        api_json(&mut app, "POST", renew, &account.auth, Some(proof.clone())).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let new = body["recovery_codes"][0].as_str().unwrap();
    // The code of that change is used up, and the earlier recovery codes stopped working.
    for code in [proof["code"].as_str().unwrap(), &account.recovery[0]] {
        let (status, _) = api_json(
            &mut app,
            "POST",
            disable,
            &account.auth,
            Some(json!({"code": code, "password": account.password})),
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN);
    }
    let (status, body) = api_json(
        &mut app,
        "POST",
        disable,
        &account.auth,
        Some(json!({"code": new, "password": account.password})),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    let (status, ..) = post(
        &app,
        "/api/auth/login",
        json!({"identifier": account.username, "password": account.password}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let rows: i64 = sqlx::query_scalar(
        "SELECT (SELECT COUNT(*) FROM user_two_step WHERE user_id = $1)
              + (SELECT COUNT(*) FROM user_recovery_codes WHERE user_id = $1)",
    )
    .bind(account.id)
    .fetch_one(&state.db)
    .await
    .unwrap();
    assert_eq!(rows, 0);
}

#[tokio::test]
async fn recovery_codes_outlive_a_changed_server_key() {
    let (mut app, state) = setup_app().await;
    let account = account_with_two_steps(&mut app, &state, "two_step_key").await;
    // As after a change of the key: the stored secret no longer opens.
    sqlx::query("UPDATE user_two_step SET secret = $2 WHERE user_id = $1")
        .bind(account.id)
        .bind(vec![7u8; 48])
        .execute(&state.db)
        .await
        .unwrap();
    let pending = challenge(&app, &account, account.password).await;
    let (status, body, _) = send_code(&app, &pending, &app_code(&account.key, 0)).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{body}");
    assert_eq!(
        send_code(&app, &pending, &account.recovery[0]).await.0,
        StatusCode::OK
    );
}
