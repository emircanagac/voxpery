use super::*;

#[tokio::test]
async fn create_channel_list_channels_send_message_list_messages() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, _) = setup_app().await;

    let uid = Uuid::new_v4();
    let email = format!("chan-{}@example.com", uid);
    let username = format!("chanuser_{}", uid.as_u128() % 1_000_000);
    let password = test_credential("default");

    let register_body = registration_body(&email, &username, password);
    let req = Request::builder()
        .method("POST")
        .uri("/api/auth/register")
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_vec(&register_body).unwrap()))
        .unwrap();
    let (status, body) = oneshot(&mut app, req).await;
    assert_eq!(status, StatusCode::OK);
    let auth: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let token = auth["token"].as_str().unwrap();
    let auth_header = format!("Bearer {}", token);

    // Create server
    let create_body = json!({ "name": "Channel Test Server" });
    let req = Request::builder()
        .method("POST")
        .uri("/api/servers")
        .header("Authorization", &auth_header)
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_vec(&create_body).unwrap()))
        .unwrap();
    let (status, body) = oneshot(&mut app, req).await;
    assert_eq!(status, StatusCode::OK);
    let server: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let server_id = server["id"].as_str().unwrap();

    // Create channel (POST /api/channels with server_id, name)
    let channel_body = json!({
        "server_id": server_id,
        "name": format!("general-{}", uid.as_u128() % 1_000_000),
        "channel_type": "text"
    });
    let req = Request::builder()
        .method("POST")
        .uri("/api/channels")
        .header("Authorization", &auth_header)
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_vec(&channel_body).unwrap()))
        .unwrap();
    let (status, body) = oneshot(&mut app, req).await;
    assert_eq!(
        status,
        StatusCode::OK,
        "create channel: {}",
        String::from_utf8_lossy(&body)
    );
    let channel: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let channel_id = channel["id"].as_str().unwrap();

    // List channels for server (GET /api/servers/:id/channels)
    let req = Request::builder()
        .uri(format!("/api/servers/{}/channels", server_id))
        .header("Authorization", &auth_header)
        .body(Body::empty())
        .unwrap();
    let (status, body) = oneshot(&mut app, req).await;
    assert_eq!(status, StatusCode::OK);
    let channels: Vec<serde_json::Value> = serde_json::from_slice(&body).unwrap();
    assert!(!channels.is_empty());
    assert!(channels
        .iter()
        .any(|c| c["id"].as_str() == Some(channel_id)));

    // Send message
    let msg_body = json!({ "content": "Hello integration test" });
    let req = Request::builder()
        .method("POST")
        .uri(format!("/api/messages/{}", channel_id))
        .header("Authorization", &auth_header)
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_vec(&msg_body).unwrap()))
        .unwrap();
    let (status, body) = oneshot(&mut app, req).await;
    assert_eq!(
        status,
        StatusCode::OK,
        "send message: {}",
        String::from_utf8_lossy(&body)
    );
    let msg: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let message_id = msg["id"].as_str().unwrap();

    for (content, expected_status) in [
        ("😀".repeat(4000), StatusCode::OK),
        ("😀".repeat(4001), StatusCode::BAD_REQUEST),
    ] {
        let req = Request::builder()
            .method("POST")
            .uri(format!("/api/messages/{channel_id}"))
            .header("Authorization", &auth_header)
            .header("content-type", "application/json")
            .body(Body::from(
                serde_json::to_vec(&json!({ "content": content })).unwrap(),
            ))
            .unwrap();
        let (status, _) = oneshot(&mut app, req).await;
        assert_eq!(status, expected_status);
    }

    let req = Request::builder()
        .method("POST")
        .uri(format!("/api/messages/item/{message_id}/reactions"))
        .header("Authorization", &auth_header)
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::to_vec(&json!({ "emoji": "👍" })).unwrap(),
        ))
        .unwrap();
    let (status, body) = oneshot(&mut app, req).await;
    assert_eq!(
        status,
        StatusCode::OK,
        "add reaction: {}",
        String::from_utf8_lossy(&body)
    );

    // List messages (with limit)
    let req = Request::builder()
        .uri(format!("/api/messages/{}?limit=10", channel_id))
        .header("Authorization", &auth_header)
        .body(Body::empty())
        .unwrap();
    let (status, body) = oneshot(&mut app, req).await;
    assert_eq!(status, StatusCode::OK);
    let messages: Vec<serde_json::Value> = serde_json::from_slice(&body).unwrap();
    assert!(!messages.is_empty());
    assert!(messages
        .iter()
        .any(|m| m["id"].as_str() == Some(message_id)));
    assert!(messages
        .iter()
        .any(|m| m["content"].as_str() == Some("Hello integration test")));
    let listed_message = messages
        .iter()
        .find(|message| message["id"].as_str() == Some(message_id))
        .expect("sent message should be listed");
    assert_eq!(listed_message["reactions"][0]["emoji"], "👍");
    assert_eq!(
        listed_message["reactions"][0]["users"][0]["username"],
        username
    );

    // List messages with before (pagination)
    let req = Request::builder()
        .uri(format!(
            "/api/messages/{}?before={}&limit=5",
            channel_id, message_id
        ))
        .header("Authorization", &auth_header)
        .body(Body::empty())
        .unwrap();
    let (status, body) = oneshot(&mut app, req).await;
    assert_eq!(status, StatusCode::OK);
    let older: Vec<serde_json::Value> = serde_json::from_slice(&body).unwrap();
    // We only have one message, so older should be empty
    assert!(older.is_empty() || older.len() <= 5);
}

