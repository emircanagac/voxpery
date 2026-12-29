use super::*;
use voxpery_server::services::web_push::{wanted_subscriptions, PushPayload};

async fn block(app: &mut axum::Router, auth: &str, user_id: Uuid) {
    let (status, body) = api_json(app, "PUT", &format!("/api/blocks/{user_id}"), auth, None).await;
    assert_eq!(status, StatusCode::OK, "block failed: {body}");
}

async fn unblock(app: &mut axum::Router, auth: &str, user_id: Uuid) {
    let (status, body) =
        api_json(app, "DELETE", &format!("/api/blocks/{user_id}"), auth, None).await;
    assert_eq!(status, StatusCode::OK, "unblock failed: {body}");
}

async fn send_dm(
    app: &mut axum::Router,
    auth: &str,
    channel_id: &str,
    content: &str,
) -> (StatusCode, serde_json::Value) {
    let path = format!("/api/dm/messages/{channel_id}");
    api_json(
        app,
        "POST",
        &path,
        auth,
        Some(json!({ "content": content })),
    )
    .await
}

async fn request_friend(
    app: &mut axum::Router,
    auth: &str,
    username: &str,
) -> (StatusCode, serde_json::Value) {
    let body = json!({ "username": username });
    api_json(app, "POST", "/api/friends/requests", auth, Some(body)).await
}

async fn username_of(state: &AppState, user_id: Uuid) -> String {
    sqlx::query_scalar("SELECT username FROM users WHERE id = $1")
        .bind(user_id)
        .fetch_one(&state.db)
        .await
        .unwrap()
}

