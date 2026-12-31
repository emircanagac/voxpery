use super::*;

#[tokio::test]
async fn websocket_rejects_query_token_but_accepts_protocol_token() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;

    let uid = Uuid::new_v4();
    let email = format!("ws-{}@example.com", uid);
    let username = format!("wsuser_{}", uid.as_u128() % 1_000_000);
    let password = test_credential("default");
    let (token, _) = register_user(&mut app, &email, &username, password).await;

    // Start a real HTTP server for websocket handshake tests.
    let ws_app = build_app(state.clone(), vec!["http://localhost:5173".to_string()]);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server_handle = tokio::spawn(async move {
        let _ = axum::serve(listener, ws_app).await;
    });

    // Legacy query-token flow must fail.
    let mut legacy_req = format!("ws://{}/ws?token={}", addr, token)
        .into_client_request()
        .unwrap();
    legacy_req
        .headers_mut()
        .insert("Origin", HeaderValue::from_static("http://localhost:5173"));
    let legacy_err = connect_async(legacy_req)
        .await
        .expect_err("legacy query token must be rejected");
    match legacy_err {
        tokio_tungstenite::tungstenite::Error::Http(resp) => {
            assert_eq!(resp.status(), StatusCode::UNAUTHORIZED)
        }
        other => panic!("expected HTTP 401 handshake error, got {other:?}"),
    }

    // Protocol token flow must succeed.
    let mut protocol_req = format!("ws://{}/ws", addr).into_client_request().unwrap();
    protocol_req.headers_mut().insert(
        "Sec-WebSocket-Protocol",
        HeaderValue::from_str(&format!("voxpery.auth,{}", token)).unwrap(),
    );
    let (_ws_stream, response) = connect_async(protocol_req)
        .await
        .expect("protocol token websocket must connect");
    assert_eq!(response.status(), StatusCode::SWITCHING_PROTOCOLS);

    server_handle.abort();
}

#[tokio::test]
async fn voice_moderation_is_audited_and_queryable_with_permission_and_pagination() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let permission_updates = Arc::new(tokio::sync::Mutex::new(Vec::<serde_json::Value>::new()));
    let captured_updates = permission_updates.clone();
    let livekit_app = axum::Router::new().route(
        "/twirp/livekit.RoomService/UpdateParticipant",
        axum::routing::post(move |axum::Json(body): axum::Json<serde_json::Value>| {
            let captured_updates = captured_updates.clone();
            async move {
                captured_updates.lock().await.push(body.clone());
                axum::Json(json!({ "sid": "PA_moderated", "identity": body["identity"] }))
            }
        }),
    );
    let livekit_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let livekit_addr = livekit_listener.local_addr().unwrap();
    let livekit_handle = tokio::spawn(async move {
        let _ = axum::serve(livekit_listener, livekit_app).await;
    });
    let (mut app, state) = setup_app_with_features_and_livekit(
        false,
        false,
        false,
        false,
        "wss://livekit.test.local".to_string(),
        Some(format!("http://{livekit_addr}")),
    )
    .await;

    let owner_suffix = Uuid::new_v4();
    let (owner_token, _) = register_user(
        &mut app,
        &format!("voice-audit-owner-{owner_suffix}@example.com"),
        &format!("voice_audit_owner_{}", owner_suffix.as_u128() % 1_000_000),
        test_credential("owner"),
    )
    .await;
    let owner_auth = format!("Bearer {owner_token}");
    let (server_id, _, invite_code) = create_server_with_default_text_channel(
        &mut app,
        &state,
        &owner_auth,
        "Voice Audit Server",
    )
    .await;

    let target_suffix = Uuid::new_v4();
    let (target_token, target_user_id) = register_user(
        &mut app,
        &format!("voice-audit-target-{target_suffix}@example.com"),
        &format!("voice_audit_target_{}", target_suffix.as_u128() % 1_000_000),
        test_credential("target"),
    )
    .await;
    let target_auth = format!("Bearer {target_token}");
    let join_request = Request::builder()
        .method("POST")
        .uri("/api/servers/join")
        .header("Authorization", &target_auth)
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::to_vec(&json!({ "invite_code": invite_code })).unwrap(),
        ))
        .unwrap();
    let (status, body) = oneshot(&mut app, join_request).await;
    assert_eq!(
        status,
        StatusCode::OK,
        "target join failed: {}",
        String::from_utf8_lossy(&body)
    );

    let observer_suffix = Uuid::new_v4();
    let (observer_token, _) = register_user(
        &mut app,
        &format!("voice-audit-observer-{observer_suffix}@example.com"),
        &format!(
            "voice_audit_observer_{}",
            observer_suffix.as_u128() % 1_000_000
        ),
        test_credential("observer"),
    )
    .await;
    let observer_auth = format!("Bearer {observer_token}");
    let observer_join_request = Request::builder()
        .method("POST")
        .uri("/api/servers/join")
        .header("Authorization", &observer_auth)
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::to_vec(&json!({ "invite_code": invite_code })).unwrap(),
        ))
        .unwrap();
    let (status, body) = oneshot(&mut app, observer_join_request).await;
    assert_eq!(
        status,
        StatusCode::OK,
        "observer join failed: {}",
        String::from_utf8_lossy(&body)
    );

    // Voice moderation follows explicit permission bits, not target role position.
    // Give the target a higher full-admin role so this reproduces admin-to-admin actions.
    let target_admin_role_id = Uuid::new_v4();
    sqlx::query(
        r#"INSERT INTO server_roles (id, server_id, name, color, position, permissions)
           VALUES ($1, $2, 'Protected admin', '#D65F5F', 0, 16383)"#,
    )
    .bind(target_admin_role_id)
    .bind(server_id)
    .execute(&state.db)
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO server_member_roles (server_id, user_id, role_id)
           VALUES ($1, $2, $3)"#,
    )
    .bind(server_id)
    .bind(target_user_id)
    .bind(target_admin_role_id)
    .execute(&state.db)
    .await
    .unwrap();

    let voice_channel_id: Uuid = sqlx::query_scalar(
        "SELECT id FROM channels WHERE server_id = $1 AND channel_type = 'voice' LIMIT 1",
    )
    .bind(server_id)
    .fetch_one(&state.db)
    .await
    .unwrap();
    let ws_app = build_app(state.clone(), vec!["http://localhost:5173".to_string()]);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server_handle = tokio::spawn(async move {
        let _ = axum::serve(listener, ws_app).await;
    });

    let mut ws_request = format!("ws://{addr}/ws").into_client_request().unwrap();
    ws_request.headers_mut().insert(
        "Sec-WebSocket-Protocol",
        HeaderValue::from_str(&format!("voxpery.auth,{owner_token}")).unwrap(),
    );
    ws_request
        .headers_mut()
        .insert("Origin", HeaderValue::from_static("http://localhost:5173"));
    let (mut ws_stream, _) = connect_async(ws_request)
        .await
        .expect("owner websocket must connect");
    let mut target_request = format!("ws://{addr}/ws").into_client_request().unwrap();
    target_request.headers_mut().insert(
        "Sec-WebSocket-Protocol",
        HeaderValue::from_str(&format!("voxpery.auth,{target_token}")).unwrap(),
    );
    target_request
        .headers_mut()
        .insert("Origin", HeaderValue::from_static("http://localhost:5173"));
    let (mut target_ws, _) = connect_async(target_request)
        .await
        .expect("target websocket must connect");
    target_ws
        .send(WsMessage::Text(
            json!({ "type": "JoinVoice", "data": { "channel_id": voice_channel_id } })
                .to_string()
                .into(),
        ))
        .await
        .unwrap();
    let initial_control = receive_ws_event(&mut target_ws, "VoiceControlUpdate").await;
    assert_eq!(initial_control["data"]["server_muted"], false);
    ws_stream
        .send(WsMessage::Text(
            json!({
                "type": "SetVoiceControl",
                "data": {
                    "target_user_id": target_user_id,
                    "muted": true,
                    "deafened": true,
                    "screen_sharing": false,
                    "camera_on": false,
                    "reason": "Repeated voice disruption"
                }
            })
            .to_string()
            .into(),
        ))
        .await
        .unwrap();

    let mut audit_count = 0_i64;
    for _ in 0..40 {
        audit_count = sqlx::query_scalar(
            "SELECT COUNT(*) FROM audit_log WHERE server_id = $1 AND resource_id = $2 AND action LIKE 'voice_member_%'",
        )
        .bind(server_id)
        .bind(target_user_id)
        .fetch_one(&state.db)
        .await
        .unwrap();
        if audit_count == 2 {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    assert_eq!(audit_count, 2, "mute and deafen must both be audited");

    let unauthorized_request = Request::builder()
        .uri(format!("/api/servers/{server_id}/audit-log"))
        .header("Authorization", &observer_auth)
        .body(Body::empty())
        .unwrap();
    let (status, _) = oneshot(&mut app, unauthorized_request).await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let filtered_request = Request::builder()
        .uri(format!(
            "/api/servers/{server_id}/audit-log?action=voice_member_mute&target_id={target_user_id}&channel_id={voice_channel_id}&limit=1"
        ))
        .header("Authorization", &owner_auth)
        .body(Body::empty())
        .unwrap();
    let (status, body) = oneshot(&mut app, filtered_request).await;
    assert_eq!(status, StatusCode::OK);
    let page: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(page["entries"].as_array().unwrap().len(), 1);
    assert_eq!(page["entries"][0]["action"], "voice_member_mute");
    assert_eq!(
        page["entries"][0]["resource_id"],
        target_user_id.to_string()
    );
    assert_eq!(
        page["entries"][0]["channel_id"],
        voice_channel_id.to_string()
    );
    assert_eq!(page["entries"][0]["reason"], "Repeated voice disruption");

    let paged_request = Request::builder()
        .uri(format!(
            "/api/servers/{server_id}/audit-log?target_id={target_user_id}&limit=1"
        ))
        .header("Authorization", &owner_auth)
        .body(Body::empty())
        .unwrap();
    let (status, body) = oneshot(&mut app, paged_request).await;
    assert_eq!(status, StatusCode::OK);
    let page: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(page["entries"].as_array().unwrap().len(), 1);
    assert!(page["next_before"].as_str().is_some());

    let enforced = receive_ws_event(&mut target_ws, "VoiceControlUpdate").await;
    assert_eq!(enforced["data"]["server_muted"], true);
    assert_eq!(enforced["data"]["server_deafened"], true);
    let flags: (bool, bool) = sqlx::query_as(
        "SELECT voice_server_muted, voice_server_deafened FROM server_members WHERE server_id = $1 AND user_id = $2",
    )
    .bind(server_id)
    .bind(target_user_id)
    .fetch_one(&state.db)
    .await
    .unwrap();
    assert_eq!(flags, (true, true));
    for _ in 0..40 {
        if !permission_updates.lock().await.is_empty() {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(25)).await;
    }
    let updates = permission_updates.lock().await;
    assert_eq!(updates.len(), 1);
    assert_eq!(updates[0]["permission"]["canPublish"], false);
    assert_eq!(updates[0]["permission"]["canSubscribe"], false);
    assert_eq!(updates[0]["permission"]["canPublishData"], false);
    drop(updates);

    let joined_webhook = json!({
        "event": "participant_joined",
        "room": { "name": voice_channel_id.to_string() },
        "participant": { "identity": target_user_id.to_string(), "sid": "PA_rejoined" },
    })
    .to_string();
    let webhook_token = signed_livekit_webhook(&state, joined_webhook.as_bytes());
    let webhook_request = Request::builder()
        .method("POST")
        .uri("/api/webrtc/livekit-webhook")
        .header("Authorization", format!("Bearer {webhook_token}"))
        .header("content-type", "application/json")
        .body(Body::from(joined_webhook))
        .unwrap();
    let (status, _) = oneshot(&mut app, webhook_request).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let updates = permission_updates.lock().await;
    assert_eq!(updates.len(), 2);
    assert_eq!(updates[1]["permission"]["canPublish"], false);
    drop(updates);

    target_ws
        .send(WsMessage::Text(
            json!({ "type": "LeaveVoice", "data": null })
                .to_string()
                .into(),
        ))
        .await
        .unwrap();
    let left_state = receive_ws_event(&mut target_ws, "VoiceStateUpdate").await;
    assert!(left_state["data"]["channel_id"].is_null());
    let left = receive_ws_event(&mut target_ws, "VoiceControlUpdate").await;
    assert_eq!(left["data"]["server_muted"], false);
    let (response, grant) = voice_token_grant(&mut app, &target_auth, voice_channel_id).await;
    assert_eq!(response["server_muted"], true);
    assert_eq!(response["server_deafened"], true);
    assert_eq!(grant["video"]["canPublish"], false);
    assert_eq!(grant["video"]["canSubscribe"], false);
    assert_eq!(grant["video"]["canPublishData"], false);

    target_ws
        .send(WsMessage::Text(
            json!({ "type": "JoinVoice", "data": { "channel_id": voice_channel_id } })
                .to_string()
                .into(),
        ))
        .await
        .unwrap();
    let rejoined = receive_ws_event(&mut target_ws, "VoiceControlUpdate").await;
    assert_eq!(rejoined["data"]["server_muted"], true);
    assert_eq!(rejoined["data"]["server_deafened"], true);
    target_ws
        .send(WsMessage::Text(
            json!({ "type": "SetVoiceControl", "data": {
                "muted": false, "deafened": false, "screen_sharing": false, "camera_on": false
            }})
            .to_string()
            .into(),
        ))
        .await
        .unwrap();
    let self_updated = receive_ws_event(&mut target_ws, "VoiceControlUpdate").await;
    assert_eq!(self_updated["data"]["server_muted"], true);
    assert_eq!(self_updated["data"]["server_deafened"], true);

    let next_channel_id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO channels (id, server_id, name, channel_type, category, position, created_at)
         VALUES ($1, $2, 'Second Voice', 'voice', 'General', 2, NOW())",
    )
    .bind(next_channel_id)
    .bind(server_id)
    .execute(&state.db)
    .await
    .unwrap();
    target_ws
        .send(WsMessage::Text(
            json!({ "type": "JoinVoice", "data": { "channel_id": next_channel_id } })
                .to_string()
                .into(),
        ))
        .await
        .unwrap();
    let moved = receive_ws_event(&mut target_ws, "VoiceControlUpdate").await;
    assert_eq!(moved["data"]["server_muted"], true);
    assert_eq!(moved["data"]["server_deafened"], true);

    // A closed socket keeps voice for the reconnect grace; the rejoin below still gets the
    // server mute and deafen back from the stored moderation.
    target_ws.close(None).await.unwrap();
    let mut reconnect_request = format!("ws://{addr}/ws").into_client_request().unwrap();
    reconnect_request.headers_mut().insert(
        "Sec-WebSocket-Protocol",
        HeaderValue::from_str(&format!("voxpery.auth,{target_token}")).unwrap(),
    );
    reconnect_request
        .headers_mut()
        .insert("Origin", HeaderValue::from_static("http://localhost:5173"));
    let (mut target_ws, _) = connect_async(reconnect_request).await.unwrap();
    target_ws
        .send(WsMessage::Text(
            json!({ "type": "JoinVoice", "data": { "channel_id": next_channel_id } })
                .to_string()
                .into(),
        ))
        .await
        .unwrap();
    let reconnected = receive_ws_event(&mut target_ws, "VoiceControlUpdate").await;
    assert_eq!(reconnected["data"]["server_muted"], true);
    assert_eq!(reconnected["data"]["server_deafened"], true);

    target_ws
        .send(WsMessage::Text(
            json!({ "type": "SetVoiceControl", "data": {
                "target_user_id": target_user_id, "muted": false, "deafened": true,
                "screen_sharing": false, "camera_on": false
            }})
            .to_string()
            .into(),
        ))
        .await
        .unwrap();
    let self_unmuted = receive_ws_event(&mut target_ws, "VoiceControlUpdate").await;
    assert_eq!(self_unmuted["data"]["server_muted"], false);
    assert_eq!(self_unmuted["data"]["server_deafened"], true);

    target_ws
        .send(WsMessage::Text(
            json!({ "type": "SetVoiceControl", "data": {
                "target_user_id": target_user_id, "muted": true, "deafened": true,
                "screen_sharing": false, "camera_on": false
            }})
            .to_string()
            .into(),
        ))
        .await
        .unwrap();
    sqlx::query(
        "DELETE FROM server_member_roles WHERE server_id = $1 AND user_id = $2 AND role_id = $3",
    )
    .bind(server_id)
    .bind(target_user_id)
    .bind(target_admin_role_id)
    .execute(&state.db)
    .await
    .unwrap();
    target_ws
        .send(WsMessage::Text(
            json!({ "type": "SetVoiceControl", "data": {
                "target_user_id": target_user_id, "muted": false, "deafened": false,
                "screen_sharing": false, "camera_on": false
            }})
            .to_string()
            .into(),
        ))
        .await
        .unwrap();
    tokio::time::sleep(std::time::Duration::from_millis(75)).await;
    let self_denied_flags: (bool, bool) = sqlx::query_as(
        "SELECT voice_server_muted, voice_server_deafened FROM server_members WHERE server_id = $1 AND user_id = $2",
    )
    .bind(server_id)
    .bind(target_user_id)
    .fetch_one(&state.db)
    .await
    .unwrap();
    assert_eq!(self_denied_flags, (false, true));

    let mut observer_request = format!("ws://{addr}/ws").into_client_request().unwrap();
    observer_request.headers_mut().insert(
        "Sec-WebSocket-Protocol",
        HeaderValue::from_str(&format!("voxpery.auth,{observer_token}")).unwrap(),
    );
    observer_request
        .headers_mut()
        .insert("Origin", HeaderValue::from_static("http://localhost:5173"));
    let (mut observer_ws, _) = connect_async(observer_request).await.unwrap();
    observer_ws
        .send(WsMessage::Text(
            json!({ "type": "SetVoiceControl", "data": {
                "target_user_id": target_user_id, "muted": false, "deafened": false,
                "screen_sharing": false, "camera_on": false
            }})
            .to_string()
            .into(),
        ))
        .await
        .unwrap();
    tokio::time::sleep(std::time::Duration::from_millis(75)).await;
    let unauthorized_flags: (bool, bool) = sqlx::query_as(
        "SELECT voice_server_muted, voice_server_deafened FROM server_members WHERE server_id = $1 AND user_id = $2",
    )
    .bind(server_id)
    .bind(target_user_id)
    .fetch_one(&state.db)
    .await
    .unwrap();
    assert_eq!(unauthorized_flags, (false, true));

    ws_stream
        .send(WsMessage::Text(
            json!({ "type": "SetVoiceControl", "data": {
                "target_user_id": target_user_id, "muted": false, "deafened": false,
                "screen_sharing": false, "camera_on": false
            }})
            .to_string()
            .into(),
        ))
        .await
        .unwrap();
    let released = receive_ws_event(&mut target_ws, "VoiceControlUpdate").await;
    assert_eq!(released["data"]["server_muted"], false);
    assert_eq!(released["data"]["server_deafened"], false);
    let (response, grant) = voice_token_grant(&mut app, &target_auth, next_channel_id).await;
    assert_eq!(response["server_muted"], false);
    assert_eq!(response["server_deafened"], false);
    assert_eq!(grant["video"]["canPublish"], true);
    assert_eq!(grant["video"]["canSubscribe"], true);
    assert_eq!(grant["video"]["canPublishData"], false);
    let final_audit_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM audit_log WHERE server_id = $1 AND resource_id = $2 AND action LIKE 'voice_member_%'",
    )
    .bind(server_id)
    .bind(target_user_id)
    .fetch_one(&state.db)
    .await
    .unwrap();
    assert_eq!(final_audit_count, 4);
    for _ in 0..40 {
        if permission_updates.lock().await.len() >= 4 {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(25)).await;
    }
    let updates = permission_updates.lock().await;
    assert_eq!(updates.len(), 4);
    assert_eq!(updates[3]["permission"]["canPublish"], true);
    assert_eq!(updates[3]["permission"]["canSubscribe"], true);
    assert_eq!(updates[3]["permission"]["canPublishData"], false);
    drop(updates);

    server_handle.abort();
    livekit_handle.abort();
}