#[tokio::test]
async fn server_message_jump_loads_old_target_and_rejects_unavailable_or_private_targets() {
    if test_db_url().is_none() {
        eprintln!("SKIP: database is not configured");
        return;
    }
    let (mut app, state) = setup_app().await;
    let suffix = Uuid::new_v4().simple().to_string();
    let (owner_token, owner_id) = register_user(
        &mut app,
        &format!("jump-owner-{suffix}@example.com"),
        &format!("jumpowner{}", &suffix[..8]),
        test_credential("message-jump"),
    )
    .await;
    let owner_auth = format!("Bearer {owner_token}");
    let (_, channel_id, _) = create_server_with_default_text_channel(
        &mut app,
        &state,
        &owner_auth,
        "Pinned Jump Server",
    )
    .await;
    let (_, other_channel_id, _) =
        create_server_with_default_text_channel(&mut app, &state, &owner_auth, "Other Jump Server")
            .await;
    let mut tied_ids = [Uuid::new_v4(), Uuid::new_v4(), Uuid::new_v4()];
    tied_ids.sort();
    let target_id = tied_ids[0];
    for (index, id) in tied_ids.iter().enumerate() {
        sqlx::query(
            "INSERT INTO messages (id, channel_id, user_id, content, created_at) VALUES ($1, $2, $3, $4, '2026-01-01T00:00:00Z')",
        )
        .bind(id)
        .bind(channel_id)
        .bind(owner_id)
        .bind(if index == 0 { "old pinned target" } else { "same time message" })
        .execute(&state.db)
        .await
        .unwrap();
    }
    sqlx::query(
        "INSERT INTO messages (id, channel_id, user_id, content, created_at) SELECT uuid_generate_v4(), $1, $2, 'newer message', NOW() - INTERVAL '1 day' + n * INTERVAL '1 second' FROM generate_series(1, 60) AS n",
    )
    .bind(channel_id)
    .bind(owner_id)
    .execute(&state.db)
    .await
    .unwrap();

    let request = Request::builder()
        .uri(format!("/api/messages/{channel_id}?limit=10"))
        .header("Authorization", &owner_auth)
        .body(Body::empty())
        .unwrap();
    let (status, body) = oneshot(&mut app, request).await;
    assert_eq!(status, StatusCode::OK);
    let latest: Vec<serde_json::Value> = serde_json::from_slice(&body).unwrap();
    assert!(!latest
        .iter()
        .any(|message| message["id"] == target_id.to_string()));

    // Half of the page is older than the target, also among messages of the same moment.
    for (around, before) in [(target_id, 0), (tied_ids[2], 2)] {
        let request = Request::builder()
            .uri(format!(
                "/api/messages/{channel_id}?around={around}&limit=5"
            ))
            .header("Authorization", &owner_auth)
            .body(Body::empty())
            .unwrap();
        let (status, body) = oneshot(&mut app, request).await;
        assert_eq!(status, StatusCode::OK, "{}", String::from_utf8_lossy(&body));
        let page: Vec<serde_json::Value> = serde_json::from_slice(&body).unwrap();
        assert_eq!(page.len(), before + 3);
        assert_eq!(page[before]["id"], around.to_string());
    }

    let request = Request::builder()
        .uri(format!(
            "/api/messages/{channel_id}?before={}&limit=5",
            tied_ids[2]
        ))
        .header("Authorization", &owner_auth)
        .body(Body::empty())
        .unwrap();
    let (status, body) = oneshot(&mut app, request).await;
    assert_eq!(status, StatusCode::OK);
    let older: Vec<serde_json::Value> = serde_json::from_slice(&body).unwrap();
    assert_eq!(older.len(), 2);
    assert_eq!(older[0]["id"], tied_ids[0].to_string());
    assert_eq!(older[1]["id"], tied_ids[1].to_string());

    for (path, body) in [
        (
            format!("/api/messages/{channel_id}"),
            json!({ "content": "\u{200b} \u{2060}" }),
        ),
        ("/api/servers".to_string(), json!({ "name": "\u{200b}" })),
    ] {
        let (status, answer) = api_json(&mut app, "POST", &path, &owner_auth, Some(body)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{path}: {answer}");
    }

    // Reading on from there: the rest of that moment, then the messages after it.
    let (status, newer) = api_json(
        &mut app,
        "GET",
        &format!("/api/messages/{channel_id}?after={}&limit=5", tied_ids[0]),
        &owner_auth,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{newer}");
    assert_eq!(newer.as_array().unwrap().len(), 5);
    assert_eq!(newer[0]["id"], tied_ids[1].to_string());
    let (status, _) = api_json(
        &mut app,
        "GET",
        &format!("/api/messages/{channel_id}?after={target_id}&around={target_id}"),
        &owner_auth,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let (outsider_token, _) = register_user(
        &mut app,
        &format!("jump-outsider-{suffix}@example.com"),
        &format!("jumpguest{}", &suffix[..8]),
        test_credential("message-jump"),
    )
    .await;
    let request = Request::builder()
        .uri(format!("/api/messages/{channel_id}?around={target_id}"))
        .header("Authorization", format!("Bearer {outsider_token}"))
        .body(Body::empty())
        .unwrap();
    assert_eq!(oneshot(&mut app, request).await.0, StatusCode::FORBIDDEN);

    for (channel, target) in [(other_channel_id, target_id), (channel_id, Uuid::new_v4())] {
        let request = Request::builder()
            .uri(format!("/api/messages/{channel}?around={target}"))
            .header("Authorization", &owner_auth)
            .body(Body::empty())
            .unwrap();
        assert_eq!(oneshot(&mut app, request).await.0, StatusCode::NOT_FOUND);
    }
}

#[tokio::test]
async fn role_bits_manage_messages_and_pins_are_enforced() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, _) = setup_app().await;

    // Owner
    let owner_uid = Uuid::new_v4();
    let (owner_token, owner_id) = register_user(
        &mut app,
        &format!("owner-role-{}@example.com", owner_uid),
        &format!("owner_role_{}", owner_uid.as_u128() % 1_000_000),
        test_credential("default"),
    )
    .await;
    let owner_auth = format!("Bearer {}", owner_token);

    // Moderator-like member (custom role)
    let mod_uid = Uuid::new_v4();
    let (mod_token, mod_id) = register_user(
        &mut app,
        &format!("mod-role-{}@example.com", mod_uid),
        &format!("mod_role_{}", mod_uid.as_u128() % 1_000_000),
        test_credential("default"),
    )
    .await;
    let mod_auth = format!("Bearer {}", mod_token);

    // Plain member
    let user_uid = Uuid::new_v4();
    let (user_token, _user_id) = register_user(
        &mut app,
        &format!("user-role-{}@example.com", user_uid),
        &format!("user_role_{}", user_uid.as_u128() % 1_000_000),
        test_credential("default"),
    )
    .await;
    let user_auth = format!("Bearer {}", user_token);

    // Create server
    let req = Request::builder()
        .method("POST")
        .uri("/api/servers")
        .header("Authorization", &owner_auth)
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::to_vec(&json!({ "name": "Role Permission Server" })).unwrap(),
        ))
        .unwrap();
    let (status, body) = oneshot(&mut app, req).await;
    assert_eq!(status, StatusCode::OK);
    let server: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let server_id = server["id"].as_str().unwrap().to_string();
    let invite_code = server["invite_code"].as_str().unwrap().to_string();

    // Join both members
    for auth in [&mod_auth, &user_auth] {
        let req = Request::builder()
            .method("POST")
            .uri("/api/servers/join")
            .header("Authorization", auth)
            .header("content-type", "application/json")
            .body(Body::from(
                serde_json::to_vec(&json!({ "invite_code": invite_code })).unwrap(),
            ))
            .unwrap();
        let (status, body) = oneshot(&mut app, req).await;
        assert_eq!(
            status,
            StatusCode::OK,
            "join failed: {}",
            String::from_utf8_lossy(&body)
        );
    }

    // Create role with MANAGE_MESSAGES + MANAGE_PINS
    let req = Request::builder()
        .method("POST")
        .uri(format!("/api/servers/{}/roles", server_id))
        .header("Authorization", &owner_auth)
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::to_vec(&json!({
                "name": "ModLite",
                "permissions": (256_i64 | 512_i64),
                "color": "#00aaff"
            }))
            .unwrap(),
        ))
        .unwrap();
    let (status, body) = oneshot(&mut app, req).await;
    assert_eq!(status, StatusCode::OK);
    let role: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let role_id = role["id"].as_str().unwrap();

    // Assign role to mod member
    let req = Request::builder()
        .method("PUT")
        .uri(format!(
            "/api/servers/{}/members/{}/roles",
            server_id, mod_id
        ))
        .header("Authorization", &owner_auth)
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::to_vec(&json!({ "role_ids": [role_id] })).unwrap(),
        ))
        .unwrap();
    let (status, body) = oneshot(&mut app, req).await;
    assert_eq!(
        status,
        StatusCode::OK,
        "assign role failed: {}",
        String::from_utf8_lossy(&body)
    );

    // Create text channel
    let req = Request::builder()
        .method("POST")
        .uri("/api/channels")
        .header("Authorization", &owner_auth)
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::to_vec(&json!({
                "server_id": server_id,
                "name": "general-role-test",
                "channel_type": "text"
            }))
            .unwrap(),
        ))
        .unwrap();
    let (status, body) = oneshot(&mut app, req).await;
    assert_eq!(status, StatusCode::OK);
    let channel: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let channel_id = channel["id"].as_str().unwrap().to_string();

    // Plain user sends a message.
    let req = Request::builder()
        .method("POST")
        .uri(format!("/api/messages/{}", channel_id))
        .header("Authorization", &user_auth)
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::to_vec(&json!({ "content": "plain message" })).unwrap(),
        ))
        .unwrap();
    let (status, body) = oneshot(&mut app, req).await;
    assert_eq!(status, StatusCode::OK);
    let user_msg: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let user_msg_id = user_msg["id"].as_str().unwrap().to_string();

    // Mod role can delete someone else's message (MANAGE_MESSAGES).
    let req = Request::builder()
        .method("DELETE")
        .uri(format!("/api/messages/item/{}", user_msg_id))
        .header("Authorization", &mod_auth)
        .body(Body::empty())
        .unwrap();
    let (status, body) = oneshot(&mut app, req).await;
    assert_eq!(
        status,
        StatusCode::OK,
        "mod delete message failed: {}",
        String::from_utf8_lossy(&body)
    );

    // Mod sends a message for pin checks.
    let req = Request::builder()
        .method("POST")
        .uri(format!("/api/messages/{}", channel_id))
        .header("Authorization", &mod_auth)
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::to_vec(&json!({ "content": "mod message" })).unwrap(),
        ))
        .unwrap();
    let (status, body) = oneshot(&mut app, req).await;
    assert_eq!(status, StatusCode::OK);
    let mod_msg: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let mod_msg_id = mod_msg["id"].as_str().unwrap().to_string();

    // Plain user cannot pin (no MANAGE_PINS).
    let req = Request::builder()
        .method("POST")
        .uri(format!("/api/messages/{}/pins", channel_id))
        .header("Authorization", &user_auth)
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::to_vec(&json!({ "message_id": mod_msg_id })).unwrap(),
        ))
        .unwrap();
    let (status, _) = oneshot(&mut app, req).await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Mod can pin.
    let req = Request::builder()
        .method("POST")
        .uri(format!("/api/messages/{}/pins", channel_id))
        .header("Authorization", &mod_auth)
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::to_vec(&json!({ "message_id": mod_msg_id })).unwrap(),
        ))
        .unwrap();
    let (status, body) = oneshot(&mut app, req).await;
    assert_eq!(
        status,
        StatusCode::OK,
        "mod pin failed: {}",
        String::from_utf8_lossy(&body)
    );

    // Plain user cannot unpin.
    let req = Request::builder()
        .method("DELETE")
        .uri(format!("/api/messages/{}/pins/{}", channel_id, mod_msg_id))
        .header("Authorization", &user_auth)
        .body(Body::empty())
        .unwrap();
    let (status, _) = oneshot(&mut app, req).await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Mod can unpin.
    let req = Request::builder()
        .method("DELETE")
        .uri(format!("/api/messages/{}/pins/{}", channel_id, mod_msg_id))
        .header("Authorization", &mod_auth)
        .body(Body::empty())
        .unwrap();
    let (status, body) = oneshot(&mut app, req).await;
    assert_eq!(
        status,
        StatusCode::OK,
        "mod unpin failed: {}",
        String::from_utf8_lossy(&body)
    );

    // owner_id is intentionally unused in assertions, but keeping it ensures register path created owner correctly
    let _ = owner_id;
}