#[tokio::test]
async fn a_block_stops_messages_and_requests_in_both_directions_until_it_is_lifted() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (amy_auth, amy_id, _) = register_named_user(&mut app, "blockamy").await;
    let (ben_auth, ben_id, _) = register_named_user(&mut app, "blockben").await;
    let (cat_auth, cat_id, _) = register_named_user(&mut app, "blockcat").await;
    let (amy_name, ben_name) = (
        username_of(&state, amy_id).await,
        username_of(&state, ben_id).await,
    );
    for friend in [amy_id, ben_id] {
        befriend(&state, cat_id, friend).await;
    }
    befriend(&state, amy_id, ben_id).await;

    let dm_path = format!("/api/dm/channels/{ben_id}");
    let (_, dm) = api_json(&mut app, "POST", &dm_path, &amy_auth, None).await;
    let channel_id = dm["id"].as_str().unwrap().to_string();
    let (_, from_amy) = send_dm(&mut app, &amy_auth, &channel_id, "from amy").await;
    let (_, from_ben) = send_dm(&mut app, &ben_auth, &channel_id, "from ben").await;

    let addr = spawn_ws_app(&state).await;
    let mut amys_other_device = connect_ws(addr, &amy_auth).await;
    let mut bens_device = connect_ws(addr, &ben_auth).await;

    block(&mut app, &amy_auth, ben_id).await;
    receive_ws_event(&mut amys_other_device, "FriendUpdate").await;
    receive_ws_event(&mut bens_device, "FriendUpdate").await;

    // The blocker sees the block; the blocked person only that the friendship is gone.
    let (_, blocks) = api_json(&mut app, "GET", "/api/blocks", &amy_auth, None).await;
    assert_eq!(blocks[0]["id"], json!(ben_id));
    assert_eq!(blocks[0]["username"], json!(ben_name));
    let (_, blocks) = api_json(&mut app, "GET", "/api/blocks", &ben_auth, None).await;
    assert_eq!(blocks, json!([]));
    for auth in [&amy_auth, &ben_auth] {
        let (_, friends) = api_json(&mut app, "GET", "/api/friends", auth, None).await;
        let names: Vec<&str> = friends
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|friend| friend["username"].as_str())
            .collect();
        assert!(!names.contains(&amy_name.as_str()) && !names.contains(&ben_name.as_str()));
    }

    for (auth, peer_id, peer_name, own, theirs) in [
        (&amy_auth, ben_id, &ben_name, &from_amy, &from_ben),
        (&ben_auth, amy_id, &amy_name, &from_ben, &from_amy),
    ] {
        let (own, theirs) = (own["id"].as_str().unwrap(), theirs["id"].as_str().unwrap());
        let refused = [
            ("POST", format!("/api/dm/channels/{peer_id}"), None),
            (
                "POST",
                format!("/api/dm/messages/{channel_id}"),
                Some(json!({ "content": "hello" })),
            ),
            (
                "PATCH",
                format!("/api/dm/messages/item/{own}"),
                Some(json!({ "content": "edited" })),
            ),
            (
                "POST",
                format!("/api/dm/messages/item/{theirs}/reactions"),
                Some(json!({ "emoji": "👍" })),
            ),
            (
                "POST",
                format!("/api/dm/channels/{channel_id}/pins"),
                Some(json!({ "message_id": theirs })),
            ),
            (
                "POST",
                "/api/friends/requests".to_string(),
                Some(json!({ "username": peer_name })),
            ),
            (
                "POST",
                "/api/dm/groups".to_string(),
                Some(json!({ "member_ids": [peer_id, cat_id] })),
            ),
        ];
        for (method, path, body) in refused {
            let (status, answer) = api_json(&mut app, method, &path, auth, body).await;
            assert_eq!(status, StatusCode::FORBIDDEN, "{method} {path}: {answer}");
            if auth == &ben_auth {
                let text = answer.to_string().to_lowercase();
                assert!(!text.contains("block"), "told of the block: {text}");
            }
        }
    }

    // Someone else can still put both into a group.
    let (status, group) = api_json(
        &mut app,
        "POST",
        "/api/dm/groups",
        &cat_auth,
        Some(json!({ "member_ids": [amy_id, ben_id] })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{group}");
    let group_id = group["id"].as_str().unwrap();
    let (status, _) = send_dm(&mut app, &ben_auth, group_id, "hello group").await;
    assert!(status.is_success());

    // Blocking back and lifting one of the two blocks leaves the other in force.
    block(&mut app, &ben_auth, amy_id).await;
    unblock(&mut app, &amy_auth, ben_id).await;
    let (status, _) = send_dm(&mut app, &amy_auth, &channel_id, "too early").await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    unblock(&mut app, &ben_auth, amy_id).await;

    // The friendship does not come back, a new request can be sent.
    let (_, friends) = api_json(&mut app, "GET", "/api/friends", &amy_auth, None).await;
    assert_eq!(friends.as_array().unwrap().len(), 1);
    let (status, _) = send_dm(&mut app, &ben_auth, &channel_id, "hello again").await;
    assert!(status.is_success());
    // The answer says whether the request went out or which one already waits.
    let expected = [
        (&ben_auth, &amy_name, "sent"),
        (&ben_auth, &amy_name, "already_sent"),
        (&amy_auth, &ben_name, "already_received"),
    ];
    for (auth, name, answer) in expected {
        let (status, body) = request_friend(&mut app, auth, name).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["status"], answer);
    }

    // A pending request ends with the block.
    block(&mut app, &amy_auth, ben_id).await;
    let (_, requests) = api_json(&mut app, "GET", "/api/friends/requests", &ben_auth, None).await;
    assert_eq!(requests["outgoing"], json!([]));
}