#[tokio::test]
async fn voice_move_is_audited_only_after_livekit_destination_is_verified() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };

    let participant_lookup_attempts = Arc::new(AtomicUsize::new(0));
    let livekit_lookup_attempts = participant_lookup_attempts.clone();
    let livekit_app = axum::Router::new()
        .route(
            "/twirp/livekit.RoomService/GetParticipant",
            axum::routing::post(move |axum::Json(body): axum::Json<serde_json::Value>| {
                let livekit_lookup_attempts = livekit_lookup_attempts.clone();
                async move {
                    let attempt = livekit_lookup_attempts.fetch_add(1, Ordering::SeqCst);
                    let status = if attempt < 2 {
                        StatusCode::NOT_FOUND
                    } else {
                        StatusCode::OK
                    };
                    (
                        status,
                        axum::Json(json!({
                            "sid": "PA_moved",
                            "identity": body["identity"],
                        })),
                    )
                }
            }),
        )
        .route(
            "/twirp/livekit.RoomService/RemoveParticipant",
            axum::routing::post(|| async { axum::Json(json!({})) }),
        );
    let livekit_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let livekit_addr = livekit_listener.local_addr().unwrap();
    let livekit_handle = tokio::spawn(async move {
        let _ = axum::serve(livekit_listener, livekit_app).await;
    });

    let (mut app, state) = setup_app_with_features_and_livekit(
        false,
        false,
        false,
        false,
        "wss://client-livekit.example.test".to_string(),
        Some(format!("http://{livekit_addr}")),
    )
    .await;
    let owner_suffix = Uuid::new_v4();
    let (owner_token, _) = register_user(
        &mut app,
        &format!("voice-move-owner-{owner_suffix}@example.com"),
        &format!("voice_move_owner_{}", owner_suffix.as_u128() % 1_000_000),
        test_credential("owner"),
    )
    .await;
    let owner_auth = format!("Bearer {owner_token}");
    let (server_id, _, invite_code) =
        create_server_with_default_text_channel(&mut app, &state, &owner_auth, "Voice Move Server")
            .await;

    let moderator_suffix = Uuid::new_v4();
    let (moderator_token, moderator_user_id) = register_user(
        &mut app,
        &format!("voice-move-moderator-{moderator_suffix}@example.com"),
        &format!(
            "voice_move_moderator_{}",
            moderator_suffix.as_u128() % 1_000_000
        ),
        test_credential("moderator"),
    )
    .await;
    let moderator_auth = format!("Bearer {moderator_token}");
    let join_request = Request::builder()
        .method("POST")
        .uri("/api/servers/join")
        .header("Authorization", &moderator_auth)
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::to_vec(&json!({ "invite_code": invite_code })).unwrap(),
        ))
        .unwrap();
    let (status, body) = oneshot(&mut app, join_request).await;
    assert_eq!(
        status,
        StatusCode::OK,
        "moderator join failed: {}",
        String::from_utf8_lossy(&body)
    );

    // Reproduce roles created by older versions below Everyone (position 9999).
    // Everyone must not flatten a custom moderator role to the same hierarchy level
    // as an ordinary member.
    let moderator_role_id = Uuid::new_v4();
    sqlx::query(
        r#"INSERT INTO server_roles (id, server_id, name, color, position, permissions)
           VALUES ($1, $2, 'Full admin', '#5865F2', 10000, 16383)"#,
    )
    .bind(moderator_role_id)
    .bind(server_id)
    .execute(&state.db)
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO server_member_roles (server_id, user_id, role_id)
           VALUES ($1, $2, $3)"#,
    )
    .bind(server_id)
    .bind(moderator_user_id)
    .bind(moderator_role_id)
    .execute(&state.db)
    .await
    .unwrap();

    let target_suffix = Uuid::new_v4();
    let (target_token, target_user_id) = register_user(
        &mut app,
        &format!("voice-move-target-{target_suffix}@example.com"),
        &format!("voice_move_target_{}", target_suffix.as_u128() % 1_000_000),
        test_credential("target"),
    )
    .await;
    let target_auth = format!("Bearer {target_token}");
    let join_request = Request::builder()
        .method("POST")
        .uri("/api/servers/join")
        .header("Authorization", &target_auth)
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::to_vec(&json!({ "invite_code": invite_code })).unwrap(),
        ))
        .unwrap();
    let (status, body) = oneshot(&mut app, join_request).await;
    assert_eq!(
        status,
        StatusCode::OK,
        "target join failed: {}",
        String::from_utf8_lossy(&body)
    );

    let source_channel_id: Uuid = sqlx::query_scalar(
        "SELECT id FROM channels WHERE server_id = $1 AND channel_type = 'voice' LIMIT 1",
    )
    .bind(server_id)
    .fetch_one(&state.db)
    .await
    .unwrap();
    let destination_channel_id = Uuid::new_v4();
    sqlx::query(
        r#"INSERT INTO channels (id, server_id, name, channel_type, category, position, created_at)
           VALUES ($1, $2, 'Support', 'voice', 'General', 2, NOW())"#,
    )
    .bind(destination_channel_id)
    .bind(server_id)
    .execute(&state.db)
    .await
    .unwrap();

    let ws_app = build_app(state.clone(), vec!["http://localhost:5173".to_string()]);
    let ws_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let ws_addr = ws_listener.local_addr().unwrap();
    let ws_handle = tokio::spawn(async move {
        let _ = axum::serve(ws_listener, ws_app).await;
    });

    let mut moderator_request = format!("ws://{ws_addr}/ws").into_client_request().unwrap();
    moderator_request.headers_mut().insert(
        "Sec-WebSocket-Protocol",
        HeaderValue::from_str(&format!("voxpery.auth,{moderator_token}")).unwrap(),
    );
    moderator_request
        .headers_mut()
        .insert("Origin", HeaderValue::from_static("http://localhost:5173"));
    let (mut moderator_ws, _) = connect_async(moderator_request)
        .await
        .expect("moderator websocket must connect");

    let mut target_request = format!("ws://{ws_addr}/ws").into_client_request().unwrap();
    target_request.headers_mut().insert(
        "Sec-WebSocket-Protocol",
        HeaderValue::from_str(&format!("voxpery.auth,{target_token}")).unwrap(),
    );
    target_request
        .headers_mut()
        .insert("Origin", HeaderValue::from_static("http://localhost:5173"));
    let (mut target_ws, _) = connect_async(target_request)
        .await
        .expect("target websocket must connect");

    state
        .voice_sessions
        .insert(target_user_id, source_channel_id);
    state
        .voice_participant_sids
        .insert(target_user_id, "PA_source".to_string());

    moderator_ws
        .send(WsMessage::Text(
            json!({
                "type": "SetVoiceControl",
                "data": {
                    "target_user_id": target_user_id,
                    "muted": true,
                    "deafened": false,
                    "screen_sharing": false,
                    "camera_on": false
                }
            })
            .to_string()
            .into(),
        ))
        .await
        .unwrap();
    let muted_event = receive_ws_event(&mut target_ws, "VoiceControlUpdate").await;
    assert_eq!(muted_event["data"]["server_muted"], true);
    assert_eq!(
        state
            .voice_controls
            .get(&target_user_id)
            .map(|controls| controls.2),
        Some(true),
        "a full-admin custom role must be able to server-mute a higher-role admin"
    );

    let request_id = Uuid::new_v4();
    moderator_ws
        .send(WsMessage::Text(
            json!({
                "type": "MoveVoiceMember",
                "data": {
                    "request_id": request_id,
                    "target_user_id": target_user_id,
                    "channel_id": destination_channel_id,
                    "reason": "Move to support"
                }
            })
            .to_string()
            .into(),
        ))
        .await
        .unwrap();

    let requested = receive_ws_event(&mut target_ws, "VoiceMemberMoveRequested").await;
    assert_eq!(requested["data"]["request_id"], request_id.to_string());
    assert_eq!(
        requested["data"]["source_channel_id"],
        source_channel_id.to_string()
    );
    assert_eq!(
        requested["data"]["channel_id"],
        destination_channel_id.to_string()
    );
    let audit_before_ack: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM audit_log WHERE action = 'voice_member_move' AND resource_id = $1",
    )
    .bind(target_user_id)
    .fetch_one(&state.db)
    .await
    .unwrap();
    assert_eq!(audit_before_ack, 0, "pending moves must not be audited");

    target_ws
        .send(WsMessage::Text(
            json!({
                "type": "JoinVoice",
                "data": {
                    "channel_id": destination_channel_id,
                    "participant_sid": "PA_client_stale"
                }
            })
            .to_string()
            .into(),
        ))
        .await
        .unwrap();
    target_ws
        .send(WsMessage::Text(
            json!({
                "type": "AcknowledgeVoiceMemberMove",
                "data": {
                    "request_id": request_id,
                    "success": true
                }
            })
            .to_string()
            .into(),
        ))
        .await
        .unwrap();

    let result = receive_ws_event(&mut moderator_ws, "VoiceMemberMoveResult").await;
    assert_eq!(result["data"]["request_id"], request_id.to_string());
    assert_eq!(result["data"]["success"], true);
    assert!(
        participant_lookup_attempts.load(Ordering::SeqCst) >= 3,
        "voice move verification must tolerate delayed LiveKit participant visibility"
    );
    assert_eq!(
        state
            .voice_sessions
            .get(&target_user_id)
            .map(|entry| *entry),
        Some(destination_channel_id)
    );
    assert_eq!(
        state
            .voice_participant_sids
            .get(&target_user_id)
            .map(|entry| entry.clone()),
        Some("PA_moved".to_string()),
        "the authoritative LiveKit SID must replace a stale client-reported SID"
    );
    let audit: serde_json::Value = sqlx::query_scalar(
        "SELECT details FROM audit_log WHERE action = 'voice_member_move' AND resource_id = $1 ORDER BY at DESC LIMIT 1",
    )
    .bind(target_user_id)
    .fetch_one(&state.db)
    .await
    .unwrap();
    assert_eq!(audit["request_id"], request_id.to_string());
    assert_eq!(audit["participant_sid"], "PA_moved");

    let unauthorized_request_id = Uuid::new_v4();
    target_ws
        .send(WsMessage::Text(
            json!({
                "type": "MoveVoiceMember",
                "data": {
                    "request_id": unauthorized_request_id,
                    "target_user_id": target_user_id,
                    "channel_id": source_channel_id
                }
            })
            .to_string()
            .into(),
        ))
        .await
        .unwrap();
    let denied = receive_ws_event(&mut target_ws, "VoiceMemberMoveResult").await;
    assert_eq!(
        denied["data"]["request_id"],
        unauthorized_request_id.to_string()
    );
    assert_eq!(denied["data"]["success"], false);

    ws_handle.abort();
    livekit_handle.abort();
}