#[tokio::test]
async fn concurrent_pin_and_reaction_requests_preserve_message_limits() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let suffix = Uuid::new_v4();
    let (owner_token, owner_id) = register_user(
        &mut app,
        &format!("message-limit-{suffix}@example.com"),
        &format!("message_limit_{}", suffix.as_u128() % 1_000_000),
        test_credential("default"),
    )
    .await;
    let owner_auth = format!("Bearer {owner_token}");
    let (_server_id, channel_id, _) = create_server_with_default_text_channel(
        &mut app,
        &state,
        &owner_auth,
        "Message Limit Race Server",
    )
    .await;

    sqlx::query(
        r#"INSERT INTO messages (id, channel_id, user_id, content, created_at)
           SELECT uuid_generate_v4(), $1, $2, 'pin limit seed', NOW()
           FROM generate_series(1, 49)"#,
    )
    .bind(channel_id)
    .bind(owner_id)
    .execute(&state.db)
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO channel_pins (channel_id, message_id, pinned_by_id)
           SELECT $1, id, $2
           FROM messages
           WHERE channel_id = $1 AND content = 'pin limit seed'"#,
    )
    .bind(channel_id)
    .bind(owner_id)
    .execute(&state.db)
    .await
    .unwrap();

    let pin_candidate_a = Uuid::new_v4();
    let pin_candidate_b = Uuid::new_v4();
    for message_id in [pin_candidate_a, pin_candidate_b] {
        sqlx::query(
            "INSERT INTO messages (id, channel_id, user_id, content) VALUES ($1, $2, $3, 'pin race candidate')",
        )
        .bind(message_id)
        .bind(channel_id)
        .bind(owner_id)
        .execute(&state.db)
        .await
        .unwrap();
    }

    let pin_request = |message_id: Uuid| {
        Request::builder()
            .method("POST")
            .uri(format!("/api/messages/{channel_id}/pins"))
            .header("Authorization", &owner_auth)
            .header("content-type", "application/json")
            .body(Body::from(
                serde_json::to_vec(&json!({ "message_id": message_id })).unwrap(),
            ))
            .unwrap()
    };
    let (pin_a, pin_b) = tokio::join!(
        app.clone().oneshot(pin_request(pin_candidate_a)),
        app.clone().oneshot(pin_request(pin_candidate_b))
    );
    let pin_statuses = [
        pin_a.expect("pin request A should resolve").status(),
        pin_b.expect("pin request B should resolve").status(),
    ];
    assert_eq!(
        pin_statuses
            .iter()
            .filter(|status| **status == StatusCode::OK)
            .count(),
        1
    );
    assert_eq!(
        pin_statuses
            .iter()
            .filter(|status| **status == StatusCode::BAD_REQUEST)
            .count(),
        1
    );
    let pin_count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM channel_pins WHERE channel_id = $1")
            .bind(channel_id)
            .fetch_one(&state.db)
            .await
            .unwrap();
    assert_eq!(pin_count, 50);

    let reaction_message_id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO messages (id, channel_id, user_id, content) VALUES ($1, $2, $3, 'reaction race target')",
    )
    .bind(reaction_message_id)
    .bind(channel_id)
    .bind(owner_id)
    .execute(&state.db)
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO message_reactions (message_id, user_id, emoji)
           SELECT $1, $2, 'seed-' || seed
           FROM generate_series(1, 19) AS seed"#,
    )
    .bind(reaction_message_id)
    .bind(owner_id)
    .execute(&state.db)
    .await
    .unwrap();

    let reaction_request = |emoji: &str| {
        Request::builder()
            .method("POST")
            .uri(format!(
                "/api/messages/item/{reaction_message_id}/reactions"
            ))
            .header("Authorization", &owner_auth)
            .header("content-type", "application/json")
            .body(Body::from(
                serde_json::to_vec(&json!({ "emoji": emoji })).unwrap(),
            ))
            .unwrap()
    };
    let (reaction_a, reaction_b) = tokio::join!(
        app.clone().oneshot(reaction_request("new-a")),
        app.clone().oneshot(reaction_request("new-b"))
    );
    let reaction_statuses = [
        reaction_a
            .expect("reaction request A should resolve")
            .status(),
        reaction_b
            .expect("reaction request B should resolve")
            .status(),
    ];
    assert_eq!(
        reaction_statuses
            .iter()
            .filter(|status| **status == StatusCode::OK)
            .count(),
        1
    );
    assert_eq!(
        reaction_statuses
            .iter()
            .filter(|status| **status == StatusCode::BAD_REQUEST)
            .count(),
        1
    );
    let reaction_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(DISTINCT emoji) FROM message_reactions WHERE message_id = $1",
    )
    .bind(reaction_message_id)
    .fetch_one(&state.db)
    .await
    .unwrap();
    assert_eq!(reaction_count, 20);
}

#[tokio::test]
async fn message_and_dm_retries_create_one_persistent_message() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let suffix = Uuid::new_v4();
    let (token, user_id) = register_user(
        &mut app,
        &format!("idempotent-message-{suffix}@example.com"),
        &format!("idem_msg_{}", suffix.as_u128() % 1_000_000),
        test_credential("default"),
    )
    .await;
    let peer_suffix = Uuid::new_v4();
    let (_, peer_id) = register_user(
        &mut app,
        &format!("idempotent-peer-{peer_suffix}@example.com"),
        &format!("idem_peer_{}", peer_suffix.as_u128() % 1_000_000),
        test_credential("default"),
    )
    .await;
    let auth = format!("Bearer {token}");
    let (_, channel_id, _) = create_server_with_default_text_channel(
        &mut app,
        &state,
        &auth,
        "Idempotent Message Server",
    )
    .await;

    let message_request_id = format!("message-{suffix}");
    let message_request = |content: &str| {
        Request::builder()
            .method("POST")
            .uri(format!("/api/messages/{channel_id}"))
            .header("Authorization", &auth)
            .header("content-type", "application/json")
            .body(Body::from(
                serde_json::to_vec(&json!({
                    "content": content,
                    "client_request_id": message_request_id
                }))
                .unwrap(),
            ))
            .unwrap()
    };
    let (first_status, first_body) = oneshot(&mut app, message_request("send once")).await;
    let (retry_status, retry_body) = oneshot(&mut app, message_request("send once")).await;
    assert_eq!(first_status, StatusCode::OK);
    assert_eq!(retry_status, StatusCode::OK);
    let first_message: serde_json::Value = serde_json::from_slice(&first_body).unwrap();
    let retried_message: serde_json::Value = serde_json::from_slice(&retry_body).unwrap();
    assert_eq!(first_message["id"], retried_message["id"]);
    let message_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM messages WHERE channel_id = $1 AND user_id = $2 AND client_request_id = $3",
    )
    .bind(channel_id)
    .bind(user_id)
    .bind(&message_request_id)
    .fetch_one(&state.db)
    .await
    .unwrap();
    assert_eq!(message_count, 1);
    let (conflict_status, _) = oneshot(&mut app, message_request("different content")).await;
    assert_eq!(conflict_status, StatusCode::CONFLICT);

    let dm_channel_id = Uuid::new_v4();
    sqlx::query("INSERT INTO dm_channels (id) VALUES ($1)")
        .bind(dm_channel_id)
        .execute(&state.db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO dm_channel_members (channel_id, user_id) VALUES ($1, $2), ($1, $3)")
        .bind(dm_channel_id)
        .bind(user_id)
        .bind(peer_id)
        .execute(&state.db)
        .await
        .unwrap();
    let dm_request_id = format!("dm-{suffix}");
    let dm_request = || {
        Request::builder()
            .method("POST")
            .uri(format!("/api/dm/messages/{dm_channel_id}"))
            .header("Authorization", &auth)
            .header("content-type", "application/json")
            .body(Body::from(
                serde_json::to_vec(&json!({
                    "content": "send DM once",
                    "client_request_id": dm_request_id
                }))
                .unwrap(),
            ))
            .unwrap()
    };
    let (first_status, first_body) = oneshot(&mut app, dm_request()).await;
    let (retry_status, retry_body) = oneshot(&mut app, dm_request()).await;
    assert_eq!(first_status, StatusCode::OK);
    assert_eq!(retry_status, StatusCode::OK);
    let first_dm: serde_json::Value = serde_json::from_slice(&first_body).unwrap();
    let retried_dm: serde_json::Value = serde_json::from_slice(&retry_body).unwrap();
    assert_eq!(first_dm["id"], retried_dm["id"]);
    for (content, expected_status) in [
        ("ğ".repeat(4000), StatusCode::OK),
        ("ğ".repeat(4001), StatusCode::BAD_REQUEST),
    ] {
        let req = Request::builder()
            .method("POST")
            .uri(format!("/api/dm/messages/{dm_channel_id}"))
            .header("Authorization", &auth)
            .header("content-type", "application/json")
            .body(Body::from(
                serde_json::to_vec(&json!({ "content": content })).unwrap(),
            ))
            .unwrap();
        let (status, _) = oneshot(&mut app, req).await;
        assert_eq!(status, expected_status);
    }
    let dm_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM dm_messages WHERE channel_id = $1 AND user_id = $2 AND client_request_id = $3",
    )
    .bind(dm_channel_id)
    .bind(user_id)
    .bind(&dm_request_id)
    .fetch_one(&state.db)
    .await
    .unwrap();
    assert_eq!(dm_count, 1);
}

