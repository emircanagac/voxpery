use super::*;

struct BotFixture {
    owner_auth: String,
    server_id: Uuid,
    channel_id: Uuid,
    bot_id: Uuid,
    bot_auth: String,
}

fn bot_name() -> String {
    format!("bot{}", &Uuid::new_v4().simple().to_string()[..12])
}

async fn first_text_channel(state: &AppState, server_id: Uuid) -> Uuid {
    sqlx::query_scalar(
        "SELECT id FROM channels WHERE server_id = $1 AND channel_type = 'text' LIMIT 1",
    )
    .bind(server_id)
    .fetch_one(&state.db)
    .await
    .unwrap()
}

async fn setup_bot(app: &mut axum::Router, state: &AppState) -> BotFixture {
    let (owner_auth, _, _) = register_named_user(app, "botowner").await;
    let (status, server) = api_json(
        app,
        "POST",
        "/api/servers",
        &owner_auth,
        Some(json!({ "name": "Bot server" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{server}");
    let server_id: Uuid = server["id"].as_str().unwrap().parse().unwrap();
    let (status, bot) = api_json(
        app,
        "POST",
        &format!("/api/servers/{server_id}/bots"),
        &owner_auth,
        Some(json!({ "username": bot_name() })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{bot}");
    BotFixture {
        owner_auth,
        server_id,
        channel_id: first_text_channel(state, server_id).await,
        bot_id: bot["user_id"].as_str().unwrap().parse().unwrap(),
        bot_auth: format!("Bearer {}", bot["token"].as_str().unwrap()),
    }
}

async fn invite_code(state: &AppState, server_id: Uuid) -> String {
    sqlx::query_scalar("SELECT invite_code FROM servers WHERE id = $1")
        .bind(server_id)
        .fetch_one(&state.db)
        .await
        .unwrap()
}

async fn user_exists(state: &AppState, user_id: Uuid) -> bool {
    sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM users WHERE id = $1)")
        .bind(user_id)
        .fetch_one(&state.db)
        .await
        .unwrap()
}

#[tokio::test]
async fn a_bot_reads_and_writes_in_its_server_with_its_token() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let bot = setup_bot(&mut app, &state).await;
    let (server_id, channel_id) = (bot.server_id, bot.channel_id);

    let (status, me) = api_json(&mut app, "GET", "/api/bots/me", &bot.bot_auth, None).await;
    assert_eq!(status, StatusCode::OK, "{me}");
    assert_eq!(me["user_id"], bot.bot_id.to_string());
    assert_eq!(me["server_id"], server_id.to_string());

    for path in [
        "/api/servers".to_string(),
        format!("/api/servers/{server_id}"),
        format!("/api/servers/{server_id}/channels"),
        format!("/api/servers/{server_id}/channels/{channel_id}/members"),
    ] {
        let (status, body) = api_json(&mut app, "GET", &path, &bot.bot_auth, None).await;
        assert_eq!(status, StatusCode::OK, "{path}: {body}");
    }

    let messages = format!("/api/messages/{channel_id}");
    let (status, sent) = api_json(
        &mut app,
        "POST",
        &messages,
        &bot.bot_auth,
        Some(json!({ "content": "beep" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{sent}");
    assert_eq!(sent["author"]["is_bot"], true);

    // People see the bot marked as one, in messages and in the member list.
    let (_, history) = api_json(&mut app, "GET", &messages, &bot.owner_auth, None).await;
    assert_eq!(history[0]["content"], "beep");
    assert_eq!(history[0]["author"]["is_bot"], true);
    let (_, detail) = api_json(
        &mut app,
        "GET",
        &format!("/api/servers/{server_id}"),
        &bot.owner_auth,
        None,
    )
    .await;
    for member in detail["members"].as_array().unwrap() {
        assert_eq!(
            member["is_bot"],
            member["user_id"] == bot.bot_id.to_string()
        );
    }

    // Only a digest of the token is stored, and listing bots never returns one.
    let stored: String =
        sqlx::query_scalar("SELECT token_hash FROM server_bots WHERE user_id = $1")
            .bind(bot.bot_id)
            .fetch_one(&state.db)
            .await
            .unwrap();
    let token = bot.bot_auth.trim_start_matches("Bearer ");
    assert!(!stored.contains(token));
    let (_, listed) = api_json(
        &mut app,
        "GET",
        &format!("/api/servers/{server_id}/bots"),
        &bot.owner_auth,
        None,
    )
    .await;
    assert_eq!(listed[0]["is_member"], true);
    assert!(listed[0].get("token").is_none() && listed[0].get("token_hash").is_none());
}

#[tokio::test]
async fn a_bot_token_reaches_nothing_else() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let bot = setup_bot(&mut app, &state).await;
    let other = setup_bot(&mut app, &state).await;
    let server_id = bot.server_id;

    for (method, path, body) in [
        ("GET", "/api/auth/me".to_string(), None),
        ("GET", "/api/friends".to_string(), None),
        ("GET", "/api/dm/channels".to_string(), None),
        (
            "POST",
            "/api/servers".to_string(),
            Some(json!({ "name": "x" })),
        ),
        ("DELETE", format!("/api/servers/{server_id}"), None),
        (
            "PATCH",
            format!("/api/servers/{server_id}"),
            Some(json!({ "name": "x" })),
        ),
        ("GET", format!("/api/servers/{server_id}/bots"), None),
        ("GET", format!("/api/servers/{server_id}/audit-log"), None),
        ("POST", format!("/api/servers/{server_id}/leave"), None),
        (
            "POST",
            "/api/servers/join".to_string(),
            Some(json!({ "invite_code": invite_code(&state, other.server_id).await })),
        ),
    ] {
        let (status, body) = api_json(&mut app, method, &path, &bot.bot_auth, body).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "{method} {path}: {body}");
    }

    // Another server's channel is closed to it, and so is a channel its roles cannot send in.
    let send = |channel_id: Uuid| format!("/api/messages/{channel_id}");
    let hello = Some(json!({ "content": "hi" }));
    let (status, _) = api_json(
        &mut app,
        "POST",
        &send(other.channel_id),
        &bot.bot_auth,
        hello.clone(),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let everyone = everyone_role_id(&state, server_id).await;
    put_channel_override_row(&state, bot.channel_id, everyone, 0, PERM_SEND).await;
    let (status, _) = api_json(
        &mut app,
        "POST",
        &send(bot.channel_id),
        &bot.bot_auth,
        hello.clone(),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Made-up tokens and people's sessions do not pass as bots.
    for auth in ["Bearer vxb_made-up", bot.owner_auth.as_str()] {
        let (status, _) = api_json(&mut app, "GET", "/api/bots/me", auth, None).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
    }
}

#[tokio::test]
async fn only_the_owner_manages_bots() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let bot = setup_bot(&mut app, &state).await;
    let (manager_auth, manager_id, _) = register_named_user(&mut app, "botmanager").await;
    join_with_invite(
        &mut app,
        &manager_auth,
        &invite_code(&state, bot.server_id).await,
    )
    .await;
    let everything = voxpery_server::services::permissions::Permissions::all().bits();
    grant_role_with_permissions(&state, bot.server_id, manager_id, "Manager", 1, everything).await;

    let bots = format!("/api/servers/{}/bots", bot.server_id);
    let one = format!("{bots}/{}", bot.bot_id);
    for (method, path, body) in [
        ("GET", bots.clone(), None),
        (
            "POST",
            bots.clone(),
            Some(json!({ "username": bot_name() })),
        ),
        ("POST", format!("{one}/token"), None),
        ("DELETE", one.clone(), None),
    ] {
        let (status, _) = api_json(&mut app, method, &path, &manager_auth, body).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{method} {path}");
    }

    // Names follow the account rules and stay unique; the number of bots is limited.
    let (_, listed) = api_json(&mut app, "GET", &bots, &bot.owner_auth, None).await;
    let taken = listed[0]["username"].as_str().unwrap().to_uppercase();
    for (username, expected) in [
        ("no spaces", StatusCode::BAD_REQUEST),
        (taken.as_str(), StatusCode::CONFLICT),
    ] {
        let body = Some(json!({ "username": username }));
        let (status, _) = api_json(&mut app, "POST", &bots, &bot.owner_auth, body).await;
        assert_eq!(status, expected, "{username}");
    }
    sqlx::query(
        r#"WITH added AS (
               INSERT INTO users (id, username, email, password_hash, is_bot)
               SELECT id, 'b' || left(replace(id::text, '-', ''), 20), id || '@system.local', 'x', TRUE
               FROM (SELECT uuid_generate_v4() AS id FROM generate_series(1, 9)) ids
               RETURNING id
           )
           INSERT INTO server_bots (user_id, server_id, token_hash) SELECT id, $1, id::text FROM added"#,
    )
    .bind(bot.server_id)
    .execute(&state.db)
    .await
    .unwrap();
    let body = Some(json!({ "username": bot_name() }));
    let (status, error) = api_json(&mut app, "POST", &bots, &bot.owner_auth, body).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{error}");
}

#[tokio::test]
async fn resetting_kicking_and_deleting_end_a_bots_access() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let bot = setup_bot(&mut app, &state).await;
    let me = "/api/bots/me";
    let one = format!("/api/servers/{}/bots/{}", bot.server_id, bot.bot_id);

    let (status, reset) = api_json(
        &mut app,
        "POST",
        &format!("{one}/token"),
        &bot.owner_auth,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{reset}");
    let new_auth = format!("Bearer {}", reset["token"].as_str().unwrap());
    let (status, _) = api_json(&mut app, "GET", me, &bot.bot_auth, None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _) = api_json(&mut app, "GET", me, &new_auth, None).await;
    assert_eq!(status, StatusCode::OK);

    // An operator can disable a bot like any account.
    for (disabled, expected) in [(true, StatusCode::UNAUTHORIZED), (false, StatusCode::OK)] {
        sqlx::query("UPDATE users SET disabled_at = CASE WHEN $2 THEN NOW() END WHERE id = $1")
            .bind(bot.bot_id)
            .bind(disabled)
            .execute(&state.db)
            .await
            .unwrap();
        let (status, _) = api_json(&mut app, "GET", me, &new_auth, None).await;
        assert_eq!(status, expected);
    }
    let (status, _) = api_json(
        &mut app,
        "POST",
        &format!("/api/messages/{}", bot.channel_id),
        &new_auth,
        Some(json!({ "content": "last words" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, _) = api_json(
        &mut app,
        "DELETE",
        &format!("/api/servers/{}/members/{}", bot.server_id, bot.bot_id),
        &bot.owner_auth,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = api_json(&mut app, "GET", me, &new_auth, None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (_, listed) = api_json(
        &mut app,
        "GET",
        &format!("/api/servers/{}/bots", bot.server_id),
        &bot.owner_auth,
        None,
    )
    .await;
    assert_eq!(listed[0]["is_member"], false);

    let (status, body) = api_json(&mut app, "DELETE", &one, &bot.owner_auth, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(!user_exists(&state, bot.bot_id).await);
    let (_, history) = api_json(
        &mut app,
        "GET",
        &format!("/api/messages/{}", bot.channel_id),
        &bot.owner_auth,
        None,
    )
    .await;
    assert_eq!(history, json!([]));
    let (status, _) = api_json(&mut app, "DELETE", &one, &bot.owner_auth, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn deleting_a_server_deletes_its_bots() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let bot = setup_bot(&mut app, &state).await;
    // A pin puts the bot in the audit log, which outlives the server.
    grant_role_with_permissions(&state, bot.server_id, bot.bot_id, "Pins", 1, 1 << 9).await;
    let (_, sent) = api_json(
        &mut app,
        "POST",
        &format!("/api/messages/{}", bot.channel_id),
        &bot.bot_auth,
        Some(json!({ "content": "pin me" })),
    )
    .await;
    let (status, body) = api_json(
        &mut app,
        "POST",
        &format!("/api/messages/{}/pins", bot.channel_id),
        &bot.bot_auth,
        Some(json!({ "message_id": sent["id"] })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");

    let (status, body) = api_json(
        &mut app,
        "DELETE",
        &format!("/api/servers/{}", bot.server_id),
        &bot.owner_auth,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(!user_exists(&state, bot.bot_id).await);
}

#[tokio::test]
async fn bots_are_not_accounts_people_can_use_or_befriend() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let bot = setup_bot(&mut app, &state).await;
    let (_, me) = api_json(&mut app, "GET", "/api/bots/me", &bot.bot_auth, None).await;
    let username = me["username"].clone();

    let (status, _) = api_json(
        &mut app,
        "POST",
        "/api/auth/login",
        "",
        Some(json!({ "identifier": username, "password": "guess-the-password" })),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _) = api_json(
        &mut app,
        "POST",
        "/api/friends/requests",
        &bot.owner_auth,
        Some(json!({ "username": username })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _) = api_json(
        &mut app,
        "POST",
        &format!("/api/dm/channels/{}", bot.bot_id),
        &bot.owner_auth,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn a_bot_never_inherits_a_server() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (owner_auth, _, password) = register_named_user(&mut app, "leavingowner").await;
    let (_, server) = api_json(
        &mut app,
        "POST",
        "/api/servers",
        &owner_auth,
        Some(json!({ "name": "Handover" })),
    )
    .await;
    let server_id: Uuid = server["id"].as_str().unwrap().parse().unwrap();
    let (_, bot) = api_json(
        &mut app,
        "POST",
        &format!("/api/servers/{server_id}/bots"),
        &owner_auth,
        Some(json!({ "username": bot_name() })),
    )
    .await;
    let bot_id: Uuid = bot["user_id"].as_str().unwrap().parse().unwrap();
    // The bot joined first and ranks highest, so it would win if it counted.
    grant_role_with_permissions(&state, server_id, bot_id, "Top", 1, PERM_SEND).await;
    let (status, body) = api_json(
        &mut app,
        "POST",
        &format!("/api/servers/{server_id}/ownership-transfer"),
        &owner_auth,
        Some(json!({ "user_id": bot_id, "password": password })),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
    let (member_auth, member_id, _) = register_named_user(&mut app, "heir").await;
    join_with_invite(
        &mut app,
        &member_auth,
        &invite_code(&state, server_id).await,
    )
    .await;

    let (status, body) = api_json(
        &mut app,
        "DELETE",
        "/api/auth/account",
        &owner_auth,
        Some(json!({ "confirm": "DELETE", "password": password })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let owner: Uuid = sqlx::query_scalar("SELECT owner_id FROM servers WHERE id = $1")
        .bind(server_id)
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(owner, member_id);
}

#[tokio::test]
async fn a_bot_follows_its_channels_over_websocket_but_not_voice() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let bot = setup_bot(&mut app, &state).await;
    let addr = spawn_ws_app(&state).await;

    // A Bearer header without an Origin works too: bots are not browsers.
    let mut request = format!("ws://{addr}/ws").into_client_request().unwrap();
    request.headers_mut().insert(
        "Authorization",
        HeaderValue::from_str(&bot.bot_auth).unwrap(),
    );
    connect_async(request).await.expect("bearer bot connects");
    let mut request = format!("ws://{addr}/ws").into_client_request().unwrap();
    request.headers_mut().insert(
        "Authorization",
        HeaderValue::from_static("Bearer vxb_made-up"),
    );
    connect_async(request)
        .await
        .expect_err("unknown bot token is rejected");

    let mut socket = connect_ws(addr, &bot.bot_auth).await;
    ws_subscribe(&mut socket, &[bot.channel_id]).await;
    let (status, _) = api_json(
        &mut app,
        "POST",
        &format!("/api/messages/{}", bot.channel_id),
        &bot.owner_auth,
        Some(json!({ "content": "!ping" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let event = receive_ws_event(&mut socket, "NewMessage").await;
    assert_eq!(event["data"]["message"]["content"], "!ping");
    assert_eq!(event["data"]["message"]["author"]["is_bot"], false);

    let voice = voice_channel_of(&state, bot.server_id).await;
    ws_send(
        &mut socket,
        json!({ "type": "JoinVoice", "data": { "channel_id": voice } }),
    )
    .await;
    ws_barrier(&mut socket).await;
    assert!(!state.voice_sessions.contains_key(&bot.bot_id));

    // Once deleted, the open connection ends the next time the bot uses it.
    let (status, _) = api_json(
        &mut app,
        "DELETE",
        &format!("/api/servers/{}/bots/{}", bot.server_id, bot.bot_id),
        &bot.owner_auth,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    ws_send(
        &mut socket,
        json!({ "type": "Ping", "data": { "sent_at_ms": 2 } }),
    )
    .await;
    let closed = tokio::time::timeout(std::time::Duration::from_secs(5), async {
        while let Some(Ok(message)) = socket.next().await {
            if let WsMessage::Text(text) = &message {
                assert!(!text.contains("Pong"), "a deleted bot must not be served");
            }
        }
    })
    .await;
    assert!(closed.is_ok(), "the connection must close");
}