#[tokio::test]
async fn voice_credential_endpoints_rate_limit_token_minting() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let suffix = Uuid::new_v4();
    let (token, _) = register_user(
        &mut app,
        &format!("voice-token-limit-{suffix}@example.com"),
        &format!("voice_limit_{}", suffix.as_u128() % 1_000_000),
        test_credential("default"),
    )
    .await;
    let auth_header = format!("Bearer {token}");
    let (server_id, _, _) = create_server_with_default_text_channel(
        &mut app,
        &state,
        &auth_header,
        "Voice Token Limit Server",
    )
    .await;
    let voice_channel_id: Uuid = sqlx::query_scalar(
        "SELECT id FROM channels WHERE server_id = $1 AND channel_type = 'voice' LIMIT 1",
    )
    .bind(server_id)
    .fetch_one(&state.db)
    .await
    .unwrap();

    let turn_request = || {
        Request::builder()
            .uri("/api/webrtc/turn-credentials")
            .header("Authorization", &auth_header)
            .body(Body::empty())
            .unwrap()
    };
    for attempt in 1..=30 {
        let (status, body) = oneshot(&mut app, turn_request()).await;
        assert_eq!(
            status,
            StatusCode::OK,
            "TURN credential attempt {attempt} failed unexpectedly: {}",
            String::from_utf8_lossy(&body)
        );
    }
    let (status, body) = oneshot(&mut app, turn_request()).await;
    assert_eq!(
        status,
        StatusCode::TOO_MANY_REQUESTS,
        "the thirty-first TURN request should be rate limited: {}",
        String::from_utf8_lossy(&body)
    );

    let livekit_request = || {
        Request::builder()
            .uri(format!(
                "/api/webrtc/livekit-token?channel_id={voice_channel_id}"
            ))
            .header("Authorization", &auth_header)
            .body(Body::empty())
            .unwrap()
    };
    for attempt in 1..=20 {
        let (status, body) = oneshot(&mut app, livekit_request()).await;
        assert_eq!(
            status,
            StatusCode::OK,
            "LiveKit token attempt {attempt} failed unexpectedly: {}",
            String::from_utf8_lossy(&body)
        );
    }
    let (status, body) = oneshot(&mut app, livekit_request()).await;
    assert_eq!(
        status,
        StatusCode::TOO_MANY_REQUESTS,
        "the twenty-first LiveKit token request should be rate limited: {}",
        String::from_utf8_lossy(&body)
    );

    let second_suffix = Uuid::new_v4();
    let (second_token, _) = register_user(
        &mut app,
        &format!("voice-global-limit-{second_suffix}@example.com"),
        &format!("voice_global_{}", second_suffix.as_u128() % 1_000_000),
        test_credential("default"),
    )
    .await;
    let second_auth_header = format!("Bearer {second_token}");
    let unauthorized_livekit_request = || {
        Request::builder()
            .uri(format!(
                "/api/webrtc/livekit-token?channel_id={}",
                Uuid::new_v4()
            ))
            .header("Authorization", &second_auth_header)
            .body(Body::empty())
            .unwrap()
    };
    for attempt in 1..=30 {
        let (status, body) = oneshot(&mut app, unauthorized_livekit_request()).await;
        assert_eq!(
            status,
            StatusCode::FORBIDDEN,
            "unauthorized LiveKit attempt {attempt} should reach access validation: {}",
            String::from_utf8_lossy(&body)
        );
    }
    let (status, body) = oneshot(&mut app, unauthorized_livekit_request()).await;
    assert_eq!(
        status,
        StatusCode::TOO_MANY_REQUESTS,
        "the thirty-first cross-channel LiveKit request should hit the user-wide limit: {}",
        String::from_utf8_lossy(&body)
    );
}

#[tokio::test]
async fn removed_and_leaving_members_receive_their_own_member_left_event() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (owner_auth, _, _) = register_named_user(&mut app, "owner").await;
    let (server_id, _, invite_code) =
        create_server_with_default_text_channel(&mut app, &state, &owner_auth, "Removal Guild")
            .await;
    let (leaver_auth, leaver_id, _) = register_named_user(&mut app, "leaver").await;
    let (kicked_auth, kicked_id, _) = register_named_user(&mut app, "kicked").await;
    let (banned_auth, banned_id, _) = register_named_user(&mut app, "banned").await;
    for auth in [&leaver_auth, &kicked_auth, &banned_auth] {
        join_with_invite(&mut app, auth, &invite_code).await;
    }
    let addr = spawn_ws_app(&state).await;
    let mut leaver_ws = connect_ws(addr, &leaver_auth).await;
    let mut kicked_ws = connect_ws(addr, &kicked_auth).await;
    let mut banned_ws = connect_ws(addr, &banned_auth).await;

    let (status, body) = api_json(
        &mut app,
        "POST",
        &format!("/api/servers/{server_id}/leave"),
        &leaver_auth,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "leave failed: {body}");
    let (status, body) = api_json(
        &mut app,
        "DELETE",
        &format!("/api/servers/{server_id}/members/{kicked_id}"),
        &owner_auth,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "kick failed: {body}");
    let (status, body) = api_json(
        &mut app,
        "POST",
        &format!("/api/servers/{server_id}/members/{banned_id}/ban"),
        &owner_auth,
        Some(json!({ "reason": null })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "ban failed: {body}");

    // Removed accounts no longer pass the member check for broadcasts, so each one must be
    // told directly that it left the server (other members' MemberLeft events may come first).
    for (label, user_id, ws) in [
        ("left", leaver_id, &mut leaver_ws),
        ("kicked", kicked_id, &mut kicked_ws),
        ("banned", banned_id, &mut banned_ws),
    ] {
        loop {
            let event = receive_ws_event(ws, "MemberLeft").await;
            if event["data"]["user_id"] == json!(user_id) {
                assert_eq!(event["data"]["server_id"], json!(server_id), "{label}");
                assert_eq!(event["data"]["reason"], json!(label), "{label}");
                break;
            }
        }
    }
}

#[tokio::test]
async fn timeouts_reach_members_and_show_in_the_member_list() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (owner_auth, _, _) = register_named_user(&mut app, "owner").await;
    let (server_id, _, invite_code) =
        create_server_with_default_text_channel(&mut app, &state, &owner_auth, "Timeout Guild")
            .await;
    let (member_auth, member_id, _) = register_named_user(&mut app, "quiet").await;
    join_with_invite(&mut app, &member_auth, &invite_code).await;
    let addr = spawn_ws_app(&state).await;
    let mut member_ws = connect_ws(addr, &member_auth).await;

    let (status, body) = api_json(
        &mut app,
        "POST",
        &format!("/api/servers/{server_id}/members/{member_id}/timeout"),
        &owner_auth,
        Some(json!({ "duration_minutes": 5, "reason": "private note" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "timeout failed: {body}");
    let event = receive_ws_event(&mut member_ws, "MemberTimeoutUpdated").await;
    assert_eq!(event["data"]["user_id"], json!(member_id));
    assert!(event["data"]["timed_out_until"].is_string());
    assert!(
        event["data"].get("reason").is_none(),
        "timeout reasons stay private"
    );

    let (status, body) = api_json(
        &mut app,
        "GET",
        &format!("/api/servers/{server_id}"),
        &member_auth,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "server detail failed: {body}");
    let member = body["members"]
        .as_array()
        .unwrap()
        .iter()
        .find(|member| member["user_id"] == json!(member_id))
        .unwrap();
    assert!(member["timed_out_until"].is_string());

    let (status, body) = api_json(
        &mut app,
        "DELETE",
        &format!("/api/servers/{server_id}/members/{member_id}/timeout"),
        &owner_auth,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "clear timeout failed: {body}");
    let event = receive_ws_event(&mut member_ws, "MemberTimeoutUpdated").await;
    assert!(event["data"]["timed_out_until"].is_null());
}

#[tokio::test]
async fn leaving_deleting_and_failed_livekit_calls_still_end_voice() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    // LiveKit stand-in: records removals and closed rooms; the first removal fails once.
    let removed = Arc::new(tokio::sync::Mutex::new(Vec::<String>::new()));
    let deleted_rooms = Arc::new(tokio::sync::Mutex::new(Vec::<String>::new()));
    let fail_next_removal = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let record_removed = removed.clone();
    let record_deleted = deleted_rooms.clone();
    let fail_removal = fail_next_removal.clone();
    let livekit_app = axum::Router::new()
        .route(
            "/twirp/livekit.RoomService/RemoveParticipant",
            axum::routing::post(move |axum::Json(body): axum::Json<serde_json::Value>| {
                let record_removed = record_removed.clone();
                let fail_removal = fail_removal.clone();
                async move {
                    if fail_removal.swap(false, std::sync::atomic::Ordering::SeqCst) {
                        return (StatusCode::SERVICE_UNAVAILABLE, axum::Json(json!({})));
                    }
                    record_removed
                        .lock()
                        .await
                        .push(body["identity"].as_str().unwrap_or_default().to_string());
                    (StatusCode::OK, axum::Json(json!({})))
                }
            }),
        )
        .route(
            "/twirp/livekit.RoomService/DeleteRoom",
            axum::routing::post(move |axum::Json(body): axum::Json<serde_json::Value>| {
                let record_deleted = record_deleted.clone();
                async move {
                    record_deleted
                        .lock()
                        .await
                        .push(body["room"].as_str().unwrap_or_default().to_string());
                    axum::Json(json!({}))
                }
            }),
        )
        .route(
            "/twirp/livekit.RoomService/ListParticipants",
            axum::routing::post(|| async { axum::Json(json!({ "participants": [] })) }),
        );
    let livekit_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let livekit_addr = livekit_listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(livekit_listener, livekit_app).await;
    });
    let (mut app, state) = setup_app_with_features_and_livekit(
        false,
        false,
        false,
        false,
        "wss://livekit.test.local".to_string(),
        Some(format!("http://{livekit_addr}")),
    )
    .await;
    let (owner_auth, _, _) = register_named_user(&mut app, "owner").await;
    let (server_id, _, invite_code) =
        create_server_with_default_text_channel(&mut app, &state, &owner_auth, "Voice End Guild")
            .await;
    let voice_channel_id = voice_channel_of(&state, server_id).await;
    let removed_identity = |user_id: Uuid| {
        let removed = removed.clone();
        async move {
            for _ in 0..40 {
                if removed.lock().await.contains(&user_id.to_string()) {
                    return true;
                }
                tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            }
            false
        }
    };

    // Leaving the server cuts the LiveKit connection, even when the first attempt fails.
    let (leaver_auth, leaver_id, _) = register_named_user(&mut app, "leaver").await;
    join_with_invite(&mut app, &leaver_auth, &invite_code).await;
    state.voice_sessions.insert(leaver_id, voice_channel_id);
    fail_next_removal.store(true, std::sync::atomic::Ordering::SeqCst);
    let (status, body) = api_json(
        &mut app,
        "POST",
        &format!("/api/servers/{server_id}/leave"),
        &leaver_auth,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "leave failed: {body}");
    assert!(state.voice_sessions.get(&leaver_id).is_none());
    assert!(
        removed_identity(leaver_id).await,
        "leave did not remove the LiveKit participant"
    );

    // Deleting the account cuts it too.
    let (deleted_auth, deleted_id, deleted_password) =
        register_named_user(&mut app, "deleted").await;
    join_with_invite(&mut app, &deleted_auth, &invite_code).await;
    state.voice_sessions.insert(deleted_id, voice_channel_id);
    let (status, body) = api_json(
        &mut app,
        "DELETE",
        "/api/auth/account",
        &deleted_auth,
        Some(json!({ "confirm": "DELETE", "password": deleted_password })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "account deletion failed: {body}");
    assert!(state.voice_sessions.get(&deleted_id).is_none());
    assert!(
        removed_identity(deleted_id).await,
        "account deletion did not remove the LiveKit participant"
    );

    // Deleting the server closes its voice rooms.
    let (member_auth, member_id, _) = register_named_user(&mut app, "member").await;
    join_with_invite(&mut app, &member_auth, &invite_code).await;
    state.voice_sessions.insert(member_id, voice_channel_id);
    let (status, body) = api_json(
        &mut app,
        "DELETE",
        &format!("/api/servers/{server_id}"),
        &owner_auth,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "server deletion failed: {body}");
    assert!(state.voice_sessions.get(&member_id).is_none());
    assert!(deleted_rooms
        .lock()
        .await
        .contains(&voice_channel_id.to_string()));
}

#[tokio::test]
async fn websocket_subscribe_and_connections_are_bounded_per_user() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (owner_auth, owner_id, _) = register_named_user(&mut app, "owner").await;
    let (server_id, text_channel_id, _) =
        create_server_with_default_text_channel(&mut app, &state, &owner_auth, "Bounded Guild")
            .await;
    let _ = server_id;
    let addr = spawn_ws_app(&state).await;
    let mut redis = redis_client().connection().await.unwrap();
    let connect_limit_key = format!("rate:ws:{owner_id}");

    // Thousands of unknown ids next to a real channel: the real one is still subscribed.
    let mut owner_ws = connect_ws(addr, &owner_auth).await;
    let mut channel_ids: Vec<Uuid> = (0..5_000).map(|_| Uuid::new_v4()).collect();
    channel_ids.insert(0, text_channel_id);
    let started = std::time::Instant::now();
    ws_subscribe(&mut owner_ws, &channel_ids).await;
    assert!(
        started.elapsed() < std::time::Duration::from_secs(5),
        "Subscribe with unknown ids took {:?}",
        started.elapsed()
    );
    let marker = format!("bounded subscribe {}", Uuid::new_v4());
    let (status, body) = api_json(
        &mut app,
        "POST",
        &format!("/api/messages/{text_channel_id}"),
        &owner_auth,
        Some(json!({ "content": marker })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "message failed: {body}");
    let delivered = receive_ws_event(&mut owner_ws, "NewMessage").await;
    assert!(delivered.to_string().contains(&marker));

    // At most 10 open connections per account.
    let mut open = vec![owner_ws];
    while open.len() < 10 {
        let _: () = redis::cmd("DEL")
            .arg(&connect_limit_key)
            .query_async(&mut redis)
            .await
            .unwrap();
        let mut ws = connect_ws(addr, &owner_auth).await;
        ws_barrier(&mut ws).await;
        open.push(ws);
    }
    let _: () = redis::cmd("DEL")
        .arg(&connect_limit_key)
        .query_async(&mut redis)
        .await
        .unwrap();
    let token = owner_auth.trim_start_matches("Bearer ");
    let mut request = format!("ws://{addr}/ws").into_client_request().unwrap();
    request.headers_mut().insert(
        "Sec-WebSocket-Protocol",
        HeaderValue::from_str(&format!("voxpery.auth,{token}")).unwrap(),
    );
    request
        .headers_mut()
        .insert("Origin", HeaderValue::from_static("http://localhost:5173"));
    match connect_async(request).await {
        Err(tokio_tungstenite::tungstenite::Error::Http(response)) => {
            assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);
        }
        other => panic!(
            "11th connection must be refused, got {:?}",
            other.map(|_| ())
        ),
    }
}