#[tokio::test]
async fn pin_authors_can_be_cleared_when_their_account_goes() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (_, state) = setup_app().await;
    // ON DELETE SET NULL needs a nullable column; NOT NULL would make the delete fail instead.
    for table in ["channel_pins", "dm_channel_pins"] {
        let nullable: String = sqlx::query_scalar(
            "SELECT is_nullable FROM information_schema.columns
             WHERE table_schema = current_schema() AND table_name = $1 AND column_name = 'pinned_by_id'",
        )
        .bind(table)
        .fetch_one(&state.db)
        .await
        .unwrap();
        assert_eq!(nullable, "YES", "{table}.pinned_by_id");
    }
}

#[tokio::test]
async fn only_authors_edit_their_messages_and_dm_peers_cannot_delete_them() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (author_auth, author_id, _) = register_named_user(&mut app, "msgauthor").await;
    let (other_auth, other_id, _) = register_named_user(&mut app, "msgother").await;

    // Server channel: a regular member cannot edit or delete the owner's message.
    let (_, channel_id, invite_code) =
        create_server_with_default_text_channel(&mut app, &state, &author_auth, "Authorship").await;
    let (status, _) = api_json(
        &mut app,
        "POST",
        "/api/servers/join",
        &other_auth,
        Some(json!({ "invite_code": invite_code })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, message) = api_json(
        &mut app,
        "POST",
        &format!("/api/messages/{channel_id}"),
        &author_auth,
        Some(json!({ "content": "original" })),
    )
    .await;
    assert!(status.is_success(), "send failed: {message}");
    let message_id = message["id"].as_str().unwrap().to_string();
    let item = format!("/api/messages/item/{message_id}");
    let (status, _) = api_json(
        &mut app,
        "PATCH",
        &item,
        &other_auth,
        Some(json!({ "content": "hijacked" })),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::FORBIDDEN,
        "a member cannot edit someone else's message"
    );
    let (status, _) = api_json(&mut app, "DELETE", &item, &other_auth, None).await;
    assert_eq!(
        status,
        StatusCode::FORBIDDEN,
        "a member without Manage Messages cannot delete it"
    );
    let (status, edited) = api_json(
        &mut app,
        "PATCH",
        &item,
        &author_auth,
        Some(json!({ "content": "edited" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "the author can edit: {edited}");

    // Direct message: the other participant cannot edit or delete it either.
    befriend(&state, author_id, other_id).await;
    let (status, dm) = api_json(
        &mut app,
        "POST",
        &format!("/api/dm/channels/{other_id}"),
        &author_auth,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "open DM failed: {dm}");
    let dm_id = dm["id"].as_str().unwrap().to_string();
    let (status, dm_message) = api_json(
        &mut app,
        "POST",
        &format!("/api/dm/messages/{dm_id}"),
        &author_auth,
        Some(json!({ "content": "private" })),
    )
    .await;
    assert!(status.is_success(), "DM send failed: {dm_message}");
    let dm_item = format!(
        "/api/dm/messages/item/{}",
        dm_message["id"].as_str().unwrap()
    );
    let (status, _) = api_json(
        &mut app,
        "PATCH",
        &dm_item,
        &other_auth,
        Some(json!({ "content": "hijacked" })),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::FORBIDDEN,
        "the peer cannot edit a DM they did not write"
    );
    let (status, _) = api_json(&mut app, "DELETE", &dm_item, &other_auth, None).await;
    assert_eq!(
        status,
        StatusCode::FORBIDDEN,
        "the peer cannot delete a DM they did not write"
    );
    let (status, _) = api_json(&mut app, "DELETE", &dm_item, &author_auth, None).await;
    assert!(status.is_success(), "the author can delete their DM");
}

#[tokio::test]
async fn hiding_a_channel_stops_message_delivery_without_waiting_for_the_permission_cache() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (owner_auth, _, _) = register_named_user(&mut app, "cacheowner").await;
    let (member_auth, _, _) = register_named_user(&mut app, "cachemember").await;
    let (server_id, channel_id, invite_code) =
        create_server_with_default_text_channel(&mut app, &state, &owner_auth, "Cache").await;
    let (status, _) = api_json(
        &mut app,
        "POST",
        "/api/servers/join",
        &member_auth,
        Some(json!({ "invite_code": invite_code })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let addr = spawn_ws_app(&state).await;
    let mut member_ws = connect_ws(addr, &member_auth).await;
    ws_subscribe(&mut member_ws, &[channel_id]).await;

    // The first delivery caches "may view" for this connection.
    let visible = format!("visible-{}", Uuid::new_v4());
    let (status, _) = api_json(
        &mut app,
        "POST",
        &format!("/api/messages/{channel_id}"),
        &owner_auth,
        Some(json!({ "content": visible })),
    )
    .await;
    assert!(status.is_success());
    let delivered = receive_ws_event(&mut member_ws, "NewMessage").await;
    assert!(delivered.to_string().contains(&visible));

    // Hiding the channel publishes ServerChannelsUpdated, which clears the cache, so the next
    // message is withheld well before the cache would expire on its own.
    let everyone_id = everyone_role_id(&state, server_id).await;
    let (status, body) = api_json(
        &mut app,
        "PUT",
        &format!("/api/channels/{channel_id}/overrides/{everyone_id}"),
        &owner_auth,
        Some(json!({ "allow": 0, "deny": PERM_VIEW })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "override failed: {body}");
    let hidden = format!("hidden-{}", Uuid::new_v4());
    let (status, _) = api_json(
        &mut app,
        "POST",
        &format!("/api/messages/{channel_id}"),
        &owner_auth,
        Some(json!({ "content": hidden })),
    )
    .await;
    assert!(status.is_success());
    assert_no_ws_event_mentioning(
        &mut member_ws,
        "NewMessage",
        &hidden,
        std::time::Duration::from_millis(1500),
    )
    .await;
}

#[tokio::test]
async fn message_search_combines_only_the_filters_a_request_uses() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (auth, _, _) = register_named_user(&mut app, "searcher").await;
    let (_, channel_id, _) =
        create_server_with_default_text_channel(&mut app, &state, &auth, "Search").await;
    for content in [
        "alpha plan",
        "beta plan",
        "100% sure",
        "100 percent",
        "Işık açık",
        "İzmir yolu",
    ] {
        let (status, body) = api_json(
            &mut app,
            "POST",
            &format!("/api/messages/{channel_id}"),
            &auth,
            Some(json!({ "content": content })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
    }
    let attachment = upload_text_file(&mut app, &auth, "plan.txt", b"attached bytes").await;
    send_with_attachment(&mut app, &auth, channel_id, attachment).await;

    let username: String = sqlx::query_scalar(
        "SELECT u.username FROM users u JOIN messages m ON m.user_id = u.id WHERE m.channel_id = $1 LIMIT 1",
    )
    .bind(channel_id)
    .fetch_one(&state.db)
    .await
    .unwrap();
    let mut search = async |query: String| {
        let (status, body) = api_json(
            &mut app,
            "GET",
            &format!("/api/messages/{channel_id}/search?{query}"),
            &auth,
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body.as_array()
            .unwrap()
            .iter()
            .map(|message| message["content"].as_str().unwrap().to_string())
            .collect::<Vec<_>>()
    };

    assert_eq!(search("q=PLAN".into()).await, ["alpha plan", "beta plan"]);
    assert_eq!(
        search("q=100%25".into()).await,
        ["100% sure"],
        "% is literal"
    );
    // Dotted and dotless I match each other, whichever way round they are written.
    for query in ["%C4%B1%C5%9F%C4%B1k", "I%C5%9EIK", "i%C5%9Fik"] {
        assert_eq!(search(format!("q={query}")).await, ["Işık açık"], "{query}");
    }
    for query in ["izmir", "IZMIR", "%C4%B0ZM%C4%B0R"] {
        assert_eq!(
            search(format!("q={query}")).await,
            ["İzmir yolu"],
            "{query}"
        );
    }
    assert_eq!(search("has_attachment=true".into()).await, ["file"]);
    assert_eq!(
        search(format!("from={username}&q=beta")).await,
        ["beta plan"]
    );
    assert!(search("from=nobody_matches_this&q=plan".into())
        .await
        .is_empty());
    assert!(search("q=".into()).await.is_empty());
    sqlx::query(
        "UPDATE messages SET created_at = NOW() - INTERVAL '3 days' WHERE content = 'alpha plan'",
    )
    .execute(&state.db)
    .await
    .unwrap();
    assert_eq!(search("q=plan&days=2".into()).await, ["beta plan"]);
    assert_eq!(
        search("q=plan&days=7".into()).await,
        ["alpha plan", "beta plan"]
    );
    assert!(
        search("days=7".into()).await.is_empty(),
        "a time span alone lists nothing"
    );
}

#[tokio::test]
async fn server_search_covers_only_the_channels_the_member_sees() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (owner_auth, _, _) = register_named_user(&mut app, "wideowner").await;
    let (member_auth, member_id, _) = register_named_user(&mut app, "widemember").await;
    let (stranger_auth, _, _) = register_named_user(&mut app, "widestranger").await;
    let (server_id, first, _) =
        create_server_with_default_text_channel(&mut app, &state, &owner_auth, "Wide").await;
    let (_, elsewhere, _) =
        create_server_with_default_text_channel(&mut app, &state, &owner_auth, "Other").await;
    sqlx::query("INSERT INTO server_members (server_id, user_id) VALUES ($1, $2)")
        .bind(server_id)
        .bind(member_id)
        .execute(&state.db)
        .await
        .unwrap();
    let mut channels = vec![("first", first), ("elsewhere", elsewhere)];
    for (name, channel_type) in [("lounge", "voice"), ("hidden", "text")] {
        let (_, channel) = api_json(
            &mut app,
            "POST",
            "/api/channels",
            &owner_auth,
            Some(json!({ "server_id": server_id, "name": name, "channel_type": channel_type })),
        )
        .await;
        channels.push((
            name,
            Uuid::parse_str(channel["id"].as_str().unwrap()).unwrap(),
        ));
    }
    let hidden = channels[3].1;
    let everyone = everyone_role_id(&state, server_id).await;
    put_channel_override_row(&state, hidden, everyone, 0, 1).await;
    for (name, channel) in &channels {
        let (status, body) = api_json(
            &mut app,
            "POST",
            &format!("/api/messages/{channel}"),
            &owner_auth,
            Some(json!({ "content": format!("friday in {name}") })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
    }

    let uri = format!("/api/messages/servers/{server_id}/search?q=friday");
    let found = |body: &serde_json::Value| -> Vec<(String, String)> {
        body.as_array()
            .unwrap()
            .iter()
            .map(|message| {
                (
                    message["content"].as_str().unwrap().to_string(),
                    message["channel_id"].as_str().unwrap().to_string(),
                )
            })
            .collect()
    };
    let (status, body) = api_json(&mut app, "GET", &uri, &member_auth, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(
        found(&body),
        [
            ("friday in first".to_string(), first.to_string()),
            ("friday in lounge".to_string(), channels[2].1.to_string()),
        ]
    );
    let (_, body) = api_json(&mut app, "GET", &uri, &owner_auth, None).await;
    assert_eq!(found(&body).len(), 3, "the owner sees the hidden channel");
    let (status, _) = api_json(&mut app, "GET", &uri, &stranger_auth, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let mut last = StatusCode::OK;
    for _ in 0..30 {
        last = api_json(&mut app, "GET", &uri, &member_auth, None).await.0;
    }
    assert_eq!(last, StatusCode::TOO_MANY_REQUESTS);
}

#[tokio::test]
async fn quoted_message_text_leaves_the_audit_log_with_the_message_or_the_account() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (owner_auth, owner_id, _) = register_named_user(&mut app, "previewowner").await;
    let (author_auth, author_id, author_password) =
        register_named_user(&mut app, "previewauthor").await;
    let (server_id, channel_id, invite_code) =
        create_server_with_default_text_channel(&mut app, &state, &owner_auth, "Previews").await;
    join_with_invite(&mut app, &author_auth, &invite_code).await;

    // Sends a message in `channel` and edits it once, leaving one edit record with a quote.
    async fn edited_message(app: &mut axum::Router, auth: &str, channel: Uuid, text: &str) -> Uuid {
        let (status, message) = api_json(
            app,
            "POST",
            &format!("/api/messages/{channel}"),
            auth,
            Some(json!({ "content": format!("{text} before") })),
        )
        .await;
        assert!(status.is_success(), "send failed: {message}");
        let id = message["id"].as_str().unwrap().to_string();
        let (status, body) = api_json(
            app,
            "PATCH",
            &format!("/api/messages/item/{id}"),
            auth,
            Some(json!({ "content": format!("{text} after") })),
        )
        .await;
        assert!(status.is_success(), "edit failed: {body}");
        Uuid::parse_str(&id).unwrap()
    }
    // The edit record of a message: (record exists, it still quotes text).
    async fn edit_record(state: &AppState, message_id: Uuid) -> (bool, bool) {
        let details: Option<serde_json::Value> = sqlx::query_scalar(
            "SELECT details FROM audit_log WHERE action = 'message_edit' AND resource_id = $1",
        )
        .bind(message_id)
        .fetch_optional(&state.db)
        .await
        .unwrap();
        match details {
            Some(details) => (
                true,
                details.get("before_preview").is_some() || details.get("after_preview").is_some(),
            ),
            None => (false, false),
        }
    }

    // Deleting one message clears its quote and keeps the record.
    let deleted_one = edited_message(&mut app, &owner_auth, channel_id, "single").await;
    let kept = edited_message(&mut app, &owner_auth, channel_id, "kept").await;
    assert_eq!(edit_record(&state, deleted_one).await, (true, true));
    let (status, _) = api_json(
        &mut app,
        "DELETE",
        &format!("/api/messages/item/{deleted_one}"),
        &owner_auth,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(edit_record(&state, deleted_one).await, (true, false));
    assert_eq!(edit_record(&state, kept).await, (true, true));

    // Deleting a channel takes its messages along; the periodic cleanup clears those quotes.
    let (status, channel) = api_json(
        &mut app,
        "POST",
        "/api/channels",
        &owner_auth,
        Some(json!({ "server_id": server_id, "name": "short-lived", "channel_type": "text" })),
    )
    .await;
    assert!(status.is_success(), "channel create failed: {channel}");
    let doomed_channel = Uuid::parse_str(channel["id"].as_str().unwrap()).unwrap();
    let cascaded = edited_message(&mut app, &owner_auth, doomed_channel, "cascade").await;
    let (status, _) = api_json(
        &mut app,
        "DELETE",
        &format!("/api/channels/{doomed_channel}"),
        &owner_auth,
        None,
    )
    .await;
    assert!(status.is_success());
    assert_eq!(edit_record(&state, cascaded).await, (true, true));
    voxpery_server::services::audit::purge_stale(&state.db)
        .await
        .unwrap();
    assert_eq!(edit_record(&state, cascaded).await, (true, false));
    assert_eq!(edit_record(&state, kept).await, (true, true));

    // Deleting an account clears the quotes of its messages and of what AutoMod blocked.
    let authored = edited_message(&mut app, &author_auth, channel_id, "authored").await;
    sqlx::query(
        r#"INSERT INTO audit_log (actor_id, server_id, action, resource_type, details)
           VALUES ($1, $2, 'automod_message_block', 'message', $3)"#,
    )
    .bind(author_id)
    .bind(server_id)
    .bind(json!({
        "rule_name": "links",
        "trigger_type": "link_filter",
        "matched_value": "https://blocked.example",
        "content_preview": "see https://blocked.example",
        "content_truncated": false
    }))
    .execute(&state.db)
    .await
    .unwrap();
    let (status, body) = api_json(
        &mut app,
        "DELETE",
        "/api/auth/account",
        &author_auth,
        Some(json!({ "confirm": "DELETE", "password": author_password })),
    )
    .await;
    assert!(status.is_success(), "account deletion failed: {body}");
    assert_eq!(edit_record(&state, authored).await, (true, false));
    let blocked: serde_json::Value = sqlx::query_scalar(
        "SELECT details FROM audit_log WHERE server_id = $1 AND action = 'automod_message_block'",
    )
    .bind(server_id)
    .fetch_one(&state.db)
    .await
    .unwrap();
    assert!(blocked.get("content_preview").is_none() && blocked.get("matched_value").is_none());
    assert_eq!(blocked["rule_name"], "links");

    // Records older than the retention period are deleted; newer ones stay.
    let aged = |days: i32| {
        sqlx::query_scalar::<_, Uuid>(
            r#"INSERT INTO audit_log (at, actor_id, server_id, action, resource_type)
               VALUES (NOW() - make_interval(days => $1), $2, $3, 'server_update', 'server')
               RETURNING id"#,
        )
        .bind(days)
        .bind(owner_id)
        .bind(server_id)
        .fetch_one(&state.db)
    };
    let expired = aged(181).await.unwrap();
    let recent = aged(179).await.unwrap();
    let (_, deleted) = voxpery_server::services::audit::purge_stale(&state.db)
        .await
        .unwrap();
    assert!(deleted >= 1);
    let remaining: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM audit_log WHERE id = ANY($1)")
        .bind(vec![expired, recent])
        .fetch_all(&state.db)
        .await
        .unwrap();
    assert_eq!(remaining, vec![recent]);
}

#[tokio::test]
async fn unread_mentions_and_mutes_are_kept_on_the_server() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (owner_auth, _, _) = register_named_user(&mut app, "notifyowner").await;
    let (member_auth, member_id, _) = register_named_user(&mut app, "notifymember").await;
    let (late_auth, late_id, _) = register_named_user(&mut app, "notifylate").await;
    let (stranger_auth, _, _) = register_named_user(&mut app, "notifystranger").await;
    let (server_id, channel_id, invite_code) =
        create_server_with_default_text_channel(&mut app, &state, &owner_auth, "Notify").await;
    join_with_invite(&mut app, &member_auth, &invite_code).await;
    let username_of = |user_id: Uuid| {
        sqlx::query_scalar::<_, String>("SELECT username FROM users WHERE id = $1")
            .bind(user_id)
            .fetch_one(&state.db)
    };
    let member_name = username_of(member_id).await.unwrap();
    let late_name = username_of(late_id).await.unwrap();

    async fn send(app: &mut axum::Router, auth: &str, channel: Uuid, content: &str) -> Uuid {
        let (status, message) = api_json(
            app,
            "POST",
            &format!("/api/messages/{channel}"),
            auth,
            Some(json!({ "content": content })),
        )
        .await;
        assert!(status.is_success(), "send failed: {message}");
        Uuid::parse_str(message["id"].as_str().unwrap()).unwrap()
    }
    // (unread_count, mention_count) of one channel in the caller's notification state.
    async fn counts(app: &mut axum::Router, auth: &str, channel: Uuid) -> Option<(i64, i64)> {
        let (status, body) = api_json(app, "GET", "/api/notifications/state", auth, None).await;
        assert_eq!(status, StatusCode::OK, "state failed: {body}");
        body["channels"]
            .as_array()
            .unwrap()
            .iter()
            .find(|entry| entry["channel_id"] == json!(channel))
            .map(|entry| {
                (
                    entry["unread_count"].as_i64().unwrap(),
                    entry["mention_count"].as_i64().unwrap(),
                )
            })
    }

    // Nothing is unread before anyone wrote.
    assert_eq!(counts(&mut app, &member_auth, channel_id).await, None);

    let first = send(&mut app, &owner_auth, channel_id, "plain words").await;
    let named = send(
        &mut app,
        &owner_auth,
        channel_id,
        &format!("hello @{member_name} and @{late_name}"),
    )
    .await;
    send(&mut app, &owner_auth, channel_id, "@everyone listen").await;
    // A member without the permission cannot raise a mass mention.
    send(&mut app, &member_auth, channel_id, "@everyone me too").await;

    assert_eq!(
        counts(&mut app, &member_auth, channel_id).await,
        Some((3, 2))
    );
    // The author's own messages are never unread for them; the member's one is.
    assert_eq!(
        counts(&mut app, &owner_auth, channel_id).await,
        Some((1, 0))
    );
    // Someone who was not a member yet is not stored as mentioned, and joins with nothing unread.
    let stored: Vec<Uuid> =
        sqlx::query_scalar("SELECT user_id FROM message_mentions WHERE message_id = $1")
            .bind(named)
            .fetch_all(&state.db)
            .await
            .unwrap();
    assert_eq!(stored, vec![member_id]);
    join_with_invite(&mut app, &late_auth, &invite_code).await;
    assert_eq!(counts(&mut app, &late_auth, channel_id).await, None);

    // Editing rewrites the mentions of the message and keeps its original time.
    let (status, body) = api_json(
        &mut app,
        "PATCH",
        &format!("/api/messages/item/{named}"),
        &owner_auth,
        Some(json!({ "content": format!("hello @{late_name}") })),
    )
    .await;
    assert!(status.is_success(), "edit failed: {body}");
    assert_eq!(
        counts(&mut app, &member_auth, channel_id).await,
        Some((3, 1))
    );
    assert_eq!(counts(&mut app, &late_auth, channel_id).await, None);

    // Reading up to a message moves the mark there; the other sessions of the reader hear of it.
    let addr = spawn_ws_app(&state).await;
    let mut other_session = connect_ws(addr, &member_auth).await;
    ws_barrier(&mut other_session).await;
    let read_uri = format!("/api/notifications/channels/{channel_id}/read");
    let (status, body) = api_json(
        &mut app,
        "POST",
        &read_uri,
        &member_auth,
        Some(json!({ "message_id": first })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "read failed: {body}");
    let event = receive_ws_event(&mut other_session, "ChannelRead").await;
    assert_eq!(event["data"]["channel_id"], json!(channel_id));
    assert_eq!(event["data"]["user_id"], json!(member_id));
    assert_eq!(
        counts(&mut app, &member_auth, channel_id).await,
        Some((2, 1))
    );

    let (status, _) = api_json(&mut app, "POST", &read_uri, &member_auth, Some(json!({}))).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(counts(&mut app, &member_auth, channel_id).await, None);
    // The mark only moves forward.
    let (status, _) = api_json(
        &mut app,
        "POST",
        &read_uri,
        &member_auth,
        Some(json!({ "message_id": first })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(counts(&mut app, &member_auth, channel_id).await, None);
    // The owner's own mark is untouched by the member's reading.
    assert_eq!(
        counts(&mut app, &owner_auth, channel_id).await,
        Some((1, 0))
    );

    // A channel the member cannot see: no mention is stored and nothing is reported.
    let (status, channel) = api_json(
        &mut app,
        "POST",
        "/api/channels",
        &owner_auth,
        Some(json!({ "server_id": server_id, "name": "owners-only", "channel_type": "text" })),
    )
    .await;
    assert!(status.is_success(), "channel create failed: {channel}");
    let hidden_channel = Uuid::parse_str(channel["id"].as_str().unwrap()).unwrap();
    let everyone = everyone_role_id(&state, server_id).await;
    put_channel_override_row(&state, hidden_channel, everyone, 0, 1).await;
    let hidden_message = send(
        &mut app,
        &owner_auth,
        hidden_channel,
        &format!("secret @{member_name}"),
    )
    .await;
    let hidden_mentions: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM message_mentions WHERE message_id = $1")
            .bind(hidden_message)
            .fetch_one(&state.db)
            .await
            .unwrap();
    assert_eq!(hidden_mentions, 0);
    assert_eq!(counts(&mut app, &member_auth, hidden_channel).await, None);
    let (status, _) = api_json(
        &mut app,
        "POST",
        &format!("/api/notifications/channels/{hidden_channel}/read"),
        &member_auth,
        Some(json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    // Someone outside the server cannot move a mark there either.
    let (status, _) = api_json(&mut app, "POST", &read_uri, &stranger_auth, Some(json!({}))).await;
    assert!(
        status == StatusCode::FORBIDDEN || status == StatusCode::NOT_FOUND,
        "unexpected status {status}"
    );

    // Mutes are stored per account; servers and channels the account is not in are ignored.
    let (foreign_server, foreign_channel, _) =
        create_server_with_default_text_channel(&mut app, &state, &stranger_auth, "Elsewhere")
            .await;
    let (status, mutes) = api_json(
        &mut app,
        "PUT",
        "/api/notifications/mutes",
        &member_auth,
        Some(json!({
            "server_ids": [server_id, foreign_server],
            "channel_ids": [channel_id, foreign_channel],
            "muted": true
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "mute failed: {mutes}");
    assert_eq!(mutes["muted_server_ids"], json!([server_id]));
    assert_eq!(mutes["muted_channel_ids"], json!([channel_id]));
    let (_, state_body) = api_json(
        &mut app,
        "GET",
        "/api/notifications/state",
        &member_auth,
        None,
    )
    .await;
    assert_eq!(state_body["muted_server_ids"], json!([server_id]));
    assert_eq!(state_body["muted_channel_ids"], json!([channel_id]));
    let (status, mutes) = api_json(
        &mut app,
        "PUT",
        "/api/notifications/mutes",
        &member_auth,
        Some(json!({ "server_ids": [server_id], "muted": false })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(mutes["muted_server_ids"], json!([]));
    assert_eq!(mutes["muted_channel_ids"], json!([channel_id]));
}

#[tokio::test]
async fn reactions_share_one_rate_limit_across_channels_and_dms() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (auth, user_id, _) = register_named_user(&mut app, "reactrate").await;
    let (_, peer_id, _) = register_named_user(&mut app, "reactpeer").await;
    let (_, channel_id, _) =
        create_server_with_default_text_channel(&mut app, &state, &auth, "reaction rate").await;

    let (status, message) = api_json(
        &mut app,
        "POST",
        &format!("/api/messages/{channel_id}"),
        &auth,
        Some(json!({ "content": "react to me" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{message}");
    let message_id = message["id"].as_str().unwrap().to_string();

    befriend(&state, user_id, peer_id).await;
    let (status, dm_channel) = api_json(
        &mut app,
        "POST",
        &format!("/api/dm/channels/{peer_id}"),
        &auth,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{dm_channel}");
    let dm_channel_id = dm_channel["id"].as_str().unwrap().to_string();
    let (status, dm_message) = api_json(
        &mut app,
        "POST",
        &format!("/api/dm/messages/{dm_channel_id}"),
        &auth,
        Some(json!({ "content": "react here too" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{dm_message}");
    let dm_message_id = dm_message["id"].as_str().unwrap().to_string();

    // Thirty changes in ten seconds are fine; adding and removing both count.
    let reactions = format!("/api/messages/item/{message_id}/reactions");
    for n in 0..30 {
        let (status, body) = if n % 2 == 0 {
            api_json(
                &mut app,
                "POST",
                &reactions,
                &auth,
                Some(json!({ "emoji": "👍" })),
            )
            .await
        } else {
            api_json(
                &mut app,
                "DELETE",
                &format!("{reactions}?emoji=%F0%9F%91%8D"),
                &auth,
                None,
            )
            .await
        };
        assert_eq!(status, StatusCode::OK, "reaction {n}: {body}");
    }

    // The DM reaction shares the same per-user budget.
    let (status, body) = api_json(
        &mut app,
        "POST",
        &format!("/api/dm/messages/item/{dm_message_id}/reactions"),
        &auth,
        Some(json!({ "emoji": "👍" })),
    )
    .await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS, "{body}");
}

#[tokio::test]
async fn mark_unread_moves_the_read_mark_back_to_the_chosen_message() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (owner_auth, _, _) = register_named_user(&mut app, "unreadowner").await;
    let (member_auth, member_id, _) = register_named_user(&mut app, "unreadmember").await;
    let (stranger_auth, _, _) = register_named_user(&mut app, "unreadstranger").await;
    let (_, channel_id, invite_code) =
        create_server_with_default_text_channel(&mut app, &state, &owner_auth, "Unread").await;
    join_with_invite(&mut app, &member_auth, &invite_code).await;

    let mut ids = Vec::new();
    for (auth, content) in [
        (&owner_auth, "one"),
        (&owner_auth, "two"),
        (&member_auth, "mine"),
        (&owner_auth, "three"),
    ] {
        let (status, message) = api_json(
            &mut app,
            "POST",
            &format!("/api/messages/{channel_id}"),
            auth,
            Some(json!({ "content": content })),
        )
        .await;
        assert!(status.is_success(), "send failed: {message}");
        ids.push(Uuid::parse_str(message["id"].as_str().unwrap()).unwrap());
    }
    let (status, body) = api_json(
        &mut app,
        "POST",
        &format!("/api/notifications/channels/{channel_id}/read"),
        &member_auth,
        Some(json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");

    // From "two" on: "two" and "three" are unread; the member's own message never is.
    let unread_uri = format!("/api/notifications/channels/{channel_id}/unread");
    let (status, body) = api_json(
        &mut app,
        "POST",
        &unread_uri,
        &member_auth,
        Some(json!({ "message_id": ids[1] })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["unread_count"], 2);
    let (status, state_body) = api_json(
        &mut app,
        "GET",
        "/api/notifications/state",
        &member_auth,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let entry = state_body["channels"]
        .as_array()
        .unwrap()
        .iter()
        .find(|entry| entry["channel_id"] == json!(channel_id))
        .cloned()
        .expect("the channel is unread again");
    assert_eq!(entry["unread_count"], 2);
    let mark: Option<Uuid> = sqlx::query_scalar(
        "SELECT last_read_message_id FROM channel_reads WHERE channel_id = $1 AND user_id = $2",
    )
    .bind(channel_id)
    .bind(member_id)
    .fetch_one(&state.db)
    .await
    .unwrap();
    assert_eq!(mark, Some(ids[0]));

    // From the first message on, everything of others is unread.
    let (status, body) = api_json(
        &mut app,
        "POST",
        &unread_uri,
        &member_auth,
        Some(json!({ "message_id": ids[0] })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["unread_count"], 3);

    // Someone who cannot see the channel cannot move a mark in it, and unknown messages are refused.
    let (status, _) = api_json(
        &mut app,
        "POST",
        &unread_uri,
        &stranger_auth,
        Some(json!({ "message_id": ids[0] })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = api_json(
        &mut app,
        "POST",
        &unread_uri,
        &member_auth,
        Some(json!({ "message_id": Uuid::new_v4() })),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn a_reply_shows_the_answered_message_as_it_is_now_in_channels_and_dms() {
    if test_db_url().is_none() {
        eprintln!("SKIP: database is not configured");
        return;
    }
    let (mut app, state) = setup_app().await;
    let (author_auth, author_id, _) = register_named_user(&mut app, "replyauthor").await;
    let (peer_auth, peer_id, _) = register_named_user(&mut app, "replypeer").await;
    befriend(&state, author_id, peer_id).await;
    let (_, text_channel, invite_code) =
        create_server_with_default_text_channel(&mut app, &state, &author_auth, "Reply Server")
            .await;
    join_with_invite(&mut app, &peer_auth, &invite_code).await;
    let (_, other_channel, _) =
        create_server_with_default_text_channel(&mut app, &state, &author_auth, "Secret Server")
            .await;
    let (status, dm) = api_json(
        &mut app,
        "POST",
        &format!("/api/dm/channels/{peer_id}"),
        &author_auth,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{dm}");
    let author_name: String = sqlx::query_scalar("SELECT username FROM users WHERE id = $1")
        .bind(author_id)
        .fetch_one(&state.db)
        .await
        .unwrap();
    let (status, elsewhere) = api_json(
        &mut app,
        "POST",
        &format!("/api/messages/{other_channel}"),
        &author_auth,
        Some(json!({ "content": "not for everyone" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{elsewhere}");

    let conversations = [
        ("/api/messages", text_channel.to_string()),
        ("/api/dm/messages", dm["id"].as_str().unwrap().to_string()),
    ];
    for (base, channel) in conversations {
        let list = format!("{base}/{channel}");
        let (status, target) = api_json(
            &mut app,
            "POST",
            &list,
            &author_auth,
            Some(json!({ "content": "> @someone: old quote\n\nthe question" })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{target}");
        assert!(target.get("reply_to").is_none(), "{target}");
        let target_id = target["id"].as_str().unwrap().to_string();

        let request_id = Uuid::new_v4().to_string();
        let body = json!({
            "content": "the answer",
            "reply_to_message_id": target_id,
            "client_request_id": request_id,
        });
        // The second request is a network retry and returns the same reply.
        let mut reply_id = String::new();
        for _ in 0..2 {
            let (status, reply) =
                api_json(&mut app, "POST", &list, &peer_auth, Some(body.clone())).await;
            assert_eq!(status, StatusCode::OK, "{reply}");
            assert_eq!(reply["content"], "the answer");
            assert_eq!(
                reply["reply_to"],
                json!({
                    "id": target_id,
                    "author": { "user_id": author_id, "username": author_name },
                    "preview": "the question",
                    "has_attachments": false,
                    "deleted": false,
                })
            );
            reply_id = reply["id"].as_str().unwrap().to_string();
        }

        // The preview is read from the answered message, so an edit shows; an edit of the reply
        // itself keeps what it answers.
        let long_text = "x".repeat(200);
        for (auth, id, text) in [
            (&author_auth, &target_id, long_text.as_str()),
            (&peer_auth, &reply_id, "a better answer"),
        ] {
            let (status, body) = api_json(
                &mut app,
                "PATCH",
                &format!("{base}/item/{id}"),
                auth,
                Some(json!({ "content": text })),
            )
            .await;
            assert_eq!(status, StatusCode::OK, "{body}");
        }
        let (_, page) = api_json(&mut app, "GET", &list, &peer_auth, None).await;
        let reply = page
            .as_array()
            .unwrap()
            .iter()
            .find(|message| message["id"] == reply_id.as_str())
            .unwrap();
        assert_eq!(reply["content"], "a better answer");
        let preview = reply["reply_to"]["preview"].as_str().unwrap();
        assert_eq!(preview.chars().count(), 120);
        assert!(preview.ends_with('…'));

        // A message of another channel is treated as gone and nothing of it is shown.
        let (status, foreign) = api_json(
            &mut app,
            "POST",
            &list,
            &peer_auth,
            Some(json!({ "content": "guess", "reply_to_message_id": elsewhere["id"] })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{foreign}");
        let gone = json!({
            "id": null,
            "author": null,
            "preview": "",
            "has_attachments": false,
            "deleted": true,
        });
        assert_eq!(foreign["reply_to"], gone);

        let (status, _) = api_json(
            &mut app,
            "DELETE",
            &format!("{base}/item/{target_id}"),
            &author_auth,
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let (status, reacted) = api_json(
            &mut app,
            "POST",
            &format!("{base}/item/{reply_id}/reactions"),
            &author_auth,
            Some(json!({ "emoji": "👍" })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{reacted}");
        assert_eq!(reacted["content"], "a better answer");
        assert_eq!(reacted["reply_to"], gone);
    }
}

/// Puts a page into the link preview cache, so that no test asks another site for it.
async fn cache_linked_page(state: &AppState, url: &str, title: &str) {
    use sha2::{Digest, Sha256};
    sqlx::query(
        "INSERT INTO link_preview_cache (url_hash, host, title, description, image_url)
         VALUES ($1, 'example.com', $2, 'About it', 'https://img.example.com/a.png')",
    )
    .bind(Sha256::digest(url.as_bytes()).to_vec())
    .bind(title)
    .execute(&state.db)
    .await
    .unwrap();
}

#[tokio::test]
async fn link_previews_follow_the_message_in_channels_and_dms() {
    if test_db_url().is_none() {
        eprintln!("SKIP: database is not configured");
        return;
    }
    let (mut app, state) = setup_app_with_link_previews().await;
    let (author_auth, author_id, _) = register_named_user(&mut app, "linkauthor").await;
    let (peer_auth, peer_id, _) = register_named_user(&mut app, "linkpeer").await;
    befriend(&state, author_id, peer_id).await;
    let (_, text_channel, invite_code) =
        create_server_with_default_text_channel(&mut app, &state, &author_auth, "Link Server")
            .await;
    join_with_invite(&mut app, &peer_auth, &invite_code).await;
    let (_, dm) = api_json(
        &mut app,
        "POST",
        &format!("/api/dm/channels/{peer_id}"),
        &author_auth,
        None,
    )
    .await;
    let dm_channel: Uuid = dm["id"].as_str().unwrap().parse().unwrap();

    let addr = spawn_ws_app(&state).await;
    let mut peer_ws = connect_ws(addr, &peer_auth).await;
    ws_subscribe(&mut peer_ws, &[text_channel, dm_channel]).await;

    for (base, channel) in [
        ("/api/messages", text_channel),
        ("/api/dm/messages", dm_channel),
    ] {
        let first = format!("https://example.com/{}", Uuid::new_v4());
        let second = format!("https://example.com/{}", Uuid::new_v4());
        cache_linked_page(&state, &first, "First page").await;
        cache_linked_page(&state, &second, "Second page").await;
        let card = |url: &str, title: &str| {
            json!([{
                "url": url,
                "host": "example.com",
                "title": title,
                "description": "About it",
                "image_url": "https://img.example.com/a.png",
            }])
        };
        let list = format!("{base}/{channel}");

        // The message is there at once; its card follows for everyone in the conversation.
        let (status, sent) = api_json(
            &mut app,
            "POST",
            &list,
            &author_auth,
            Some(json!({ "content": format!("look at {first}!") })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{sent}");
        let id = sent["id"].as_str().unwrap().to_string();
        let event = receive_ws_event(&mut peer_ws, "MessageUpdated").await;
        assert_eq!(event["data"]["message"]["id"], id.as_str());
        assert_eq!(
            event["data"]["message"]["link_previews"],
            card(&first, "First page")
        );
        assert!(event["data"]["message"]["edited_at"].is_null());

        // Editing the words around the link keeps the card; another link replaces it.
        let item = format!("{base}/item/{id}");
        let (_, edited) = api_json(
            &mut app,
            "PATCH",
            &item,
            &author_auth,
            Some(json!({ "content": format!("please look at {first}") })),
        )
        .await;
        assert_eq!(edited["link_previews"], card(&first, "First page"));
        receive_ws_event(&mut peer_ws, "MessageUpdated").await;
        let (_, edited) = api_json(
            &mut app,
            "PATCH",
            &item,
            &author_auth,
            Some(json!({ "content": format!("sorry, {second}") })),
        )
        .await;
        assert!(edited.get("link_previews").is_none(), "{edited}");
        receive_ws_event(&mut peer_ws, "MessageUpdated").await;
        let event = receive_ws_event(&mut peer_ws, "MessageUpdated").await;
        assert_eq!(
            event["data"]["message"]["link_previews"],
            card(&second, "Second page")
        );
        let (_, history) = api_json(&mut app, "GET", &list, &peer_auth, None).await;
        let messages = history["messages"].as_array().or(history.as_array());
        assert_eq!(
            messages.unwrap().last().unwrap()["link_previews"],
            card(&second, "Second page")
        );

        // Only the author can take the card off, and it stays off.
        let cards = format!("{item}/link-previews");
        let (status, _) = api_json(&mut app, "DELETE", &cards, &peer_auth, None).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        let (status, plain) = api_json(&mut app, "DELETE", &cards, &author_auth, None).await;
        assert_eq!(status, StatusCode::OK, "{plain}");
        assert!(plain.get("link_previews").is_none(), "{plain}");
        let event = receive_ws_event(&mut peer_ws, "MessageUpdated").await;
        assert!(event["data"]["message"].get("link_previews").is_none());
        api_json(
            &mut app,
            "PATCH",
            &item,
            &author_auth,
            Some(json!({ "content": format!("back to {first}") })),
        )
        .await;
        receive_ws_event(&mut peer_ws, "MessageUpdated").await;

        // A sender who wants no cards gets none.
        let (_, silent) = api_json(
            &mut app,
            "POST",
            &list,
            &author_auth,
            Some(json!({ "content": format!("quietly {first}"), "link_previews": false })),
        )
        .await;
        assert_no_ws_event_mentioning(
            &mut peer_ws,
            "MessageUpdated",
            "First page",
            std::time::Duration::from_millis(400),
        )
        .await;
        assert!(silent.get("link_previews").is_none());
    }
}

#[tokio::test]
async fn link_previews_request_no_local_address_and_nothing_while_off() {
    if test_db_url().is_none() {
        eprintln!("SKIP: database is not configured");
        return;
    }
    // Every page that is asked for leaves a row in the cache, also when it cannot be read.
    async fn was_read(state: &AppState, url: &str) -> bool {
        use sha2::{Digest, Sha256};
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM link_preview_cache WHERE url_hash = $1)")
            .bind(Sha256::digest(url.as_bytes()).to_vec())
            .fetch_one(&state.db)
            .await
            .unwrap()
    }
    let marker = Uuid::new_v4();
    let (mut app, state) = setup_app_with_link_previews().await;
    let (auth, _, _) = register_named_user(&mut app, "linklocal").await;
    let (_, channel, _) =
        create_server_with_default_text_channel(&mut app, &state, &auth, "Local Server").await;
    let local = [
        format!("https://127.0.0.1/{marker}"),
        format!("https://localhost/{marker}"),
        format!("https://[::1]/{marker}"),
    ];
    let (status, _) = api_json(
        &mut app,
        "POST",
        &format!("/api/messages/{channel}"),
        &auth,
        Some(json!({ "content": local.join(" ") })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let page = format!("https://example.com/{marker}");
    cache_linked_page(&state, &page, "Known page").await;
    let (mut app, state) = setup_app().await;
    let unknown = format!("https://example.com/unknown/{marker}");
    let (status, sent) = api_json(
        &mut app,
        "POST",
        &format!("/api/messages/{channel}"),
        &auth,
        Some(json!({ "content": format!("{page} {unknown}") })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{sent}");
    tokio::time::sleep(std::time::Duration::from_millis(400)).await;
    for url in local.iter().chain([&unknown]) {
        assert!(!was_read(&state, url).await, "{url}");
    }
    let stored: Option<serde_json::Value> =
        sqlx::query_scalar("SELECT link_previews FROM messages WHERE id = $1")
            .bind(sent["id"].as_str().unwrap().parse::<Uuid>().unwrap())
            .fetch_one(&state.db)
            .await
            .unwrap();
    assert_eq!(stored, None);

    // Cards from before it was turned off would load their pictures from other sites.
    sqlx::query("UPDATE messages SET link_previews = '[{\"url\":\"https://example.com/\",\"host\":\"example.com\",\"title\":\"Old\"}]' WHERE id = $1")
        .bind(sent["id"].as_str().unwrap().parse::<Uuid>().unwrap())
        .execute(&state.db)
        .await
        .unwrap();
    let (_, history) = api_json(
        &mut app,
        "GET",
        &format!("/api/messages/{channel}"),
        &auth,
        None,
    )
    .await;
    assert!(!history.to_string().contains("link_previews"), "{history}");

    sqlx::query("UPDATE link_preview_cache SET fetched_at = NOW() - INTERVAL '25 hours' WHERE title = 'Known page'")
        .execute(&state.db)
        .await
        .unwrap();
    voxpery_server::services::link_previews::purge_expired_cache(&state.db)
        .await
        .unwrap();
    assert!(!was_read(&state, &page).await);
}
