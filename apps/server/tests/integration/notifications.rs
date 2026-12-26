use super::*;
use voxpery_server::services::web_push::{wanted_subscriptions, PushPayload};

async fn add_push_subscription(state: &AppState, user_id: Uuid) {
    sqlx::query(
        "INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES ($1, $2, 'k', 'a')",
    )
    .bind(user_id)
    .bind(format!("https://push.example/{user_id}"))
    .execute(&state.db)
    .await
    .unwrap();
}

/// Whether a push of this payload would reach the user's browser.
async fn push_wanted(state: &AppState, user_id: Uuid, payload: &PushPayload) -> bool {
    !wanted_subscriptions(&state.db, &[user_id], payload)
        .await
        .unwrap()
        .is_empty()
}

async fn put_mutes(
    app: &mut axum::Router,
    auth: &str,
    body: serde_json::Value,
) -> (StatusCode, serde_json::Value) {
    api_json(app, "PUT", "/api/notifications/mutes", auth, Some(body)).await
}

/// As if the time of every timed mute of the user had passed.
async fn end_timed_mutes(state: &AppState, user_id: Uuid) {
    sqlx::query(
        "UPDATE notification_mutes SET muted_until = NOW() - INTERVAL '1 second' WHERE user_id = $1 AND muted_until IS NOT NULL",
    )
    .bind(user_id)
    .execute(&state.db)
    .await
    .unwrap();
}