#[tokio::test]
async fn voice_session_belongs_to_the_connection_that_joined() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    // The closed connection's call is gone from LiveKit too, so voice ends after the grace.
    let (mut app, state) = setup_app_with_features_and_livekit(
        false,
        false,
        false,
        false,
        "wss://livekit.test.local".to_string(),
        Some(spawn_livekit_without_participants().await),
    )
    .await;
    let addr = spawn_ws_app(&state).await;
    let (auth, user_id, _) = register_named_user(&mut app, "twodevices").await;
    let (server_id, _, _) =
        create_server_with_default_text_channel(&mut app, &state, &auth, "Two Device Guild").await;
    let voice_channel_id = voice_channel_of(&state, server_id).await;
    let join = json!({ "type": "JoinVoice", "data": { "channel_id": voice_channel_id } });
    let mut first = connect_ws(addr, &auth).await;
    let mut second = connect_ws(addr, &auth).await;

    ws_send(&mut first, join.clone()).await;
    ws_barrier(&mut first).await;
    assert_eq!(
        state.voice_sessions.get(&user_id).map(|entry| *entry),
        Some(voice_channel_id)
    );

    // Joining from the second device tells only the first one that its session moved.
    ws_send(&mut second, join).await;
    ws_barrier(&mut second).await;
    let moved = receive_ws_event(&mut first, "VoiceSessionMoved").await;
    assert_eq!(moved["data"]["channel_id"], voice_channel_id.to_string());
    assert_no_ws_event_mentioning(
        &mut second,
        "VoiceSessionMoved",
        &voice_channel_id.to_string(),
        std::time::Duration::from_millis(300),
    )
    .await;

    // The first device can no longer end the session the second one holds.
    ws_send(&mut first, json!({ "type": "LeaveVoice", "data": null })).await;
    ws_barrier(&mut first).await;
    assert_eq!(
        state.voice_sessions.get(&user_id).map(|entry| *entry),
        Some(voice_channel_id),
        "a leave from a connection that no longer holds voice ended the session"
    );

    // Closing the connection that holds voice ends it after the reconnect grace, although
    // another tab stays open.
    second.close(None).await.unwrap();
    drop(second);
    tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
    assert_eq!(
        state.voice_sessions.get(&user_id).map(|entry| *entry),
        Some(voice_channel_id),
        "voice ended before the reconnect grace was over"
    );
    let mut ended = false;
    for _ in 0..150 {
        if !state.voice_sessions.contains_key(&user_id) {
            ended = true;
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
    assert!(ended, "voice stayed after the connection holding it closed");
    // Earlier join updates may still be queued; the departure is the one without a channel.
    let mut saw_departure = false;
    for _ in 0..5 {
        let update = receive_ws_event(&mut first, "VoiceStateUpdate").await;
        if update["data"]["channel_id"].is_null() {
            saw_departure = true;
            break;
        }
    }
    assert!(saw_departure, "the other tab was not told that voice ended");
    assert!(
        state.sessions.contains_key(&user_id),
        "the other tab must stay connected"
    );
}

#[tokio::test]
async fn departed_voice_users_are_removed_from_livekit_without_touching_new_sessions() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    // LiveKit stand-in: GetParticipant answers from `participants` (identity -> SID);
    // RemoveParticipant records the identity and drops it from the room.
    let participants = Arc::new(tokio::sync::Mutex::new(std::collections::HashMap::<
        String,
        String,
    >::new()));
    let removed = Arc::new(tokio::sync::Mutex::new(Vec::<String>::new()));
    let (lookup, remove_from) = (participants.clone(), participants.clone());
    let record_removed = removed.clone();
    let livekit_app = axum::Router::new()
        .route(
            "/twirp/livekit.RoomService/GetParticipant",
            axum::routing::post(move |axum::Json(body): axum::Json<serde_json::Value>| {
                let lookup = lookup.clone();
                async move {
                    let identity = body["identity"].as_str().unwrap_or_default().to_string();
                    match lookup.lock().await.get(&identity) {
                        Some(sid) => (
                            StatusCode::OK,
                            axum::Json(json!({ "identity": identity, "sid": sid })),
                        ),
                        None => (StatusCode::NOT_FOUND, axum::Json(json!({}))),
                    }
                }
            }),
        )
        .route(
            "/twirp/livekit.RoomService/RemoveParticipant",
            axum::routing::post(move |axum::Json(body): axum::Json<serde_json::Value>| {
                let record_removed = record_removed.clone();
                let remove_from = remove_from.clone();
                async move {
                    let identity = body["identity"].as_str().unwrap_or_default().to_string();
                    remove_from.lock().await.remove(&identity);
                    record_removed.lock().await.push(identity);
                    axum::Json(json!({}))
                }
            }),
        );
    let livekit_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let livekit_addr = livekit_listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(livekit_listener, livekit_app).await;
    });
    let (mut app, state) = setup_app_with_features_and_livekit(
        false,
        false,
        false,
        false,
        "wss://livekit.test.local".to_string(),
        Some(format!("http://{livekit_addr}")),
    )
    .await;
    let addr = spawn_ws_app(&state).await;
    let (owner_auth, _, _) = register_named_user(&mut app, "owner").await;
    let (server_id, _, invite_code) =
        create_server_with_default_text_channel(&mut app, &state, &owner_auth, "Departure Guild")
            .await;
    let voice_channel_id = voice_channel_of(&state, server_id).await;
    let was_removed = |user_id: Uuid, within_ms: u64| {
        let removed = removed.clone();
        async move {
            for _ in 0..(within_ms / 100) {
                if removed.lock().await.contains(&user_id.to_string()) {
                    return true;
                }
                tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            }
            false
        }
    };
    let in_voice = |user_id: Uuid, sid: &str| {
        state.voice_sessions.insert(user_id, voice_channel_id);
        state
            .voice_participant_sids
            .insert(user_id, sid.to_string());
    };

    // An explicit leave removes the departed LiveKit participant shortly afterwards.
    let (leaver_auth, leaver_id, _) = register_named_user(&mut app, "leaver").await;
    join_with_invite(&mut app, &leaver_auth, &invite_code).await;
    let mut leaver_ws = connect_ws(addr, &leaver_auth).await;
    in_voice(leaver_id, "PA_leaver");
    participants
        .lock()
        .await
        .insert(leaver_id.to_string(), "PA_leaver".to_string());
    ws_send(
        &mut leaver_ws,
        json!({ "type": "LeaveVoice", "data": null }),
    )
    .await;
    ws_barrier(&mut leaver_ws).await;
    assert!(
        was_removed(leaver_id, 4_000).await,
        "an explicit leave did not remove the LiveKit participant"
    );

    // A newer LiveKit connection for the same user (another SID) is never removed.
    let (rejoiner_auth, rejoiner_id, _) = register_named_user(&mut app, "rejoiner").await;
    join_with_invite(&mut app, &rejoiner_auth, &invite_code).await;
    let mut rejoiner_ws = connect_ws(addr, &rejoiner_auth).await;
    in_voice(rejoiner_id, "PA_old");
    participants
        .lock()
        .await
        .insert(rejoiner_id.to_string(), "PA_new".to_string());
    ws_send(
        &mut rejoiner_ws,
        json!({ "type": "LeaveVoice", "data": null }),
    )
    .await;
    ws_barrier(&mut rejoiner_ws).await;
    assert!(
        !was_removed(rejoiner_id, 3_000).await,
        "a newer LiveKit session was removed"
    );

    // Without a reported SID the server cannot tell the departed participant from a quick
    // rejoin, so the participant it finds gets the claim window instead of an immediate removal.
    let (unknown_auth, unknown_id, _) = register_named_user(&mut app, "unknownsid").await;
    join_with_invite(&mut app, &unknown_auth, &invite_code).await;
    let mut unknown_ws = connect_ws(addr, &unknown_auth).await;
    state.voice_sessions.insert(unknown_id, voice_channel_id);
    state.voice_participant_sids.remove(&unknown_id);
    participants
        .lock()
        .await
        .insert(unknown_id.to_string(), "PA_rejoined".to_string());
    ws_send(
        &mut unknown_ws,
        json!({ "type": "LeaveVoice", "data": null }),
    )
    .await;
    ws_barrier(&mut unknown_ws).await;
    assert!(
        !was_removed(unknown_id, 3_000).await,
        "a participant was removed although its departed SID was unknown"
    );

    // Losing the last WebSocket keeps the call while LiveKit has the participant, but a session
    // that ended meanwhile (here the account was disabled) removes it after the reconnect window.
    let (dropper_auth, dropper_id, _) = register_named_user(&mut app, "dropper").await;
    join_with_invite(&mut app, &dropper_auth, &invite_code).await;
    let dropper_ws = connect_ws(addr, &dropper_auth).await;
    let mut dropper_ws = dropper_ws;
    ws_barrier(&mut dropper_ws).await;
    in_voice(dropper_id, "PA_dropper");
    participants
        .lock()
        .await
        .insert(dropper_id.to_string(), "PA_dropper".to_string());
    drop(dropper_ws);
    sqlx::query("UPDATE users SET disabled_at = NOW() WHERE id = $1")
        .bind(dropper_id)
        .execute(&state.db)
        .await
        .unwrap();
    assert!(
        !was_removed(dropper_id, 8_000).await,
        "a dropped WebSocket must get the reconnect grace"
    );
    assert!(
        was_removed(dropper_id, 8_000).await,
        "a dropped WebSocket of a disabled account did not remove the LiveKit participant"
    );
    assert!(
        !state.voice_sessions.contains_key(&dropper_id),
        "a disabled account kept its voice session"
    );
}

#[tokio::test]
async fn a_dropped_connection_keeps_voice_while_livekit_has_the_participant() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    // LiveKit stand-in: GetParticipant answers from `participants` (identity -> SID);
    // RemoveParticipant records the identity.
    let participants = Arc::new(tokio::sync::Mutex::new(std::collections::HashMap::<
        String,
        String,
    >::new()));
    let removed = Arc::new(tokio::sync::Mutex::new(Vec::<String>::new()));
    let lookup = participants.clone();
    let record_removed = removed.clone();
    let livekit_app = axum::Router::new()
        .route(
            "/twirp/livekit.RoomService/GetParticipant",
            axum::routing::post(move |axum::Json(body): axum::Json<serde_json::Value>| {
                let lookup = lookup.clone();
                async move {
                    let identity = body["identity"].as_str().unwrap_or_default().to_string();
                    match lookup.lock().await.get(&identity) {
                        Some(sid) => (
                            StatusCode::OK,
                            axum::Json(json!({ "identity": identity, "sid": sid })),
                        ),
                        None => (StatusCode::NOT_FOUND, axum::Json(json!({}))),
                    }
                }
            }),
        )
        .route(
            "/twirp/livekit.RoomService/RemoveParticipant",
            axum::routing::post(move |axum::Json(body): axum::Json<serde_json::Value>| {
                let record_removed = record_removed.clone();
                async move {
                    let identity = body["identity"].as_str().unwrap_or_default().to_string();
                    record_removed.lock().await.push(identity);
                    axum::Json(json!({}))
                }
            }),
        );
    let livekit_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let livekit_addr = livekit_listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(livekit_listener, livekit_app).await;
    });
    let (mut app, state) = setup_app_with_features_and_livekit(
        false,
        false,
        false,
        false,
        "wss://livekit.test.local".to_string(),
        Some(format!("http://{livekit_addr}")),
    )
    .await;
    let addr = spawn_ws_app(&state).await;
    let (owner_auth, _, _) = register_named_user(&mut app, "phoneowner").await;
    let (server_id, _, invite_code) =
        create_server_with_default_text_channel(&mut app, &state, &owner_auth, "Phone Guild").await;
    let voice_channel_id = voice_channel_of(&state, server_id).await;
    let (phone_auth, phone_id, _) = register_named_user(&mut app, "phoneuser").await;
    join_with_invite(&mut app, &phone_auth, &invite_code).await;
    let mut observer = connect_ws(addr, &owner_auth).await;
    ws_subscribe(&mut observer, &[voice_channel_id]).await;
    let join = json!({
        "type": "JoinVoice",
        "data": { "channel_id": voice_channel_id, "participant_sid": "PA_phone" },
    });

    let mut first = connect_ws(addr, &phone_auth).await;
    ws_send(&mut first, join.clone()).await;
    ws_barrier(&mut first).await;
    let joined = receive_ws_event(&mut observer, "VoiceStateUpdate").await;
    assert_eq!(joined["data"]["channel_id"], voice_channel_id.to_string());
    participants
        .lock()
        .await
        .insert(phone_id.to_string(), "PA_phone".to_string());

    // The phone goes to the background: its WebSocket drops, the LiveKit call goes on. Past
    // the reconnect grace the others still see it in the channel.
    drop(first);
    assert_no_ws_event_mentioning(
        &mut observer,
        "VoiceStateUpdate",
        "\"channel_id\":null",
        std::time::Duration::from_secs(13),
    )
    .await;
    assert_eq!(
        state.voice_sessions.get(&phone_id).map(|entry| *entry),
        Some(voice_channel_id),
        "a dropped connection ended voice although LiveKit still had the participant"
    );
    assert!(
        removed.lock().await.is_empty(),
        "a participant that LiveKit still had was removed"
    );

    // Back in the foreground the client rejoins the same channel and the call simply goes on.
    let mut second = connect_ws(addr, &phone_auth).await;
    ws_send(&mut second, join).await;
    ws_barrier(&mut second).await;
    assert_eq!(
        state.voice_sessions.get(&phone_id).map(|entry| *entry),
        Some(voice_channel_id),
        "the rejoin after a long background lost the voice session"
    );

    // When the call itself drops, LiveKit's participant_left ends the session at once.
    drop(second);
    let left_webhook = json!({
        "event": "participant_left",
        "room": { "name": voice_channel_id.to_string() },
        "participant": { "identity": phone_id.to_string(), "sid": "PA_phone" },
    })
    .to_string();
    let webhook_token = signed_livekit_webhook(&state, left_webhook.as_bytes());
    let webhook_request = Request::builder()
        .method("POST")
        .uri("/api/webrtc/livekit-webhook")
        .header("Authorization", format!("Bearer {webhook_token}"))
        .header("content-type", "application/json")
        .body(Body::from(left_webhook))
        .unwrap();
    let (status, _) = oneshot(&mut app, webhook_request).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert!(
        !state.voice_sessions.contains_key(&phone_id),
        "LiveKit's participant_left did not end the detached voice session"
    );
    let mut saw_departure = false;
    for _ in 0..5 {
        let update = receive_ws_event(&mut observer, "VoiceStateUpdate").await;
        if update["data"]["channel_id"].is_null() {
            saw_departure = true;
            break;
        }
    }
    assert!(
        saw_departure,
        "the others were not told that the call ended"
    );
}

#[tokio::test]
async fn a_quick_reconnect_keeps_voice_without_a_departure() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let addr = spawn_ws_app(&state).await;
    let (owner_auth, _, _) = register_named_user(&mut app, "graceowner").await;
    let (server_id, _, invite_code) =
        create_server_with_default_text_channel(&mut app, &state, &owner_auth, "Grace Guild").await;
    let voice_channel_id = voice_channel_of(&state, server_id).await;
    let (dropper_auth, dropper_id, _) = register_named_user(&mut app, "gracedropper").await;
    join_with_invite(&mut app, &dropper_auth, &invite_code).await;
    let mut observer = connect_ws(addr, &owner_auth).await;
    ws_subscribe(&mut observer, &[voice_channel_id]).await;
    let join = json!({ "type": "JoinVoice", "data": { "channel_id": voice_channel_id } });

    let mut first = connect_ws(addr, &dropper_auth).await;
    ws_send(&mut first, join.clone()).await;
    ws_barrier(&mut first).await;
    let joined = receive_ws_event(&mut observer, "VoiceStateUpdate").await;
    assert_eq!(joined["data"]["channel_id"], voice_channel_id.to_string());

    // The network drops for a moment; the client reconnects and rejoins within the grace.
    drop(first);
    tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
    assert_eq!(
        state.voice_sessions.get(&dropper_id).map(|entry| *entry),
        Some(voice_channel_id),
        "a dropped connection ended voice before the grace was over"
    );
    let mut second = connect_ws(addr, &dropper_auth).await;
    ws_send(&mut second, join).await;
    ws_barrier(&mut second).await;

    // Past the grace the call goes on, and the others never saw it end.
    assert_no_ws_event_mentioning(
        &mut observer,
        "VoiceStateUpdate",
        "\"channel_id\":null",
        std::time::Duration::from_secs(11),
    )
    .await;
    assert_eq!(
        state.voice_sessions.get(&dropper_id).map(|entry| *entry),
        Some(voice_channel_id),
        "a rejoin within the grace lost the voice session"
    );
}

