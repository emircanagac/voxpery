//! The list of an account's sign-ins and ending them.
use super::*;

const CHROME_ON_WINDOWS: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const SAFARI_ON_IPHONE: &str = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";

/// Signs in again and returns the Authorization header of the new session.
async fn sign_in(
    app: &mut axum::Router,
    state: &AppState,
    user_id: Uuid,
    password: &str,
    origin: &str,
    agent: &str,
) -> String {
    let username: String = sqlx::query_scalar("SELECT username FROM users WHERE id = $1")
        .bind(user_id)
        .fetch_one(&state.db)
        .await
        .unwrap();
    let request = Request::builder()
        .method("POST")
        .uri("/api/auth/login")
        .header("content-type", "application/json")
        .header("origin", origin)
        .header("user-agent", agent)
        .body(Body::from(
            json!({"identifier": username, "password": password}).to_string(),
        ))
        .unwrap();
    let (status, body) = oneshot(app, request).await;
    assert_eq!(status, StatusCode::OK);
    let body: serde_json::Value = serde_json::from_slice(&body).unwrap();
    format!("Bearer {}", body["token"].as_str().unwrap())
}

async fn list(app: &mut axum::Router, auth: &str) -> Vec<serde_json::Value> {
    let (status, body) = api_json(app, "GET", "/api/auth/sessions", auth, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body["sessions"].as_array().unwrap().clone()
}

async fn session_status(app: &mut axum::Router, auth: &str) -> StatusCode {
    let session = api_json(app, "GET", "/api/auth/session", auth, None)
        .await
        .0;
    // Both kinds of session check must agree.
    let servers = api_json(app, "GET", "/api/servers", auth, None).await.0;
    assert_eq!(session, servers);
    session
}

async fn close_code(stream: &mut TestWs) -> Option<u16> {
    tokio::time::timeout(std::time::Duration::from_secs(2), async {
        while let Some(Ok(message)) = stream.next().await {
            if let WsMessage::Close(frame) = message {
                return frame.map(|frame| u16::from(frame.code));
            }
        }
        None
    })
    .await
    .expect("the connection of an ended session stays open")
}

async fn add_push(state: &AppState, user_id: Uuid, session: Option<Uuid>) -> Uuid {
    sqlx::query_scalar(
        "INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, session_id)
         VALUES ($1, $2, 'key', 'auth', $3) RETURNING id",
    )
    .bind(user_id)
    .bind(format!("https://push.example/{}", Uuid::new_v4()))
    .bind(session)
    .fetch_one(&state.db)
    .await
    .unwrap()
}

async fn push_ids(state: &AppState, user_id: Uuid) -> Vec<Uuid> {
    sqlx::query_scalar("SELECT id FROM push_subscriptions WHERE user_id = $1 ORDER BY created_at")
        .bind(user_id)
        .fetch_all(&state.db)
        .await
        .unwrap()
}

#[tokio::test]
async fn an_account_sees_its_sign_ins_and_can_end_one_at_once() {
    let (mut app, state) = setup_app().await;
    let (_, user_id, password) = register_named_user(&mut app, "sessions").await;
    let here = sign_in(
        &mut app,
        &state,
        user_id,
        password,
        "http://localhost:5173",
        CHROME_ON_WINDOWS,
    )
    .await;
    let desktop = sign_in(
        &mut app,
        &state,
        user_id,
        password,
        "http://tauri.localhost",
        CHROME_ON_WINDOWS,
    )
    .await;
    let phone = sign_in(
        &mut app,
        &state,
        user_id,
        password,
        "http://localhost:5173",
        SAFARI_ON_IPHONE,
    )
    .await;

    let sessions = list(&mut app, &here).await;
    // The registration opened one too.
    assert_eq!(sessions.len(), 4);
    assert_eq!(sessions[0]["current"], true);
    assert_eq!(sessions[0]["active"], true);
    assert_eq!(sessions[0]["client"], "chrome");
    assert_eq!(sessions[0]["platform"], "windows");
    assert_eq!(sessions.iter().filter(|s| s["current"] == true).count(), 1);
    let named = |client: &str, platform: &str| {
        sessions
            .iter()
            .find(|s| s["client"] == client && s["platform"] == platform)
            .unwrap_or_else(|| panic!("no {client} on {platform}: {sessions:?}"))
            .clone()
    };
    named("app", "windows");
    let phone_id = named("safari", "iphone")["id"]
        .as_str()
        .unwrap()
        .to_string();
    // Nothing but the coarse names, dates and marks reaches the account or the database.
    let mut fields: Vec<_> = sessions[0].as_object().unwrap().keys().cloned().collect();
    fields.sort();
    assert_eq!(
        fields,
        [
            "active",
            "client",
            "created_at",
            "current",
            "id",
            "last_used_at",
            "platform"
        ]
    );
    let stored: String = sqlx::query_scalar(
        "SELECT string_agg(to_jsonb(s)::text, ' ') FROM user_sessions s WHERE user_id = $1",
    )
    .bind(user_id)
    .fetch_one(&state.db)
    .await
    .unwrap();
    assert!(!stored.contains("Mozilla") && !stored.contains("127.0.0.1"));

    let addr = spawn_ws_app(&state).await;
    let mut phone_ws = connect_ws(addr, &phone).await;
    let mut desktop_ws = connect_ws(addr, &desktop).await;
    let phone_push = add_push(&state, user_id, Some(phone_id.parse().unwrap())).await;
    let old_push = add_push(&state, user_id, None).await;

    let (_, stranger_id, _) = register_named_user(&mut app, "sessions_other").await;
    let (stranger, _, _) = register_named_user(&mut app, "sessions_third").await;
    assert_ne!(stranger_id, user_id);
    let uri = format!("/api/auth/sessions/{phone_id}");
    assert_eq!(
        api_json(&mut app, "DELETE", &uri, &stranger, None).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(session_status(&mut app, &phone).await, StatusCode::OK);

    let started = std::time::Instant::now();
    assert_eq!(
        api_json(&mut app, "DELETE", &uri, &here, None).await.0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(close_code(&mut phone_ws).await, Some(4001));
    assert!(started.elapsed() < std::time::Duration::from_secs(1));
    assert_eq!(
        session_status(&mut app, &phone).await,
        StatusCode::UNAUTHORIZED
    );
    // Ending it again changes nothing, and the other devices go on.
    assert_eq!(
        api_json(&mut app, "DELETE", &uri, &here, None).await.0,
        StatusCode::NOT_FOUND
    );
    ws_barrier(&mut desktop_ws).await;
    assert_eq!(session_status(&mut app, &desktop).await, StatusCode::OK);
    assert_eq!(list(&mut app, &here).await.len(), 3);
    let left = push_ids(&state, user_id).await;
    assert!(!left.contains(&phone_push) && left.contains(&old_push));
}

#[tokio::test]
async fn signing_out_all_others_keeps_only_the_asking_device() {
    let (mut app, state) = setup_app().await;
    let (first, user_id, password) = register_named_user(&mut app, "sessions_all").await;
    let here = sign_in(
        &mut app,
        &state,
        user_id,
        password,
        "http://localhost:5173",
        CHROME_ON_WINDOWS,
    )
    .await;
    let token = |issued_ago: i64| {
        let now = voxpery_server::timestamp::Timestamp::now().timestamp();
        let claims = json!({
            "sub": user_id, "username": "someone", "ver": 0,
            "iat": now - issued_ago, "exp": now + 3600, "jti": Uuid::new_v4().simple().to_string(),
        });
        let token = jsonwebtoken::encode(
            &jsonwebtoken::Header::default(),
            &claims,
            &jsonwebtoken::EncodingKey::from_secret(state.jwt_secret.as_bytes()).unwrap(),
        )
        .unwrap();
        format!("Bearer {token}")
    };
    // Tokens from before the list have no row: one is used and joins the list, one is not.
    let (listed, unlisted) = (token(100), token(200));
    assert_eq!(session_status(&mut app, &listed).await, StatusCode::OK);
    let sessions = list(&mut app, &here).await;
    assert_eq!(sessions.len(), 3);
    let here_id: Uuid = sessions[0]["id"].as_str().unwrap().parse().unwrap();

    let addr = spawn_ws_app(&state).await;
    let mut first_ws = connect_ws(addr, &first).await;
    let mut here_ws = connect_ws(addr, &here).await;
    let here_push = add_push(&state, user_id, Some(here_id)).await;
    add_push(&state, user_id, None).await;

    let (status, body) = api_json(&mut app, "DELETE", "/api/auth/sessions", &here, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["signed_out"], 2);
    assert_eq!(close_code(&mut first_ws).await, Some(4001));
    for ended in [&first, &listed, &unlisted] {
        assert_eq!(
            session_status(&mut app, ended).await,
            StatusCode::UNAUTHORIZED
        );
    }
    ws_barrier(&mut here_ws).await;
    assert_eq!(session_status(&mut app, &here).await, StatusCode::OK);
    assert_eq!(list(&mut app, &here).await.len(), 1);
    assert_eq!(push_ids(&state, user_id).await, [here_push]);

    // A later sign-in is not affected.
    let later = sign_in(
        &mut app,
        &state,
        user_id,
        password,
        "http://localhost:5173",
        SAFARI_ON_IPHONE,
    )
    .await;
    assert_eq!(session_status(&mut app, &later).await, StatusCode::OK);
    assert_eq!(list(&mut app, &here).await.len(), 2);

    // Signing out takes the device off the list and ends its notifications.
    let later_id: Uuid = list(&mut app, &later).await[0]["id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    add_push(&state, user_id, Some(later_id)).await;
    api_json(&mut app, "POST", "/api/auth/logout", &later, None).await;
    assert_eq!(list(&mut app, &here).await.len(), 1);
    assert_eq!(push_ids(&state, user_id).await, [here_push]);
}

#[tokio::test]
async fn the_last_use_is_kept_and_ended_sign_ins_are_cleaned_up() {
    let (mut app, state) = setup_app().await;
    let (auth, user_id, password) = register_named_user(&mut app, "sessions_use").await;
    let other = sign_in(
        &mut app,
        &state,
        user_id,
        password,
        "http://localhost:5173",
        SAFARI_ON_IPHONE,
    )
    .await;
    let age = |minutes: i32| {
        let db = state.db.clone();
        async move {
            sqlx::query(
                "UPDATE user_sessions SET last_used_at = NOW() - make_interval(mins => $2)
                 WHERE user_id = $1",
            )
            .bind(user_id)
            .bind(minutes)
            .execute(&db)
            .await
            .unwrap();
        }
    };
    let ages = || {
        let db = state.db.clone();
        async move {
            sqlx::query_scalar::<_, i32>(
                "SELECT (EXTRACT(EPOCH FROM NOW() - last_used_at) / 60)::int4 FROM user_sessions
                 WHERE user_id = $1 ORDER BY 1",
            )
            .bind(user_id)
            .fetch_all(&db)
            .await
            .unwrap()
        }
    };
    // Written at most every few minutes.
    age(2).await;
    assert_eq!(session_status(&mut app, &auth).await, StatusCode::OK);
    assert_eq!(ages().await, [2, 2]);
    age(60).await;
    let sessions = list(&mut app, &auth).await;
    assert_eq!(ages().await, [0, 60]);
    assert_eq!(sessions[1]["active"], false);
    // An open connection keeps its sign-in in use without any request.
    let addr = spawn_ws_app(&state).await;
    let mut ws = connect_ws(addr, &other).await;
    ws_barrier(&mut ws).await;
    assert_eq!(ages().await, [0, 0]);
    age(60).await;
    ws_barrier(&mut ws).await;
    assert_eq!(ages().await, [0, 60]);

    let other_id: Uuid = list(&mut app, &other).await[0]["id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    let push = add_push(&state, user_id, Some(other_id)).await;
    sqlx::query("UPDATE user_sessions SET expires_at = NOW() - INTERVAL '2 hours' WHERE id = $1")
        .bind(other_id)
        .execute(&state.db)
        .await
        .unwrap();
    assert_eq!(list(&mut app, &auth).await.len(), 1);
    voxpery_server::services::sessions::purge_ended(&state.db)
        .await
        .unwrap();
    let rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM user_sessions WHERE user_id = $1")
        .bind(user_id)
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(rows, 1);
    // A sign-in that ran out by itself keeps its browser's notifications, as before.
    assert_eq!(push_ids(&state, user_id).await, [push]);

    // A changed password ends every sign-in, their rows and their browsers' notifications.
    let (status, _) = api_json(
        &mut app,
        "POST",
        "/api/auth/change-password",
        &auth,
        Some(json!({"old_password": password, "new_password": "An0ther-password-now"})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM user_sessions WHERE user_id = $1")
        .bind(user_id)
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(rows, 0);
    assert!(push_ids(&state, user_id).await.is_empty());
}

#[tokio::test]
async fn a_first_password_moves_the_device_to_its_new_session() {
    let (mut app, state) = setup_app().await;
    let (_, user_id, password) = register_named_user(&mut app, "sessions_google").await;
    let here = sign_in(
        &mut app,
        &state,
        user_id,
        password,
        "http://localhost:5173",
        CHROME_ON_WINDOWS,
    )
    .await;
    sqlx::query("UPDATE users SET google_id = $2, password_hash = 'oauth' WHERE id = $1")
        .bind(user_id)
        .bind(Uuid::new_v4().to_string())
        .execute(&state.db)
        .await
        .unwrap();
    let old_id: Uuid = list(&mut app, &here).await[0]["id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    let push = add_push(&state, user_id, Some(old_id)).await;
    let (status, body) = api_json(
        &mut app,
        "POST",
        "/api/auth/set-password",
        &here,
        Some(json!({"new_password": "An0ther-password-now"})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let moved = format!("Bearer {}", body["token"].as_str().unwrap());
    assert_eq!(
        session_status(&mut app, &here).await,
        StatusCode::UNAUTHORIZED
    );
    let sessions = list(&mut app, &moved).await;
    assert_eq!(sessions.len(), 1);
    assert_eq!(push_ids(&state, user_id).await, [push]);
    let (_, session) = api_json(&mut app, "GET", "/api/auth/session", &moved, None).await;
    assert_eq!(session["session_id"], sessions[0]["id"]);
}