#[tokio::test]
async fn timed_mutes_end_by_themselves_and_cover_conversations() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (auth, user_id, password) = register_named_user(&mut app, "mutetimer").await;
    let (peer_auth, peer_id, _) = register_named_user(&mut app, "mutepeer").await;
    let (_, stranger_id, _) = register_named_user(&mut app, "mutestranger").await;
    let (server_id, channel_id, _) =
        create_server_with_default_text_channel(&mut app, &state, &auth, "Timed mutes").await;
    let (_, dm) = api_json(
        &mut app,
        "POST",
        &format!("/api/dm/channels/{peer_id}"),
        &auth,
        None,
    )
    .await;
    let dm_id = Uuid::parse_str(dm["id"].as_str().unwrap()).unwrap();
    let (_, foreign_dm) = api_json(
        &mut app,
        "POST",
        &format!("/api/dm/channels/{stranger_id}"),
        &peer_auth,
        None,
    )
    .await;
    add_push_subscription(&state, user_id).await;
    let mention = PushPayload::Mention {
        sender: "peer".into(),
        server_id,
        channel_id,
    };
    let message = PushPayload::Dm {
        sender: "peer".into(),
        channel_id: dm_id,
    };
    assert!(push_wanted(&state, user_id, &mention).await);
    assert!(push_wanted(&state, user_id, &message).await);

    // Another open session hears of the change; a conversation of others is ignored.
    let addr = spawn_ws_app(&state).await;
    let mut other_session = connect_ws(addr, &auth).await;
    ws_barrier(&mut other_session).await;
    let (status, choices) = put_mutes(
        &mut app,
        &auth,
        json!({
            "server_ids": [server_id],
            "dm_channel_ids": [dm_id, foreign_dm["id"]],
            "muted": true,
            "minutes": 60
        }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{choices}");
    assert_eq!(choices["muted_server_ids"], json!([server_id]));
    assert_eq!(choices["muted_dm_channel_ids"], json!([dm_id]));
    let left = choices["mute_seconds_left"][dm_id.to_string()]
        .as_i64()
        .unwrap();
    assert!((3590..=3600).contains(&left), "{left}");
    let event = receive_ws_event(&mut other_session, "NotificationChoicesUpdated").await;
    assert_eq!(
        event["data"]["choices"]["muted_dm_channel_ids"],
        json!([dm_id])
    );
    assert!(!push_wanted(&state, user_id, &mention).await);
    assert!(!push_wanted(&state, user_id, &message).await);

    // The export names the conversation instead of its id.
    let req = Request::builder()
        .method("POST")
        .uri("/api/auth/data-export")
        .header("Authorization", &auth)
        .header("content-type", "application/json")
        .body(Body::from(json!({ "password": password }).to_string()))
        .unwrap();
    let (status, body) = oneshot(&mut app, req).await;
    assert_eq!(status, StatusCode::OK, "{}", String::from_utf8_lossy(&body));
    let mut manifest = String::new();
    zip::ZipArchive::new(Cursor::new(body.to_vec()))
        .unwrap()
        .by_name("voxpery-data-export.json")
        .unwrap()
        .read_to_string(&mut manifest)
        .unwrap();
    let manifest: serde_json::Value = serde_json::from_str(&manifest).unwrap();
    let muted = manifest["notifications"]["muted"].as_array().unwrap();
    assert_eq!(muted.len(), 2, "{muted:?}");
    assert_eq!(muted[0]["server"], "Timed mutes");
    assert_eq!(muted[1]["conversation_with"], dm["peer_username"]);
    assert!(muted[1]["muted_until"].is_string());

    // When the time is over nothing has to be done for notifications to return.
    end_timed_mutes(&state, user_id).await;
    assert!(push_wanted(&state, user_id, &mention).await);
    assert!(push_wanted(&state, user_id, &message).await);
    let (_, current) = api_json(&mut app, "GET", "/api/notifications/state", &auth, None).await;
    assert_eq!(current["muted_server_ids"], json!([]));
    assert_eq!(current["muted_dm_channel_ids"], json!([]));

    // Muting again replaces the time, also with "until I turn it back on".
    for minutes in [json!(60), json!(null)] {
        let (_, choices) = put_mutes(
            &mut app,
            &auth,
            json!({ "channel_ids": [channel_id], "muted": true, "minutes": minutes }),
        )
        .await;
        assert_eq!(choices["muted_channel_ids"], json!([channel_id]));
        assert_eq!(
            choices["mute_seconds_left"][channel_id.to_string()].is_null(),
            minutes.is_null()
        );
    }
    for minutes in [0, -5, 24 * 60 + 1] {
        let (status, _) = put_mutes(
            &mut app,
            &auth,
            json!({ "channel_ids": [channel_id], "muted": true, "minutes": minutes }),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{minutes}");
    }
}

#[tokio::test]
async fn each_server_keeps_its_own_notification_level() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (auth, user_id, _) = register_named_user(&mut app, "levelowner").await;
    let (stranger_auth, _, _) = register_named_user(&mut app, "levelstranger").await;
    let (quiet, quiet_channel, _) =
        create_server_with_default_text_channel(&mut app, &state, &auth, "Quiet").await;
    let (loud, loud_channel, _) =
        create_server_with_default_text_channel(&mut app, &state, &auth, "Loud").await;
    add_push_subscription(&state, user_id).await;

    let uri = |server: Uuid| format!("/api/notifications/servers/{server}/level");
    for (server, level) in [(quiet, "none"), (loud, "all")] {
        let (status, body) = api_json(
            &mut app,
            "PUT",
            &uri(server),
            &auth,
            Some(json!({ "level": level })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["server_levels"][server.to_string()], level);
    }
    let mention = |server_id, channel_id| PushPayload::Mention {
        sender: "peer".into(),
        server_id,
        channel_id,
    };
    assert!(!push_wanted(&state, user_id, &mention(quiet, quiet_channel)).await);
    assert!(push_wanted(&state, user_id, &mention(loud, loud_channel)).await);

    // Back to the setting of the device.
    let (status, body) = api_json(
        &mut app,
        "PUT",
        &uri(quiet),
        &auth,
        Some(json!({ "level": null })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["server_levels"], json!({ loud.to_string(): "all" }));
    assert!(push_wanted(&state, user_id, &mention(quiet, quiet_channel)).await);

    let (status, _) = api_json(
        &mut app,
        "PUT",
        &uri(quiet),
        &stranger_auth,
        Some(json!({ "level": "all" })),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = api_json(
        &mut app,
        "PUT",
        &uri(quiet),
        &auth,
        Some(json!({ "level": "loudest" })),
    )
    .await;
    assert!(status.is_client_error());
}

#[tokio::test]
async fn a_whole_server_is_marked_read_at_once() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (owner_auth, _, _) = register_named_user(&mut app, "readallowner").await;
    let (member_auth, member_id, _) = register_named_user(&mut app, "readallmember").await;
    let (stranger_auth, _, _) = register_named_user(&mut app, "readallstranger").await;
    let (server_id, first, _) =
        create_server_with_default_text_channel(&mut app, &state, &owner_auth, "Read all").await;
    sqlx::query("INSERT INTO server_members (server_id, user_id) VALUES ($1, $2)")
        .bind(server_id)
        .bind(member_id)
        .execute(&state.db)
        .await
        .unwrap();
    let mut channels = vec![first];
    // A voice channel has a chat of its own.
    for (name, channel_type) in [("lounge", "voice"), ("hidden", "text")] {
        let (_, channel) = api_json(
            &mut app,
            "POST",
            "/api/channels",
            &owner_auth,
            Some(json!({ "server_id": server_id, "name": name, "channel_type": channel_type })),
        )
        .await;
        channels.push(Uuid::parse_str(channel["id"].as_str().unwrap()).unwrap());
    }
    let hidden = channels[2];
    let everyone = everyone_role_id(&state, server_id).await;
    put_channel_override_row(&state, hidden, everyone, 0, 1).await;
    for channel in &channels {
        let (status, body) = api_json(
            &mut app,
            "POST",
            &format!("/api/messages/{channel}"),
            &owner_auth,
            Some(json!({ "content": "news" })),
        )
        .await;
        assert!(status.is_success(), "{body}");
    }

    let (_, before) = api_json(
        &mut app,
        "GET",
        "/api/notifications/state",
        &member_auth,
        None,
    )
    .await;
    assert_eq!(before["channels"].as_array().unwrap().len(), 2, "{before}");

    let addr = spawn_ws_app(&state).await;
    let mut other_session = connect_ws(addr, &member_auth).await;
    ws_barrier(&mut other_session).await;
    let uri = format!("/api/notifications/servers/{server_id}/read");
    let (status, body) = api_json(&mut app, "POST", &uri, &member_auth, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let mut read: Vec<String> = serde_json::from_value(body["channel_ids"].clone()).unwrap();
    read.sort();
    let mut expected = vec![channels[0].to_string(), channels[1].to_string()];
    expected.sort();
    assert_eq!(read, expected, "a hidden channel is not mentioned");
    let mut heard = Vec::new();
    for _ in 0..2 {
        let event = receive_ws_event(&mut other_session, "ChannelRead").await;
        heard.push(event["data"]["channel_id"].as_str().unwrap().to_string());
    }
    heard.sort();
    assert_eq!(heard, expected);

    let (_, current) = api_json(
        &mut app,
        "GET",
        "/api/notifications/state",
        &member_auth,
        None,
    )
    .await;
    assert_eq!(current["channels"], json!([]));
    // Nothing is left to move the second time.
    let (_, body) = api_json(&mut app, "POST", &uri, &member_auth, None).await;
    assert_eq!(body["channel_ids"], json!([]));

    let (status, _) = api_json(&mut app, "POST", &uri, &stranger_auth, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}