#[tokio::test]
async fn failed_livekit_revocations_are_retried_until_the_participant_is_gone() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    use std::sync::atomic::{AtomicUsize, Ordering};
    // LiveKit stand-in whose next listing and removal requests fail once each.
    let room_participants = Arc::new(tokio::sync::Mutex::new(Vec::<String>::new()));
    let removed = Arc::new(tokio::sync::Mutex::new(Vec::<String>::new()));
    let failing_lists = Arc::new(AtomicUsize::new(0));
    let failing_removals = Arc::new(AtomicUsize::new(0));
    let (list_participants, list_failures) = (room_participants.clone(), failing_lists.clone());
    let (record_removed, removal_failures) = (removed.clone(), failing_removals.clone());
    let unavailable = || (StatusCode::SERVICE_UNAVAILABLE, axum::Json(json!({})));
    let livekit_app = axum::Router::new()
        .route(
            "/twirp/livekit.RoomService/ListParticipants",
            axum::routing::post(move || {
                let list_participants = list_participants.clone();
                let list_failures = list_failures.clone();
                async move {
                    if list_failures.load(Ordering::SeqCst) > 0 {
                        list_failures.fetch_sub(1, Ordering::SeqCst);
                        return unavailable();
                    }
                    let identities = list_participants.lock().await.clone();
                    let participants: Vec<_> = identities
                        .iter()
                        .map(|identity| json!({ "identity": identity, "sid": format!("PA_{identity}") }))
                        .collect();
                    (StatusCode::OK, axum::Json(json!({ "participants": participants })))
                }
            }),
        )
        .route(
            "/twirp/livekit.RoomService/RemoveParticipant",
            axum::routing::post(move |axum::Json(body): axum::Json<serde_json::Value>| {
                let record_removed = record_removed.clone();
                let removal_failures = removal_failures.clone();
                async move {
                    if removal_failures.load(Ordering::SeqCst) > 0 {
                        removal_failures.fetch_sub(1, Ordering::SeqCst);
                        return unavailable();
                    }
                    let identity = body["identity"].as_str().unwrap_or_default().to_string();
                    record_removed.lock().await.push(identity);
                    (StatusCode::OK, axum::Json(json!({})))
                }
            }),
        );
    let livekit_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let livekit_addr = livekit_listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(livekit_listener, livekit_app).await;
    });
    let (mut app, state) = setup_app_with_features_and_livekit(
        false,
        false,
        false,
        false,
        "wss://livekit.test.local".to_string(),
        Some(format!("http://{livekit_addr}")),
    )
    .await;
    let (owner_auth, _, _) = register_named_user(&mut app, "owner").await;
    let (server_id, _, invite_code) =
        create_server_with_default_text_channel(&mut app, &state, &owner_auth, "Retry Guild").await;
    let voice_channel_id = voice_channel_of(&state, server_id).await;
    let (member_auth, member_id, _) = register_named_user(&mut app, "member").await;
    join_with_invite(&mut app, &member_auth, &invite_code).await;
    let (_, outsider_id, _) = register_named_user(&mut app, "outsider").await;
    let removed_identity = |user_id: Uuid| {
        let removed = removed.clone();
        async move {
            for _ in 0..40 {
                if removed.lock().await.contains(&user_id.to_string()) {
                    return true;
                }
                tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            }
            false
        }
    };

    // A non-member joins the room with a token; the first removal request fails.
    failing_removals.store(1, Ordering::SeqCst);
    let joined = json!({
        "event": "participant_joined",
        "room": { "name": voice_channel_id.to_string() },
        "participant": { "identity": outsider_id.to_string(), "sid": "PA_outsider" },
    })
    .to_string();
    let request = Request::builder()
        .method("POST")
        .uri("/api/webrtc/livekit-webhook")
        .header(
            "Authorization",
            signed_livekit_webhook(&state, joined.as_bytes()),
        )
        .header("content-type", "application/webhook+json")
        .body(Body::from(joined))
        .unwrap();
    let (status, body) = oneshot(&mut app, request).await;
    assert_eq!(
        status,
        StatusCode::NO_CONTENT,
        "{}",
        String::from_utf8_lossy(&body)
    );
    assert!(
        removed_identity(outsider_id).await,
        "a failed webhook removal must be retried"
    );

    // A member a moderator removed comes back after an outage with the token of the old call.
    voxpery_server::services::voice_revoke::hold_voice_removal(&state, member_id, voice_channel_id)
        .await;
    let joined = json!({
        "event": "participant_joined",
        "room": { "name": voice_channel_id.to_string() },
        "participant": { "identity": member_id.to_string(), "sid": "PA_returned" },
    })
    .to_string();
    let request = Request::builder()
        .method("POST")
        .uri("/api/webrtc/livekit-webhook")
        .header(
            "Authorization",
            signed_livekit_webhook(&state, joined.as_bytes()),
        )
        .header("content-type", "application/webhook+json")
        .body(Body::from(joined))
        .unwrap();
    let (status, _) = oneshot(&mut app, request).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert!(
        removed_identity(member_id).await,
        "a removal must hold against the old token"
    );
    removed.lock().await.clear();

    // A member connected straight to LiveKit loses voice access while listing the room fails.
    room_participants.lock().await.push(member_id.to_string());
    failing_lists.store(1, Ordering::SeqCst);
    let everyone_id = everyone_role_id(&state, server_id).await;
    let (status, body) = api_json(
        &mut app,
        "PUT",
        &format!("/api/channels/{voice_channel_id}/overrides/{everyone_id}"),
        &owner_auth,
        Some(json!({ "allow": 0, "deny": PERM_CONNECT_VOICE })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "override failed: {body}");
    assert!(
        removed_identity(member_id).await,
        "a room whose participant list failed must be rechecked later"
    );
}

#[tokio::test]
async fn oversized_websocket_messages_close_the_connection() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (auth, _, _) = register_named_user(&mut app, "wsbig").await;
    let addr = spawn_ws_app(&state).await;
    let mut ws = connect_ws(addr, &auth).await;

    // Over the 256 KB limit: the server stops reading instead of buffering it.
    let oversized = format!(
        "{{\"type\":\"Ping\",\"data\":{{\"pad\":\"{}\"}}}}",
        "x".repeat(300 * 1024)
    );
    let _ = ws.send(WsMessage::Text(oversized.into())).await;
    let closed = tokio::time::timeout(std::time::Duration::from_secs(5), async {
        loop {
            match ws.next().await {
                None | Some(Err(_)) | Some(Ok(WsMessage::Close(_))) => return true,
                Some(Ok(_)) => continue,
            }
        }
    })
    .await
    .unwrap_or(false);
    assert!(closed, "an oversized message must end the connection");
}

#[tokio::test]
async fn voice_moderation_honours_voice_channel_overrides() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let livekit_app = axum::Router::new().route(
        "/twirp/livekit.RoomService/UpdateParticipant",
        axum::routing::post(
            |axum::Json(body): axum::Json<serde_json::Value>| async move {
                axum::Json(json!({ "sid": "PA_moderated", "identity": body["identity"] }))
            },
        ),
    );
    let livekit_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let livekit_addr = livekit_listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(livekit_listener, livekit_app).await;
    });
    let (mut app, state) = setup_app_with_features_and_livekit(
        false,
        false,
        false,
        false,
        "wss://livekit.test.local".to_string(),
        Some(format!("http://{livekit_addr}")),
    )
    .await;
    let (owner_auth, _, _) = register_named_user(&mut app, "vcowner").await;
    let (mod_auth, mod_id, _) = register_named_user(&mut app, "vcmod").await;
    let (target_auth, target_id, _) = register_named_user(&mut app, "vctarget").await;
    let (server_id, _, invite_code) =
        create_server_with_default_text_channel(&mut app, &state, &owner_auth, "Voice Overrides")
            .await;
    for auth in [&mod_auth, &target_auth] {
        let (status, _) = api_json(
            &mut app,
            "POST",
            "/api/servers/join",
            auth,
            Some(json!({ "invite_code": invite_code })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
    }
    // A voice moderator role: view, connect and mute members.
    let mod_role_id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO server_roles (id, server_id, name, color, position, permissions)
         VALUES ($1, $2, 'Voice mod', NULL, 1, $3)",
    )
    .bind(mod_role_id)
    .bind(server_id)
    .bind(PERM_VIEW | PERM_CONNECT_VOICE | (1_i64 << 11))
    .execute(&state.db)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO server_member_roles (server_id, user_id, role_id) VALUES ($1, $2, $3)",
    )
    .bind(server_id)
    .bind(mod_id)
    .bind(mod_role_id)
    .execute(&state.db)
    .await
    .unwrap();
    let voice_channel_id: Uuid = sqlx::query_scalar(
        "SELECT id FROM channels WHERE server_id = $1 AND channel_type = 'voice' LIMIT 1",
    )
    .bind(server_id)
    .fetch_one(&state.db)
    .await
    .unwrap();

    let addr = spawn_ws_app(&state).await;
    let mut mod_ws = connect_ws(addr, &mod_auth).await;
    let mut target_ws = connect_ws(addr, &target_auth).await;
    ws_send(
        &mut target_ws,
        json!({ "type": "JoinVoice", "data": { "channel_id": voice_channel_id } }),
    )
    .await;
    receive_ws_event(&mut target_ws, "VoiceControlUpdate").await;
    let mute_target = json!({ "type": "SetVoiceControl", "data": {
        "target_user_id": target_id, "muted": true, "deafened": false,
        "screen_sharing": false, "camera_on": false, "reason": "Testing overrides"
    }});
    let server_muted = |state: Arc<AppState>| async move {
        sqlx::query_scalar::<_, bool>(
            "SELECT voice_server_muted FROM server_members WHERE server_id = $1 AND user_id = $2",
        )
        .bind(server_id)
        .bind(target_id)
        .fetch_one(&state.db)
        .await
        .unwrap()
    };

    // Mute Members denied on this voice channel: the request changes nothing.
    let (status, body) = api_json(
        &mut app,
        "PUT",
        &format!("/api/channels/{voice_channel_id}/overrides/{mod_role_id}"),
        &owner_auth,
        Some(json!({ "allow": 0, "deny": 1_i64 << 11 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "override failed: {body}");
    ws_send(&mut mod_ws, mute_target.clone()).await;
    ws_barrier(&mut mod_ws).await;
    assert!(
        !server_muted(state.clone()).await,
        "a channel deny must block voice moderation"
    );

    // Without the override the same request mutes the member.
    let (status, _) = api_json(
        &mut app,
        "DELETE",
        &format!("/api/channels/{voice_channel_id}/overrides/{mod_role_id}"),
        &owner_auth,
        None,
    )
    .await;
    assert!(status.is_success());
    ws_send(&mut mod_ws, mute_target).await;
    ws_barrier(&mut mod_ws).await;
    assert!(
        server_muted(state.clone()).await,
        "server-level Mute Members applies again"
    );
}

#[tokio::test]
async fn livekit_rejoin_and_permission_changes_remove_unauthorized_participants() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    // LiveKit stand-in: reports `room_participants` and records removals.
    let room_participants = Arc::new(tokio::sync::Mutex::new(Vec::<String>::new()));
    let removed = Arc::new(tokio::sync::Mutex::new(Vec::<String>::new()));
    let list_participants = room_participants.clone();
    let record_removed = removed.clone();
    let livekit_app = axum::Router::new()
        .route(
            "/twirp/livekit.RoomService/ListParticipants",
            axum::routing::post(move || {
                let list_participants = list_participants.clone();
                async move {
                    let identities = list_participants.lock().await.clone();
                    axum::Json(json!({
                        "participants": identities
                            .iter()
                            .map(|identity| json!({ "identity": identity, "sid": format!("PA_{identity}") }))
                            .collect::<Vec<_>>()
                    }))
                }
            }),
        )
        .route(
            "/twirp/livekit.RoomService/RemoveParticipant",
            axum::routing::post(move |axum::Json(body): axum::Json<serde_json::Value>| {
                let record_removed = record_removed.clone();
                async move {
                    record_removed
                        .lock()
                        .await
                        .push(body["identity"].as_str().unwrap_or_default().to_string());
                    axum::Json(json!({}))
                }
            }),
        )
        .route(
            "/twirp/livekit.RoomService/UpdateParticipant",
            axum::routing::post(|axum::Json(body): axum::Json<serde_json::Value>| async move {
                axum::Json(json!({ "sid": "PA_updated", "identity": body["identity"] }))
            }),
        );
    let livekit_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let livekit_addr = livekit_listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(livekit_listener, livekit_app).await;
    });
    let (mut app, state) = setup_app_with_features_and_livekit(
        false,
        false,
        false,
        false,
        "wss://livekit.test.local".to_string(),
        Some(format!("http://{livekit_addr}")),
    )
    .await;

    let (owner_auth, _, _) = register_named_user(&mut app, "owner").await;
    let (server_id, _, invite_code) =
        create_server_with_default_text_channel(&mut app, &state, &owner_auth, "Voice Guild").await;
    let voice_channel_id = voice_channel_of(&state, server_id).await;
    let (kicked_auth, kicked_id, _) = register_named_user(&mut app, "kicked").await;
    let (member_auth, member_id, _) = register_named_user(&mut app, "member").await;
    join_with_invite(&mut app, &kicked_auth, &invite_code).await;
    join_with_invite(&mut app, &member_auth, &invite_code).await;

    // A token minted while still a member, used after removal (no JoinVoice on the WebSocket).
    voice_token_grant(&mut app, &kicked_auth, voice_channel_id).await;
    let (status, body) = api_json(
        &mut app,
        "DELETE",
        &format!("/api/servers/{server_id}/members/{kicked_id}"),
        &owner_auth,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "kick failed: {body}");
    removed.lock().await.clear();
    let joined = json!({
        "event": "participant_joined",
        "room": { "name": voice_channel_id.to_string() },
        "participant": { "identity": kicked_id.to_string(), "sid": "PA_stale" },
    })
    .to_string();
    let signature = signed_livekit_webhook(&state, joined.as_bytes());
    let request = Request::builder()
        .method("POST")
        .uri("/api/webrtc/livekit-webhook")
        .header("Authorization", signature)
        .header("content-type", "application/webhook+json")
        .body(Body::from(joined))
        .unwrap();
    let (status, body) = oneshot(&mut app, request).await;
    assert_eq!(
        status,
        StatusCode::NO_CONTENT,
        "{}",
        String::from_utf8_lossy(&body)
    );
    assert_eq!(
        removed.lock().await.as_slice(),
        [kicked_id.to_string()],
        "a removed member joining with an old token must be disconnected"
    );

    // A member connected directly to LiveKit loses voice access through a permission change.
    room_participants.lock().await.push(member_id.to_string());
    removed.lock().await.clear();
    let everyone_id = everyone_role_id(&state, server_id).await;
    let (status, body) = api_json(
        &mut app,
        "PUT",
        &format!("/api/channels/{voice_channel_id}/overrides/{everyone_id}"),
        &owner_auth,
        Some(json!({ "allow": 0, "deny": PERM_CONNECT_VOICE })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "override failed: {body}");
    assert!(
        removed.lock().await.contains(&member_id.to_string()),
        "participants in the LiveKit room must be rechecked, not only reported sessions"
    );
}