#[tokio::test]
async fn blocks_are_validated_and_unseen_by_someone_who_shared_nothing() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (auth, user_id, _) = register_named_user(&mut app, "blockvalid").await;
    let (other_auth, other_id, _) = register_named_user(&mut app, "blockother").await;

    let (status, _) = api_json(&mut app, "GET", "/api/blocks", "", None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let path = format!("/api/blocks/{user_id}");
    let (status, _) = api_json(&mut app, "PUT", &path, &auth, None).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let path = format!("/api/blocks/{}", Uuid::new_v4());
    let (status, _) = api_json(&mut app, "PUT", &path, &auth, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let addr = spawn_ws_app(&state).await;
    let mut others_device = connect_ws(addr, &other_auth).await;
    ws_barrier(&mut others_device).await;
    block(&mut app, &auth, other_id).await;
    block(&mut app, &auth, other_id).await;
    assert_no_ws_event_mentioning(
        &mut others_device,
        "FriendUpdate",
        "",
        std::time::Duration::from_millis(400),
    )
    .await;
    let (_, blocks) = api_json(&mut app, "GET", "/api/blocks", &auth, None).await;
    assert_eq!(blocks.as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn messages_of_a_blocked_person_are_neither_counted_nor_pushed() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (amy_auth, amy_id, _) = register_named_user(&mut app, "quietamy").await;
    let (ben_auth, ben_id, _) = register_named_user(&mut app, "quietben").await;
    let (cat_auth, cat_id, _) = register_named_user(&mut app, "quietcat").await;
    let amy_name = username_of(&state, amy_id).await;
    let (server_id, channel_id, invite) =
        create_server_with_default_text_channel(&mut app, &state, &cat_auth, "Quiet").await;
    join_with_invite(&mut app, &amy_auth, &invite).await;
    join_with_invite(&mut app, &ben_auth, &invite).await;
    for friend in [amy_id, ben_id] {
        befriend(&state, cat_id, friend).await;
    }
    let (_, group) = api_json(
        &mut app,
        "POST",
        "/api/dm/groups",
        &cat_auth,
        Some(json!({ "member_ids": [amy_id, ben_id] })),
    )
    .await;
    let group_id = group["id"].as_str().unwrap().to_string();
    block(&mut app, &amy_auth, ben_id).await;

    let mention = json!({ "content": format!("hey @{amy_name}") });
    let message_path = format!("/api/messages/{channel_id}");
    for auth in [&ben_auth, &cat_auth] {
        let (status, body) =
            api_json(&mut app, "POST", &message_path, auth, Some(mention.clone())).await;
        assert!(status.is_success(), "{body}");
        let (status, _) = send_dm(&mut app, auth, &group_id, "hi group").await;
        assert!(status.is_success());
    }

    let (_, notifications) =
        api_json(&mut app, "GET", "/api/notifications/state", &amy_auth, None).await;
    let channel = notifications["channels"]
        .as_array()
        .unwrap()
        .iter()
        .find(|channel| channel["channel_id"] == json!(channel_id))
        .unwrap()
        .clone();
    assert_eq!(channel["unread_count"], 1, "{channel}");
    assert_eq!(channel["mention_count"], 1, "{channel}");
    let (_, conversations) = api_json(&mut app, "GET", "/api/dm/channels", &amy_auth, None).await;
    let group = conversations
        .as_array()
        .unwrap()
        .iter()
        .find(|conversation| conversation["id"] == json!(group_id))
        .unwrap()
        .clone();
    assert_eq!(group["unread_count"], 1, "{group}");

    sqlx::query("INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES ($1, $2, 'k', 'a')")
        .bind(amy_id)
        .bind(format!("https://push.example/{amy_id}"))
        .execute(&state.db)
        .await
        .unwrap();
    let payload = PushPayload::Mention {
        sender: "someone".to_string(),
        server_id,
        channel_id,
    };
    for (cause_id, wanted) in [(ben_id, 0), (cat_id, 1)] {
        let found = wanted_subscriptions(&state.db, cause_id, &[amy_id], &payload)
            .await
            .unwrap();
        assert_eq!(found.len(), wanted);
    }
}

#[tokio::test]
async fn blocks_follow_data_export_and_account_deletion() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (amy_auth, amy_id, amy_password) = register_named_user(&mut app, "exportamy").await;
    let (ben_auth, ben_id, ben_password) = register_named_user(&mut app, "exportben").await;
    block(&mut app, &amy_auth, ben_id).await;

    let mut exported = Vec::new();
    for (auth, password) in [(&amy_auth, amy_password), (&ben_auth, ben_password)] {
        let request = Request::builder()
            .method("POST")
            .uri("/api/auth/data-export")
            .header("Authorization", auth)
            .header("content-type", "application/json")
            .body(Body::from(json!({ "password": password }).to_string()))
            .unwrap();
        let (status, body) = oneshot(&mut app, request).await;
        assert_eq!(status, StatusCode::OK);
        let mut text = String::new();
        zip::ZipArchive::new(Cursor::new(body.to_vec()))
            .unwrap()
            .by_name("voxpery-data-export.json")
            .unwrap()
            .read_to_string(&mut text)
            .unwrap();
        let manifest: serde_json::Value = serde_json::from_str(&text).unwrap();
        exported.push(manifest["relationships"]["blocked_users"].clone());
    }
    let ben_name = username_of(&state, ben_id).await;
    assert_eq!(exported[0][0]["username"], json!(ben_name));
    assert_eq!(exported[1], json!([]), "a block is the blocker's data only");

    let (status, body) = api_json(
        &mut app,
        "DELETE",
        "/api/auth/account",
        &ben_auth,
        Some(json!({ "confirm": "DELETE", "password": ben_password })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "delete failed: {body}");
    let remaining: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM user_blocks WHERE blocker_id = $1")
            .bind(amy_id)
            .fetch_one(&state.db)
            .await
            .unwrap();
    assert_eq!(remaining, 0);
}