#[tokio::test]
async fn changing_the_password_closes_the_other_devices_within_seconds() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (auth, _, password) = register_named_user(&mut app, "devices").await;
    let addr = spawn_ws_app(&state).await;
    let mut other_device = connect_ws(addr, &auth).await;
    ws_barrier(&mut other_device).await;
    // A device in a call keeps sending frames; its next one meets the ended session first.
    let mut busy_device = connect_ws(addr, &auth).await;
    ws_barrier(&mut busy_device).await;

    let (status, body) = api_json(
        &mut app,
        "POST",
        "/api/auth/change-password",
        &auth,
        Some(json!({ "old_password": password, "new_password": "An0ther-password-now" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    busy_device
        .send(WsMessage::Text(
            json!({ "type": "Ping", "data": null }).to_string().into(),
        ))
        .await
        .unwrap();
    let busy_close_code = tokio::time::timeout(std::time::Duration::from_secs(1), async {
        while let Some(Ok(message)) = busy_device.next().await {
            if let WsMessage::Close(frame) = message {
                return frame.map(|frame| u16::from(frame.code));
            }
        }
        None
    })
    .await
    .expect("a frame sent with an ended session closes the connection at once");
    let close_code = tokio::time::timeout(std::time::Duration::from_secs(6), async {
        while let Some(Ok(message)) = other_device.next().await {
            if let WsMessage::Close(frame) = message {
                return frame.map(|frame| u16::from(frame.code));
            }
        }
        None
    })
    .await
    .expect("the other device stays connected with an ended session");
    assert_eq!(close_code, Some(4001));
    assert_eq!(busy_close_code, Some(4001));
}

#[tokio::test]
async fn members_hear_about_pins_and_a_moderator_ending_their_call() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (owner_auth, _, _) = register_named_user(&mut app, "owner").await;
    let (server_id, text_channel_id, invite_code) =
        create_server_with_default_text_channel(&mut app, &state, &owner_auth, "Pins").await;
    let voice_channel_id = voice_channel_of(&state, server_id).await;
    let (member_auth, member_id, _) = register_named_user(&mut app, "member").await;
    join_with_invite(&mut app, &member_auth, &invite_code).await;
    let (status, message) = api_json(
        &mut app,
        "POST",
        &format!("/api/messages/{text_channel_id}"),
        &member_auth,
        Some(json!({ "content": "worth keeping" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{message}");
    let message_id = message["id"].as_str().unwrap().to_string();

    let addr = spawn_ws_app(&state).await;
    let mut member_ws = connect_ws(addr, &member_auth).await;
    ws_subscribe(&mut member_ws, &[text_channel_id]).await;
    let mut owner_ws = connect_ws(addr, &owner_auth).await;
    ws_subscribe(&mut owner_ws, &[text_channel_id]).await;

    for (method, path, body, pinned) in [
        ("POST", "", Some(json!({ "message_id": message_id })), true),
        ("DELETE", message_id.as_str(), None, false),
    ] {
        let uri = format!("/api/messages/{text_channel_id}/pins/{path}");
        let (status, body) = api_json(
            &mut app,
            method,
            uri.trim_end_matches('/'),
            &owner_auth,
            body,
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let event = receive_ws_event(&mut member_ws, "MessagePinUpdated").await;
        assert_eq!(event["data"]["channel_id"], text_channel_id.to_string());
        assert_eq!(event["data"]["message_id"], message_id.as_str());
        assert_eq!(event["data"]["pinned"], pinned);
    }

    ws_send(
        &mut member_ws,
        json!({ "type": "JoinVoice", "data": { "channel_id": voice_channel_id } }),
    )
    .await;
    receive_ws_event(&mut owner_ws, "VoiceStateUpdate").await;
    ws_send(
        &mut owner_ws,
        json!({ "type": "DisconnectVoiceMember", "data": { "target_user_id": member_id } }),
    )
    .await;
    let notice = receive_ws_event(&mut member_ws, "VoiceMemberDisconnected").await;
    assert_eq!(notice["data"]["channel_id"], voice_channel_id.to_string());
    let left = receive_ws_event(&mut owner_ws, "VoiceStateUpdate").await;
    assert!(left["data"]["channel_id"].is_null());

    // A client that lost its network at that moment never heard it and reports its call again.
    let mut returned_ws = connect_ws(addr, &member_auth).await;
    let report = json!({ "type": "JoinVoice", "data": { "channel_id": voice_channel_id } });
    ws_send(&mut returned_ws, report.clone()).await;
    let notice = receive_ws_event(&mut returned_ws, "VoiceMemberDisconnected").await;
    assert_eq!(notice["data"]["channel_id"], voice_channel_id.to_string());
    let left = receive_ws_event(&mut returned_ws, "VoiceStateUpdate").await;
    assert_eq!(left["data"]["user_id"], member_id.to_string());
    assert!(left["data"]["channel_id"].is_null());
    assert!(!state.voice_sessions.contains_key(&member_id));

    // Joining again on purpose works: the new LiveKit token lifts the removal.
    voxpery_server::services::voice_revoke::lift_voice_removal(&state, member_id, voice_channel_id)
        .await;
    ws_send(&mut returned_ws, report).await;
    ws_barrier(&mut returned_ws).await;
    assert!(state.voice_sessions.contains_key(&member_id));
}

#[tokio::test]
async fn hidden_voice_channel_activity_is_not_broadcast_to_members_who_cannot_view_it() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (owner_auth, _, _) = register_named_user(&mut app, "owner").await;
    let (server_id, text_channel_id, invite_code) =
        create_server_with_default_text_channel(&mut app, &state, &owner_auth, "Hidden Voice")
            .await;
    let voice_channel_id = voice_channel_of(&state, server_id).await;
    let (outsider_auth, _, _) = register_named_user(&mut app, "outsider").await;
    let (insider_auth, insider_id, _) = register_named_user(&mut app, "insider").await;
    join_with_invite(&mut app, &outsider_auth, &invite_code).await;
    join_with_invite(&mut app, &insider_auth, &invite_code).await;
    let everyone_id = everyone_role_id(&state, server_id).await;
    put_channel_override_row(&state, voice_channel_id, everyone_id, 0, PERM_VIEW).await;
    let insider_role_id = grant_role_with_permissions(
        &state,
        server_id,
        insider_id,
        "Voice insiders",
        0,
        PERM_VIEW | PERM_SEND | PERM_CONNECT_VOICE,
    )
    .await;
    put_channel_override_row(&state, voice_channel_id, insider_role_id, PERM_VIEW, 0).await;

    let addr = spawn_ws_app(&state).await;
    let mut owner_ws = connect_ws(addr, &owner_auth).await;
    ws_subscribe(&mut owner_ws, &[text_channel_id, voice_channel_id]).await;
    let mut outsider_ws = connect_ws(addr, &outsider_auth).await;
    // Subscribing to the hidden channel is refused; the text channel is visible.
    ws_subscribe(&mut outsider_ws, &[text_channel_id, voice_channel_id]).await;
    let mut insider_ws = connect_ws(addr, &insider_auth).await;
    ws_subscribe(&mut insider_ws, &[text_channel_id, voice_channel_id]).await;

    ws_send(
        &mut insider_ws,
        json!({ "type": "JoinVoice", "data": { "channel_id": voice_channel_id } }),
    )
    .await;
    let joined = receive_ws_event(&mut owner_ws, "VoiceStateUpdate").await;
    assert_eq!(joined["data"]["user_id"], insider_id.to_string());
    let marker = insider_id.to_string();
    let quiet = std::time::Duration::from_millis(800);
    assert_no_ws_event_mentioning(&mut outsider_ws, "VoiceStateUpdate", &marker, quiet).await;
    assert_no_ws_event_mentioning(&mut outsider_ws, "VoiceControlUpdate", &marker, quiet).await;

    ws_send(&mut insider_ws, json!({ "type": "LeaveVoice" })).await;
    let left = receive_ws_event(&mut owner_ws, "VoiceStateUpdate").await;
    assert!(left["data"]["channel_id"].is_null());
    assert_no_ws_event_mentioning(&mut outsider_ws, "VoiceStateUpdate", &marker, quiet).await;
    assert_no_ws_event_mentioning(&mut outsider_ws, "VoiceControlUpdate", &marker, quiet).await;

    // Deleting the channel ends the call for the same people, although the channel is gone by then.
    ws_send(
        &mut insider_ws,
        json!({ "type": "JoinVoice", "data": { "channel_id": voice_channel_id } }),
    )
    .await;
    let joined = receive_ws_event(&mut owner_ws, "VoiceStateUpdate").await;
    assert_eq!(joined["data"]["channel_id"], voice_channel_id.to_string());
    let (status, body) = api_json(
        &mut app,
        "DELETE",
        &format!("/api/channels/{voice_channel_id}"),
        &owner_auth,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "delete failed: {body}");
    let left = receive_ws_event(&mut owner_ws, "VoiceStateUpdate").await;
    assert_eq!(left["data"]["user_id"], insider_id.to_string());
    assert!(left["data"]["channel_id"].is_null());
    assert_no_ws_event_mentioning(&mut outsider_ws, "VoiceStateUpdate", &marker, quiet).await;
}

#[tokio::test]
async fn a_connection_that_missed_events_is_closed_and_reloads_them() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (auth, _, _) = register_named_user(&mut app, "fellbehind").await;
    let (_, channel_id, _) =
        create_server_with_default_text_channel(&mut app, &state, &auth, "Busy").await;
    let addr = spawn_ws_app(&state).await;
    let mut ws = connect_ws(addr, &auth).await;
    ws_subscribe(&mut ws, &[channel_id]).await;

    // Nothing awaits here, so the connection cannot read while the 256 slot channel overflows.
    for _ in 0..300 {
        let _ = state.tx.send(voxpery_server::ws::BroadcastEvent::new(
            voxpery_server::ws::WsEvent::FriendUpdate {
                user_id: Uuid::new_v4(),
            },
        ));
    }
    let (status, sent) = api_json(
        &mut app,
        "POST",
        &format!("/api/messages/{channel_id}"),
        &auth,
        Some(json!({ "content": "sent while the client was behind" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{sent}");

    loop {
        let frame = tokio::time::timeout(std::time::Duration::from_secs(5), ws.next())
            .await
            .expect("the connection must be closed")
            .expect("the close frame must arrive")
            .unwrap();
        match frame {
            WsMessage::Close(Some(close)) => {
                assert_eq!(u16::from(close.code), 1013);
                break;
            }
            WsMessage::Text(text) => {
                assert!(!text.contains("NewMessage"), "the event must be missed")
            }
            _ => {}
        }
    }

    let _reconnected = connect_ws(addr, &auth).await;
    let (status, messages) = api_json(
        &mut app,
        "GET",
        &format!("/api/messages/{channel_id}"),
        &auth,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        messages.to_string().contains(sent["id"].as_str().unwrap()),
        "the reload returns the missed message"
    );
}

/// Subscribes and waits for the Pong, skipping any events that arrive first.
async fn ws_barrier_ignoring_events(ws: &mut TestWs, channel_id: Uuid) {
    ws_send(
        ws,
        json!({ "type": "Subscribe", "data": { "channel_ids": [channel_id] } }),
    )
    .await;
    ws_send(ws, json!({ "type": "Ping", "data": { "sent_at_ms": 1 } })).await;
    while let Some(Ok(frame)) = ws.next().await {
        if matches!(&frame, WsMessage::Text(text) if text.contains("\"Pong\"")) {
            return;
        }
    }
}

/// Lookups one broadcast event costs, counted as scans of `server_members`: the periodic session
/// checks of idle connections never touch that table. Run on demand, for example:
/// `MEASURE_WS_CONNECTIONS=1000 MEASURE_WS_EVENT=voice cargo test measure_broadcast_event_cost
/// -- --ignored --nocapture`.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "load measurement, not a regression test"]
async fn measure_broadcast_event_cost() {
    use voxpery_server::ws::{publish_event, WsEvent};

    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let env_number = |name: &str, fallback: usize| {
        std::env::var(name)
            .ok()
            .and_then(|value| value.parse().ok())
            .unwrap_or(fallback)
    };
    let connections = env_number("MEASURE_WS_CONNECTIONS", 100);
    let events = env_number("MEASURE_WS_EVENTS", 5);
    let kind = std::env::var("MEASURE_WS_EVENT").unwrap_or_else(|_| "presence".into());

    let (mut app, state) = setup_app().await;
    let (auth, owner_id, _) = register_named_user(&mut app, "loadowner").await;
    let (server_id, channel_id, _) =
        create_server_with_default_text_channel(&mut app, &state, &auth, "Load").await;
    let voice_channel_id: Uuid = sqlx::query_scalar(
        "SELECT id FROM channels WHERE server_id = $1 AND channel_type = 'voice' LIMIT 1",
    )
    .bind(server_id)
    .fetch_one(&state.db)
    .await
    .unwrap();

    let copied_columns: Vec<String> = sqlx::query_scalar(
        r#"SELECT column_name::text FROM information_schema.columns
           WHERE table_schema = current_schema() AND table_name = 'users'
             AND is_generated = 'NEVER' AND column_name NOT IN ('id', 'username', 'email')"#,
    )
    .fetch_all(&state.db)
    .await
    .unwrap();
    let copied_columns = copied_columns.join(", ");
    let users: Vec<Uuid> = sqlx::query_scalar(AssertSqlSafe(format!(
        r#"INSERT INTO users (id, username, email, {copied_columns})
           SELECT gen_random_uuid(),
                  'load_' || substr(md5(random()::text), 1, 20),
                  gen_random_uuid()::text || '@example.com',
                  {copied_columns}
           FROM users, generate_series(1, $2) WHERE id = $1
           RETURNING id"#
    )))
    .bind(owner_id)
    .bind(connections as i32)
    .fetch_all(&state.db)
    .await
    .unwrap();
    sqlx::query("INSERT INTO server_members (server_id, user_id) SELECT $1, UNNEST($2::uuid[])")
        .bind(server_id)
        .bind(&users)
        .execute(&state.db)
        .await
        .unwrap();

    let token_version: i64 = sqlx::query_scalar("SELECT token_version FROM users WHERE id = $1")
        .bind(owner_id)
        .fetch_one(&state.db)
        .await
        .unwrap();
    let addr = spawn_ws_app(&state).await;
    let started = std::time::Instant::now();
    let mut sockets = Vec::with_capacity(users.len());
    // The test pool is small, so handshakes must not time out waiting for a connection.
    let handshakes = Arc::new(tokio::sync::Semaphore::new(4));
    for (index, user_id) in users.iter().enumerate() {
        let token = voxpery_server::services::auth::generate_token(
            *user_id,
            &format!("load{index}"),
            token_version,
            &state.jwt_secret,
            3600,
        )
        .unwrap();
        let handshakes = handshakes.clone();
        sockets.push(tokio::spawn(async move {
            let auth = format!("Bearer {token}");
            let permit = handshakes.acquire_owned().await.unwrap();
            let mut ws = connect_ws(addr, &auth).await;
            ws_barrier_ignoring_events(&mut ws, channel_id).await;
            drop(permit);
            while let Some(Ok(_)) = ws.next().await {}
        }));
    }
    while state.sessions.len() < users.len() {
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    tokio::time::sleep(std::time::Duration::from_secs(2)).await;
    eprintln!("{} connections up in {:?}", users.len(), started.elapsed());

    let scans = || {
        let db = state.db.clone();
        async move {
            sqlx::query_scalar::<_, i64>(
                r#"SELECT COALESCE(seq_scan, 0) + COALESCE(idx_scan, 0)
                   FROM pg_stat_user_tables WHERE relname = 'server_members'"#,
            )
            .fetch_one(&db)
            .await
            .unwrap()
        }
    };
    let commits = || {
        let db = state.db.clone();
        async move {
            sqlx::query_scalar::<_, i64>(
                "SELECT xact_commit FROM pg_stat_database WHERE datname = current_database()",
            )
            .fetch_one(&db)
            .await
            .unwrap()
        }
    };
    // Statistics reach PostgreSQL's views late.
    let flush = std::time::Duration::from_secs(12);
    tokio::time::sleep(flush).await;
    let before = scans().await;
    let commits_before = commits().await;
    let window = std::time::Instant::now();
    for _ in 0..events {
        let event = match kind.as_str() {
            "voice" => WsEvent::VoiceStateUpdate {
                channel_id: Some(voice_channel_id),
                user_id: owner_id,
                server_id: Some(server_id),
                channel_active_since_ms: None,
                previous_channel_id: None,
            },
            "member" => WsEvent::MemberRoleUpdated {
                server_id,
                user_id: owner_id,
            },
            _ => WsEvent::PresenceUpdate {
                user_id: owner_id,
                status: "online".into(),
                status_message: None,
            },
        };
        publish_event(&state, event).await;
    }
    loop {
        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
        let busy: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM pg_stat_activity WHERE datname = current_database() AND state = 'active'",
        )
        .fetch_one(&state.db)
        .await
        .unwrap();
        if busy <= 1 {
            break;
        }
    }
    let settled = window.elapsed();
    tokio::time::sleep(flush).await;
    let after = scans().await;
    let commits_after = commits().await;
    eprintln!(
        "MEASURE kind={kind} connections={} events={events} settled={settled:?} scans_per_event={:.1} commits_per_event={:.1}",
        users.len(),
        (after - before) as f64 / events as f64,
        (commits_after - commits_before) as f64 / events as f64,
    );
    for socket in sockets {
        socket.abort();
    }
}

async fn wait_for(what: &str, condition: impl Fn() -> bool) {
    for _ in 0..100 {
        if condition() {
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    panic!("timed out waiting: {what}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn two_instances_share_presence_voice_and_moves_without_sticky_routing() {
    use voxpery_server::ws::{bus::spawn_redis_event_bridge, cluster::sync_peers};
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };

    // The target stays in the LiveKit room until it closes the app at the end.
    let target_in_room = Arc::new(std::sync::atomic::AtomicBool::new(true));
    let in_room = target_in_room.clone();
    let livekit_app = axum::Router::new()
        .route(
            "/twirp/livekit.RoomService/GetParticipant",
            axum::routing::post(move |axum::Json(body): axum::Json<serde_json::Value>| {
                let in_room = in_room.clone();
                async move {
                    if in_room.load(std::sync::atomic::Ordering::SeqCst) {
                        (
                            StatusCode::OK,
                            axum::Json(json!({ "sid": "PA_moved", "identity": body["identity"] })),
                        )
                    } else {
                        (StatusCode::NOT_FOUND, axum::Json(json!({})))
                    }
                }
            }),
        )
        .route(
            "/twirp/livekit.RoomService/RemoveParticipant",
            axum::routing::post(|| async { axum::Json(json!({})) }),
        );
    let livekit_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let livekit_addr = livekit_listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(livekit_listener, livekit_app).await;
    });
    let instance = || {
        setup_app_with_features_and_livekit(
            false,
            false,
            false,
            false,
            "wss://client-livekit.example.test".to_string(),
            Some(format!("http://{livekit_addr}")),
        )
    };
    let (mut app_a, state_a) = instance().await;
    let (_, state_b) = instance().await;
    let (_, state_c) = instance().await;
    spawn_redis_event_bridge(state_a.clone());
    spawn_redis_event_bridge(state_b.clone());
    tokio::time::sleep(std::time::Duration::from_millis(500)).await;
    let (addr_a, addr_b) = (spawn_ws_app(&state_a).await, spawn_ws_app(&state_b).await);

    let (owner_auth, _, _) = register_named_user(&mut app_a, "clusterowner").await;
    let (server_id, text_channel_id, invite) =
        create_server_with_default_text_channel(&mut app_a, &state_a, &owner_auth, "Cluster").await;
    let (target_auth, target_id, _) = register_named_user(&mut app_a, "clustertarget").await;
    join_with_invite(&mut app_a, &target_auth, &invite).await;
    let mut voice_channels = Vec::new();
    for name in ["cluster-one", "cluster-two"] {
        let id = Uuid::new_v4();
        sqlx::query(
            "INSERT INTO channels (id, server_id, name, channel_type) VALUES ($1, $2, $3, 'voice')",
        )
        .bind(id)
        .bind(server_id)
        .bind(name)
        .execute(&state_a.db)
        .await
        .unwrap();
        voice_channels.push(id);
    }
    let (source, destination) = (voice_channels[0], voice_channels[1]);

    // The owner's socket is on instance A, the target's on instance B.
    let mut owner_ws = connect_ws(addr_a, &owner_auth).await;
    ws_subscribe(&mut owner_ws, &[text_channel_id]).await;
    let mut target_ws = connect_ws(addr_b, &target_auth).await;
    ws_subscribe(&mut target_ws, &[text_channel_id]).await;

    wait_for("A to see the target online", || {
        state_a.is_online(target_id)
    })
    .await;
    let (status, details) = api_json(
        &mut app_a,
        "GET",
        &format!("/api/servers/{server_id}"),
        &owner_auth,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let target_status = details["members"]
        .as_array()
        .unwrap()
        .iter()
        .find(|member| member["user_id"] == target_id.to_string())
        .unwrap()["status"]
        .clone();
    assert_eq!(target_status, "online", "the member list covers instance B");

    ws_send(
        &mut target_ws,
        json!({
            "type": "JoinVoice",
            "data": { "channel_id": source, "participant_sid": "PA_source" }
        }),
    )
    .await;
    let joined = receive_ws_event(&mut owner_ws, "VoiceStateUpdate").await;
    assert_eq!(joined["data"]["channel_id"], source.to_string());
    wait_for("A to learn the voice session", || {
        state_a.voice_sessions.get(&target_id).map(|entry| *entry) == Some(source)
            && state_a
                .voice_participant_sids
                .get(&target_id)
                .is_some_and(|sid| *sid == "PA_source")
    })
    .await;

    // Moderation from A reaches a session B holds.
    receive_ws_event(&mut target_ws, "VoiceControlUpdate").await;
    ws_send(
        &mut owner_ws,
        json!({
            "type": "SetVoiceControl",
            "data": {
                "target_user_id": target_id,
                "muted": true,
                "deafened": false,
                "screen_sharing": false,
                "camera_on": false
            }
        }),
    )
    .await;
    let muted = receive_ws_event(&mut target_ws, "VoiceControlUpdate").await;
    assert_eq!(muted["data"]["server_muted"], true);
    wait_for("B to record the mute", || {
        state_b
            .voice_controls
            .get(&target_id)
            .is_some_and(|controls| controls.2)
    })
    .await;

    // A brand new instance catches up from the snapshots alone.
    sync_peers(&state_a).await.unwrap();
    sync_peers(&state_b).await.unwrap();
    sync_peers(&state_c).await.unwrap();
    assert_eq!(
        state_c.voice_sessions.get(&target_id).map(|entry| *entry),
        Some(source)
    );
    assert!(state_c.is_online(target_id));
    assert!(state_c
        .voice_controls
        .get(&target_id)
        .is_some_and(|controls| controls.2));

    // A move requested on A completes on B, where the target's socket is.
    let request_id = Uuid::new_v4();
    ws_send(
        &mut owner_ws,
        json!({
            "type": "MoveVoiceMember",
            "data": {
                "request_id": request_id,
                "target_user_id": target_id,
                "channel_id": destination,
                "reason": "Across instances"
            }
        }),
    )
    .await;
    let requested = receive_ws_event(&mut target_ws, "VoiceMemberMoveRequested").await;
    assert_eq!(requested["data"]["request_id"], request_id.to_string());
    wait_for("B to know the pending move", || {
        state_b.pending_voice_moves.contains_key(&target_id)
    })
    .await;
    ws_send(
        &mut target_ws,
        json!({
            "type": "JoinVoice",
            "data": { "channel_id": destination, "participant_sid": "PA_client" }
        }),
    )
    .await;
    ws_send(
        &mut target_ws,
        json!({
            "type": "AcknowledgeVoiceMemberMove",
            "data": { "request_id": request_id, "success": true }
        }),
    )
    .await;
    let result = receive_ws_event(&mut owner_ws, "VoiceMemberMoveResult").await;
    assert_eq!(result["data"]["success"], true, "{result}");
    wait_for("A to finish the move", || {
        !state_a.pending_voice_moves.contains_key(&target_id)
            && state_a.voice_sessions.get(&target_id).map(|entry| *entry) == Some(destination)
    })
    .await;

    // An instance that stops reporting takes its sessions with it, for the others only.
    let mut redis = state_c.redis.connection().await.unwrap();
    let _: i64 = redis::cmd("DEL")
        .arg(format!("voxpery:cluster:instance:{}", state_b.instance_id))
        .query_async(&mut redis)
        .await
        .unwrap();
    sync_peers(&state_c).await.unwrap();
    assert!(!state_c.voice_sessions.contains_key(&target_id));
    assert!(!state_c.is_online(target_id));
    assert!(state_b.voice_sessions.contains_key(&target_id));

    // The client reconnects to A and rejoins: closing its old socket on B must not end voice.
    let mut reconnected_ws = connect_ws(addr_a, &target_auth).await;
    ws_send(
        &mut reconnected_ws,
        json!({
            "type": "JoinVoice",
            "data": { "channel_id": destination, "participant_sid": "PA_rejoined" }
        }),
    )
    .await;
    wait_for("A to hold the session", || {
        state_a.voice_session_connections.contains_key(&target_id)
    })
    .await;
    wait_for("B to release the session", || {
        !state_b.voice_session_connections.contains_key(&target_id)
    })
    .await;
    drop(target_ws);
    wait_for("B to close the old socket", || {
        !state_b.sessions.contains_key(&target_id)
    })
    .await;
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    assert_eq!(
        state_a.voice_sessions.get(&target_id).map(|entry| *entry),
        Some(destination)
    );
    assert!(state_b.voice_sessions.contains_key(&target_id));
    assert!(state_b.is_online(target_id));

    // Closing the app leaves the LiveKit room as well; the departure reaches the other instance
    // once the dropped connection's reconnect grace is over.
    target_in_room.store(false, std::sync::atomic::Ordering::SeqCst);
    drop(reconnected_ws);
    tokio::time::sleep(std::time::Duration::from_secs(10)).await;
    wait_for("B to see the target leave", || {
        !state_b.voice_sessions.contains_key(&target_id) && !state_b.is_online(target_id)
    })
    .await;
    assert!(!state_a.is_online(target_id));
}

#[tokio::test]
async fn status_changes_stay_private_until_the_user_connects() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (alice_auth, alice_id, _) = register_named_user(&mut app, "pstatusa").await;
    let (bob_auth, bob_id, _) = register_named_user(&mut app, "pstatusb").await;
    befriend(&state, alice_id, bob_id).await;
    let addr = spawn_ws_app(&state).await;
    let mut bob_ws = connect_ws(addr, &bob_auth).await;
    ws_barrier(&mut bob_ws).await;

    // Alice has no open connection, so choosing a status must not show her as present.
    let (status, body) = api_json(
        &mut app,
        "PATCH",
        "/api/auth/status",
        &alice_auth,
        Some(json!({ "status": "dnd" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_no_ws_event_mentioning(
        &mut bob_ws,
        "PresenceUpdate",
        &alice_id.to_string(),
        std::time::Duration::from_millis(500),
    )
    .await;

    // Once she is connected, a status change reaches her friends.
    let mut alice_ws = connect_ws(addr, &alice_auth).await;
    ws_barrier(&mut alice_ws).await;
    let (status, body) = api_json(
        &mut app,
        "PATCH",
        "/api/auth/status",
        &alice_auth,
        Some(json!({ "status": "online" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    loop {
        let event = receive_ws_event(&mut bob_ws, "PresenceUpdate").await;
        if event["data"]["user_id"] == json!(alice_id) && event["data"]["status"] == "online" {
            break;
        }
    }
}

#[tokio::test]
async fn only_the_tab_in_the_call_changes_or_ends_it() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (auth, user_id, _) = register_named_user(&mut app, "twotabs").await;
    let (server_id, _, _) =
        create_server_with_default_text_channel(&mut app, &state, &auth, "Tabs Guild").await;
    let voice_channel_id: Uuid = sqlx::query_scalar(
        "SELECT id FROM channels WHERE server_id = $1 AND channel_type = 'voice' LIMIT 1",
    )
    .bind(server_id)
    .fetch_one(&state.db)
    .await
    .unwrap();
    let addr = spawn_ws_app(&state).await;
    let mut call_tab = connect_ws(addr, &auth).await;
    let mut other_tab = connect_ws(addr, &auth).await;
    ws_send(
        &mut call_tab,
        json!({ "type": "JoinVoice", "data": { "channel_id": voice_channel_id } }),
    )
    .await;
    receive_ws_event(&mut call_tab, "VoiceControlUpdate").await;

    let mute = json!({ "type": "SetVoiceControl", "data": {
        "muted": true, "deafened": false, "screen_sharing": false, "camera_on": false
    } });
    // Another tab of the same account cannot change the call's media or end it.
    ws_send(&mut other_tab, mute.clone()).await;
    ws_send(
        &mut other_tab,
        json!({ "type": "LeaveVoice", "data": null }),
    )
    .await;
    ws_barrier(&mut other_tab).await;
    assert!(!state.voice_controls.get(&user_id).is_some_and(|c| c.0));
    assert_eq!(
        state.voice_sessions.get(&user_id).map(|entry| *entry),
        Some(voice_channel_id)
    );

    // The tab in the call can.
    ws_send(&mut call_tab, mute).await;
    loop {
        let event = receive_ws_event(&mut call_tab, "VoiceControlUpdate").await;
        if event["data"]["user_id"] == json!(user_id) && event["data"]["muted"] == true {
            break;
        }
    }
    ws_send(&mut call_tab, json!({ "type": "LeaveVoice", "data": null })).await;
    ws_barrier(&mut call_tab).await;
    assert!(state.voice_sessions.get(&user_id).is_none());
}

#[tokio::test]
async fn server_name_changes_reach_members_without_the_invite_code() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (owner_auth, _, _) = register_named_user(&mut app, "renameowner").await;
    let (member_auth, _, _) = register_named_user(&mut app, "renamemember").await;
    let (server_id, _, invite_code) =
        create_server_with_default_text_channel(&mut app, &state, &owner_auth, "Old Name").await;
    join_with_invite(&mut app, &member_auth, &invite_code).await;
    let addr = spawn_ws_app(&state).await;
    let mut member_ws = connect_ws(addr, &member_auth).await;
    ws_barrier(&mut member_ws).await;

    let (status, body) = api_json(
        &mut app,
        "PATCH",
        &format!("/api/servers/{server_id}"),
        &owner_auth,
        Some(json!({ "name": "New Name" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");

    let event = receive_ws_event(&mut member_ws, "ServerUpdated").await;
    assert_eq!(event["data"]["server_id"], json!(server_id));
    assert_eq!(event["data"]["name"], "New Name");
    assert!(
        !event.to_string().contains(&invite_code),
        "the invite code must not be broadcast: {event}"
    );
}

#[tokio::test]
async fn shutdown_closes_websockets_with_1012_and_keeps_the_voice_session() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (owner_auth, owner_id, _) = register_named_user(&mut app, "restartcaller").await;
    let (server_id, _, _) =
        create_server_with_default_text_channel(&mut app, &state, &owner_auth, "Restart Guild")
            .await;
    let voice_channel_id = voice_channel_of(&state, server_id).await;
    let addr = spawn_ws_app(&state).await;
    let mut ws = connect_ws(addr, &owner_auth).await;
    ws_send(
        &mut ws,
        json!({ "type": "JoinVoice", "data": { "channel_id": voice_channel_id } }),
    )
    .await;
    receive_ws_event(&mut ws, "VoiceControlUpdate").await;
    assert_eq!(
        state.voice_sessions.get(&owner_id).map(|entry| *entry),
        Some(voice_channel_id)
    );

    state.shutdown.begin();

    let close_code = loop {
        let message = tokio::time::timeout(std::time::Duration::from_secs(5), ws.next())
            .await
            .expect("the server must close the websocket on shutdown")
            .expect("the websocket must end with a close frame")
            .expect("websocket read failed");
        if let WsMessage::Close(frame) = message {
            break frame.map(|frame| u16::from(frame.code));
        }
    };
    assert_eq!(close_code, Some(1012));
    assert_eq!(
        state
            .shutdown
            .wait_for_sockets(std::time::Duration::from_secs(5))
            .await,
        0,
        "the connection must finish its cleanup"
    );
    // The call survives the restart: the session and its claim stay for the client to rejoin.
    assert_eq!(
        state.voice_sessions.get(&owner_id).map(|entry| *entry),
        Some(voice_channel_id)
    );
    assert!(!state.sessions.contains_key(&owner_id));

    // A stopping server takes no new realtime connections.
    let mut request = format!("ws://{addr}/ws").into_client_request().unwrap();
    request.headers_mut().insert(
        "Sec-WebSocket-Protocol",
        HeaderValue::from_str(&format!(
            "voxpery.auth,{}",
            owner_auth.trim_start_matches("Bearer ")
        ))
        .unwrap(),
    );
    request
        .headers_mut()
        .insert("Origin", HeaderValue::from_static("http://localhost:5173"));
    match connect_async(request).await {
        Err(tokio_tungstenite::tungstenite::Error::Http(response)) => {
            assert_eq!(response.status(), 503);
        }
        other => panic!("expected a 503 handshake refusal, got {other:?}"),
    }

    voxpery_server::services::voice_revoke::clear_voice_claim(&state, owner_id, voice_channel_id)
        .await;
}

#[tokio::test]
async fn profile_updates_keep_what_another_request_saved_meanwhile() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (auth, user_id, _) = register_named_user(&mut app, "profilerace").await;

    // Another request holds the row. The update below has read the profile by the time it waits.
    let mut other_request = state.db.begin().await.unwrap();
    let holder: i32 =
        sqlx::query_scalar("SELECT pg_backend_pid() FROM users WHERE id = $1 FOR UPDATE")
            .bind(user_id)
            .fetch_one(&mut *other_request)
            .await
            .unwrap();
    let update = tokio::spawn({
        let (mut app, auth) = (app.clone(), auth.clone());
        async move {
            api_json(
                &mut app,
                "PATCH",
                "/api/auth/profile",
                &auth,
                Some(json!({ "status_text": "Drawing" })),
            )
            .await
        }
    });
    tokio::time::timeout(std::time::Duration::from_secs(10), async {
        loop {
            let waiting: bool = sqlx::query_scalar(
                "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid)))",
            )
            .bind(holder)
            .fetch_one(&state.db)
            .await
            .unwrap();
            if waiting {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("the update waits for the row");
    sqlx::query(
        "UPDATE users SET about_me = 'Saved meanwhile', dm_privacy = 'friends', avatar_url = 'https://example.com/new.png' WHERE id = $1",
    )
    .bind(user_id)
    .execute(&mut *other_request)
    .await
    .unwrap();
    other_request.commit().await.unwrap();

    let (status, profile) = update.await.unwrap();
    assert_eq!(status, StatusCode::OK, "{profile}");
    assert_eq!(profile["status_message"]["text"], "Drawing");
    assert_eq!(profile["about_me"], "Saved meanwhile");
    assert_eq!(profile["dm_privacy"], "friends");
    assert_eq!(profile["avatar_url"], "https://example.com/new.png");
}

#[tokio::test]
async fn status_messages_reach_friends_only_while_the_user_is_visible() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (alice_auth, alice_id, _) = register_named_user(&mut app, "smsgalice").await;
    let (bob_auth, bob_id, _) = register_named_user(&mut app, "smsgbob").await;
    befriend(&state, alice_id, bob_id).await;
    let friend_message = |friends: &serde_json::Value| friends[0]["status_message"].clone();

    for refused in [
        json!({ "status_text": "x".repeat(81) }),
        json!({ "status_text": "soon", "status_duration_secs": 5 }),
        json!({ "status_text": "later", "status_duration_secs": 8 * 24 * 60 * 60 }),
    ] {
        let (status, body) = api_json(
            &mut app,
            "PATCH",
            "/api/auth/profile",
            &alice_auth,
            Some(refused),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    }

    // Alice is not connected: the message is saved, but Bob does not see it.
    let (status, body) = api_json(
        &mut app,
        "PATCH",
        "/api/auth/profile",
        &alice_auth,
        Some(
            json!({ "status_text": " In a match,\nback at 21:00 ", "status_duration_secs": 1800 }),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["status_message"]["text"], "In a match, back at 21:00");
    assert!(body["status_message"]["expires_at"].is_string());
    let (_, friends) = api_json(&mut app, "GET", "/api/friends", &bob_auth, None).await;
    assert!(friend_message(&friends).is_null(), "{friends}");

    // Connecting shows it to him, in the event and in lists.
    let addr = spawn_ws_app(&state).await;
    let mut bob_ws = connect_ws(addr, &bob_auth).await;
    ws_barrier(&mut bob_ws).await;
    let mut alice_ws = connect_ws(addr, &alice_auth).await;
    ws_barrier(&mut alice_ws).await;
    let next_alice_event = async |bob_ws: &mut _, kind: &str| loop {
        let event = receive_ws_event(bob_ws, kind).await;
        let data = &event["data"];
        if data["user_id"] == json!(alice_id) || data["user"]["id"] == json!(alice_id) {
            return data.clone();
        }
    };
    let presence = next_alice_event(&mut bob_ws, "PresenceUpdate").await;
    assert_eq!(presence["status"], "online");
    assert_eq!(
        presence["status_message"]["text"],
        "In a match, back at 21:00"
    );
    let (_, friends) = api_json(&mut app, "GET", "/api/friends", &bob_auth, None).await;
    assert_eq!(
        friend_message(&friends)["text"],
        "In a match, back at 21:00"
    );

    // An invisible user looks exactly like an absent one, also while they change the message.
    let (status, _) = api_json(
        &mut app,
        "PATCH",
        "/api/auth/status",
        &alice_auth,
        Some(json!({ "status": "invisible" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let presence = next_alice_event(&mut bob_ws, "PresenceUpdate").await;
    assert_eq!(presence["status"], "offline");
    assert!(presence["status_message"].is_null());
    let (_, own) = api_json(
        &mut app,
        "PATCH",
        "/api/auth/profile",
        &alice_auth,
        Some(json!({ "status_text": "Hidden" })),
    )
    .await;
    assert_eq!(
        own["status_message"],
        json!({ "text": "Hidden", "expires_at": null })
    );
    let update = next_alice_event(&mut bob_ws, "UserUpdated").await;
    assert_eq!(update["user"]["status"], "offline");
    assert!(update["user"]["status_message"].is_null());
    let (_, friends) = api_json(&mut app, "GET", "/api/friends", &bob_auth, None).await;
    assert!(friend_message(&friends).is_null());

    let (_, _) = api_json(
        &mut app,
        "PATCH",
        "/api/auth/status",
        &alice_auth,
        Some(json!({ "status": "online" })),
    )
    .await;
    let presence = next_alice_event(&mut bob_ws, "PresenceUpdate").await;
    assert_eq!(presence["status_message"]["text"], "Hidden");

    // An ended message is gone everywhere, and its text is removed.
    sqlx::query("UPDATE users SET status_expires_at = NOW() - INTERVAL '1 second' WHERE id = $1")
        .bind(alice_id)
        .execute(&state.db)
        .await
        .unwrap();
    let (_, friends) = api_json(&mut app, "GET", "/api/friends", &bob_auth, None).await;
    assert!(friend_message(&friends).is_null());
    let (_, own) = api_json(&mut app, "GET", "/api/auth/me", &alice_auth, None).await;
    assert!(own["status_message"].is_null());
    voxpery_server::services::privacy::cleanup_expired_status_messages(&state.db)
        .await
        .unwrap();
    let text: Option<String> = sqlx::query_scalar("SELECT status_text FROM users WHERE id = $1")
        .bind(alice_id)
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(text, None);
}

#[tokio::test]
async fn unchanged_status_is_not_broadcast_and_status_changes_are_rate_limited() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (alice_auth, alice_id, _) = register_named_user(&mut app, "pstatusrate").await;
    let (bob_auth, bob_id, _) = register_named_user(&mut app, "pstatuswatch").await;
    befriend(&state, alice_id, bob_id).await;
    let addr = spawn_ws_app(&state).await;
    let mut bob_ws = connect_ws(addr, &bob_auth).await;
    ws_barrier(&mut bob_ws).await;
    let mut alice_ws = connect_ws(addr, &alice_auth).await;
    ws_barrier(&mut alice_ws).await;

    let set_status = |status: &'static str| json!({ "status": status });

    let (status, body) = api_json(
        &mut app,
        "PATCH",
        "/api/auth/status",
        &alice_auth,
        Some(set_status("dnd")),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    loop {
        let event = receive_ws_event(&mut bob_ws, "PresenceUpdate").await;
        if event["data"]["user_id"] == json!(alice_id) && event["data"]["status"] == "dnd" {
            break;
        }
    }

    // Sending the same status again changes nothing and tells nobody.
    let (status, body) = api_json(
        &mut app,
        "PATCH",
        "/api/auth/status",
        &alice_auth,
        Some(set_status("dnd")),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["status"], "dnd", "{body}");
    assert_no_ws_event_mentioning(
        &mut bob_ws,
        "PresenceUpdate",
        &alice_id.to_string(),
        std::time::Duration::from_millis(500),
    )
    .await;

    // Ten status requests a minute; the two above count, the eleventh is refused.
    for n in 0..8 {
        let next = if n % 2 == 0 { "online" } else { "dnd" };
        let (status, body) = api_json(
            &mut app,
            "PATCH",
            "/api/auth/status",
            &alice_auth,
            Some(set_status(next)),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "status {n}: {body}");
    }
    let (status, body) = api_json(
        &mut app,
        "PATCH",
        "/api/auth/status",
        &alice_auth,
        Some(set_status("online")),
    )
    .await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS, "{body}");
}

#[tokio::test]
async fn a_timeout_removes_the_member_from_voice_and_keeps_them_out_until_it_ends() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (owner_auth, _, _) = register_named_user(&mut app, "voicetimeoutowner").await;
    let (member_auth, member_id, _) = register_named_user(&mut app, "voicetimeoutmember").await;
    let (server_id, _, invite_code) =
        create_server_with_default_text_channel(&mut app, &state, &owner_auth, "Voice Timeout")
            .await;
    join_with_invite(&mut app, &member_auth, &invite_code).await;
    let voice_channel_id = voice_channel_of(&state, server_id).await;
    state.voice_sessions.insert(member_id, voice_channel_id);

    let (status, body) = api_json(
        &mut app,
        "POST",
        &format!("/api/servers/{server_id}/members/{member_id}/timeout"),
        &owner_auth,
        Some(json!({ "duration_minutes": 10, "reason": "voice spam" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(
        state.voice_sessions.get(&member_id).is_none(),
        "a timed-out member must leave voice"
    );

    let token_uri = format!("/api/webrtc/livekit-token?channel_id={voice_channel_id}");
    let (status, body) = api_json(&mut app, "GET", &token_uri, &member_auth, None).await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    assert!(
        body["error"]
            .as_str()
            .unwrap_or_default()
            .contains("timed out on this server"),
        "{body}"
    );

    let (status, body) = api_json(
        &mut app,
        "DELETE",
        &format!("/api/servers/{server_id}/members/{member_id}/timeout"),
        &owner_auth,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, body) = api_json(&mut app, "GET", &token_uri, &member_auth, None).await;
    assert_ne!(status, StatusCode::FORBIDDEN, "{body}");
}

#[tokio::test]
async fn typing_shows_the_name_after_a_rename_without_reconnecting() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (owner_auth, _, _) = register_named_user(&mut app, "typingowner").await;
    let (member_auth, member_id, _) = register_named_user(&mut app, "typingmember").await;
    let (_, channel_id, invite_code) =
        create_server_with_default_text_channel(&mut app, &state, &owner_auth, "typing names")
            .await;
    join_with_invite(&mut app, &member_auth, &invite_code).await;

    let addr = spawn_ws_app(&state).await;
    let mut owner_ws = connect_ws(addr, &owner_auth).await;
    ws_subscribe(&mut owner_ws, &[channel_id]).await;
    let mut member_ws = connect_ws(addr, &member_auth).await;
    ws_barrier(&mut member_ws).await;

    let new_name = format!("renamed_{}", Uuid::new_v4().as_u128() % 1_000_000);
    let (status, body) = api_json(
        &mut app,
        "PATCH",
        "/api/auth/profile",
        &member_auth,
        Some(json!({ "username": new_name })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "rename failed: {body}");

    ws_send(
        &mut member_ws,
        json!({ "type": "Typing", "data": { "channel_id": channel_id, "is_typing": true } }),
    )
    .await;
    let event = receive_ws_event(&mut owner_ws, "Typing").await;
    assert_eq!(event["data"]["user_id"], json!(member_id));
    assert_eq!(event["data"]["username"], json!(new_name));
}

/// Everything this session was told about viewers up to now, as `(type, watching)`.
async fn viewer_updates(session: &mut TestWs) -> Vec<(String, bool)> {
    ws_send(
        session,
        json!({ "type": "Ping", "data": { "sent_at_ms": 1 } }),
    )
    .await;
    let mut updates = Vec::new();
    loop {
        let message = session.next().await.unwrap().unwrap();
        let WsMessage::Text(text) = message else {
            continue;
        };
        let event: serde_json::Value = serde_json::from_str(&text).unwrap();
        match event["type"].as_str() {
            Some("Pong") => return updates,
            Some(kind @ ("ScreenShareViewerUpdate" | "CameraViewerUpdate")) => updates.push((
                kind.to_string(),
                event["data"]["watching"].as_bool().unwrap(),
            )),
            _ => {}
        }
    }
}

#[tokio::test]
async fn camera_viewers_are_kept_apart_from_screen_share_viewers() {
    if test_db_url().is_none() {
        eprintln!("Skipping: TEST_DATABASE_URL or DATABASE_URL not set");
        return;
    }
    let (mut app, state) = setup_app().await;
    let (owner_auth, owner_id, _) = register_named_user(&mut app, "camera_owner").await;
    let (viewer_auth, viewer_id, _) = register_named_user(&mut app, "camera_viewer").await;
    let (server_id, _, invite_code) =
        create_server_with_default_text_channel(&mut app, &state, &owner_auth, "Camera viewers")
            .await;
    join_with_invite(&mut app, &viewer_auth, &invite_code).await;
    let channel_id = voice_channel_of(&state, server_id).await;

    let addr = spawn_ws_app(&state).await;
    let mut owner = connect_ws(addr, &owner_auth).await;
    let mut viewer = connect_ws(addr, &viewer_auth).await;
    for session in [&mut owner, &mut viewer] {
        ws_send(
            session,
            json!({ "type": "JoinVoice", "data": { "channel_id": channel_id } }),
        )
        .await;
        receive_ws_event(session, "VoiceControlUpdate").await;
    }
    let publish = |camera_on: bool, screen_sharing: bool| {
        json!({ "type": "SetVoiceControl", "data": {
            "muted": false, "deafened": false, "screen_sharing": screen_sharing, "camera_on": camera_on
        }})
    };
    let watch = |kind: &str, watching: bool| json!({ "type": kind, "data": { "publisher_user_id": owner_id, "watching": watching } });
    let pair = (viewer_id, owner_id);

    // Nothing to watch yet.
    ws_send(&mut viewer, watch("SetCameraWatching", true)).await;
    ws_barrier(&mut viewer).await;
    assert!(!state.camera_viewers.contains_key(&pair));

    ws_send(&mut owner, publish(true, true)).await;
    ws_barrier(&mut owner).await;
    viewer_updates(&mut viewer).await;
    ws_send(&mut viewer, watch("SetCameraWatching", true)).await;
    let told = receive_ws_event(&mut owner, "CameraViewerUpdate").await;
    assert_eq!(told["data"]["viewer_id"], viewer_id.to_string());
    assert_eq!(told["data"]["publisher_id"], owner_id.to_string());
    assert!(state.camera_viewers.contains_key(&pair));
    assert!(!state.screen_share_viewers.contains_key(&pair));

    ws_send(&mut viewer, watch("SetScreenShareWatching", true)).await;
    receive_ws_event(&mut owner, "ScreenShareViewerUpdate").await;

    // The camera goes off, the share stays: only the camera loses its viewer.
    ws_send(&mut owner, publish(false, true)).await;
    let told = receive_ws_event(&mut viewer, "CameraViewerUpdate").await;
    assert_eq!(told["data"]["watching"], true);
    let told = receive_ws_event(&mut viewer, "CameraViewerUpdate").await;
    assert_eq!(told["data"]["watching"], false);
    assert!(!state.camera_viewers.contains_key(&pair));
    assert!(state.screen_share_viewers.contains_key(&pair));

    // Made small again by the viewer.
    ws_send(&mut owner, publish(true, true)).await;
    ws_barrier(&mut owner).await;
    viewer_updates(&mut owner).await;
    ws_send(&mut viewer, watch("SetCameraWatching", true)).await;
    ws_send(&mut viewer, watch("SetCameraWatching", false)).await;
    for watching in [true, false] {
        let told = receive_ws_event(&mut owner, "CameraViewerUpdate").await;
        assert_eq!(told["data"]["watching"], watching);
    }

    // Leaving the channel forgets both.
    ws_send(&mut viewer, watch("SetCameraWatching", true)).await;
    receive_ws_event(&mut owner, "CameraViewerUpdate").await;
    ws_send(&mut viewer, json!({ "type": "LeaveVoice", "data": null })).await;
    ws_barrier(&mut viewer).await;
    assert!(!state.camera_viewers.contains_key(&pair));
    assert!(!state.screen_share_viewers.contains_key(&pair));
}

#[tokio::test]
async fn a_new_connection_gets_its_first_heartbeat_at_once() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let suffix = Uuid::new_v4().simple().to_string();
    let (auth, _) = register_user(
        &mut app,
        &format!("beat-{suffix}@example.com"),
        &format!("beat_{}", &suffix[..10]),
        test_credential("default"),
    )
    .await;
    let ws_app = build_app(state.clone(), vec!["http://localhost:5173".to_string()]);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server_handle = tokio::spawn(async move {
        let _ = axum::serve(listener, ws_app).await;
    });

    // The client only starts watching for silence after the first heartbeat, so a connection that
    // drops within the first interval would go unnoticed without this one.
    let mut socket = connect_ws(addr, &auth).await;
    receive_ws_event(&mut socket, "Heartbeat").await;

    server_handle.abort();
}
