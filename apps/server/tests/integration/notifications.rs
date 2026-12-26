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
    !wanted_subscriptions(&state.db, Uuid::new_v4(), &[user_id], payload)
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
    // Both were muted at the same moment, so either can come first.
    assert!(muted.iter().any(|mute| mute["server"] == "Timed mutes"));
    let conversation = muted
        .iter()
        .find(|mute| mute["conversation_with"] == dm["peer_username"])
        .unwrap();
    assert!(conversation["muted_until"].is_string());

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

/// The joins this session was told of, up to now.
async fn joins_told(session: &mut TestWs) -> Vec<serde_json::Value> {
    // Told in the background, right after the join.
    tokio::time::sleep(std::time::Duration::from_millis(250)).await;
    ws_send(
        session,
        json!({ "type": "Ping", "data": { "sent_at_ms": 1 } }),
    )
    .await;
    let mut told = Vec::new();
    loop {
        let message = session.next().await.unwrap().unwrap();
        let WsMessage::Text(text) = message else {
            continue;
        };
        let event: serde_json::Value = serde_json::from_str(&text).unwrap();
        match event["type"].as_str() {
            Some("Pong") => return told,
            Some("VoiceChannelJoined") => told.push(event["data"].clone()),
            _ => {}
        }
    }
}

/// What the session is told of the next join, however long that takes on a busy machine.
async fn next_join(session: &mut TestWs) -> serde_json::Value {
    receive_ws_event(session, "VoiceChannelJoined").await["data"].clone()
}

async fn enter_voice(session: &mut TestWs, channel_id: Uuid) {
    ws_send(
        session,
        json!({ "type": "JoinVoice", "data": { "channel_id": channel_id } }),
    )
    .await;
}

async fn leave_voice(session: &mut TestWs) {
    ws_send(session, json!({ "type": "LeaveVoice", "data": null })).await;
    ws_barrier(session).await;
}

/// As if everybody who left voice did so long ago.
async fn forget_departures(state: &AppState) {
    let mut conn = state.redis.connection().await.unwrap();
    let keys: Vec<String> = redis::cmd("KEYS")
        .arg("voice:left:*")
        .query_async(&mut conn)
        .await
        .unwrap();
    for key in keys {
        let _: () = redis::cmd("DEL")
            .arg(key)
            .query_async(&mut conn)
            .await
            .unwrap();
    }
}

#[tokio::test]
async fn a_member_hears_of_joins_in_the_voice_channels_they_chose() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (owner_auth, owner_id, _) = register_named_user(&mut app, "joinowner").await;
    let (auth, user_id, _) = register_named_user(&mut app, "joinlistener").await;
    let (third_auth, third_id, _) = register_named_user(&mut app, "jointhird").await;
    let (server_id, text_channel_id, invite_code) =
        create_server_with_default_text_channel(&mut app, &state, &owner_auth, "Join notices")
            .await;
    for member in [&auth, &third_auth] {
        let (status, _) = api_json(
            &mut app,
            "POST",
            "/api/servers/join",
            member,
            Some(json!({ "invite_code": invite_code })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
    }
    let voice_id: Uuid = sqlx::query_scalar(
        "INSERT INTO channels (server_id, name, channel_type, position) VALUES ($1, 'Gaming', 'voice', 5) RETURNING id",
    )
    .bind(server_id)
    .fetch_one(&state.db)
    .await
    .unwrap();
    let joins_path = |channel_id: Uuid| format!("/api/notifications/channels/{channel_id}/joins");

    // Off by default, only for voice channels, and only for those who can see them.
    let (stranger_auth, _, _) = register_named_user(&mut app, "joinstranger").await;
    let (status, _) = api_json(
        &mut app,
        "PUT",
        &joins_path(voice_id),
        &stranger_auth,
        Some(json!({ "notify": true })),
    )
    .await;
    assert!(status == StatusCode::FORBIDDEN || status == StatusCode::NOT_FOUND);
    let (status, _) = api_json(
        &mut app,
        "PUT",
        &joins_path(text_channel_id),
        &auth,
        Some(json!({ "notify": true })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let addr = spawn_ws_app(&state).await;
    let mut listener = connect_ws(addr, &auth).await;
    let mut owner = connect_ws(addr, &owner_auth).await;
    let mut third = connect_ws(addr, &third_auth).await;
    enter_voice(&mut owner, voice_id).await;
    assert!(joins_told(&mut listener).await.is_empty());
    leave_voice(&mut owner).await;
    forget_departures(&state).await;

    let (status, choices) = api_json(
        &mut app,
        "PUT",
        &joins_path(voice_id),
        &auth,
        Some(json!({ "notify": true })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{choices}");
    assert_eq!(choices["voice_join_channel_ids"], json!([voice_id]));

    enter_voice(&mut owner, voice_id).await;
    let told = next_join(&mut listener).await;
    assert_eq!(told["channel_name"], "Gaming");
    assert_eq!(told["server_name"], "Join notices");
    assert_eq!(told["people"][0]["user_id"], json!(owner_id));
    assert!(joins_told(&mut listener).await.is_empty(), "told once");
    assert!(joins_told(&mut third).await.is_empty());

    // A second one: the newcomer comes first.
    enter_voice(&mut third, voice_id).await;
    let told = next_join(&mut listener).await;
    assert_eq!(told["people"][0]["user_id"], json!(third_id));
    assert_eq!(told["people"].as_array().unwrap().len(), 2);

    // Out and back again, as after a dropped connection, is no arrival.
    leave_voice(&mut owner).await;
    enter_voice(&mut owner, voice_id).await;
    assert!(joins_told(&mut listener).await.is_empty());
    leave_voice(&mut owner).await;

    // Each reason to stay quiet, and its end.
    let quiet = [
        (
            "UPDATE users SET status = 'dnd' WHERE id = $1",
            "UPDATE users SET status = 'online' WHERE id = $1",
            user_id,
        ),
        (
            "UPDATE users SET status = 'invisible' WHERE id = $1",
            "UPDATE users SET status = 'online' WHERE id = $1",
            owner_id,
        ),
        (
            "INSERT INTO notification_mutes (user_id, server_id) SELECT $1, server_id FROM server_members WHERE user_id = $1",
            "DELETE FROM notification_mutes WHERE user_id = $1",
            user_id,
        ),
        (
            "INSERT INTO notification_mutes (user_id, channel_id) SELECT $1, channel_id FROM voice_join_watches WHERE user_id = $1",
            "DELETE FROM notification_mutes WHERE user_id = $1",
            user_id,
        ),
        (
            "INSERT INTO user_blocks (blocker_id, blocked_id) SELECT $1, s.owner_id FROM voice_join_watches w JOIN channels c ON c.id = w.channel_id JOIN servers s ON s.id = c.server_id WHERE w.user_id = $1",
            "DELETE FROM user_blocks WHERE blocker_id = $1",
            user_id,
        ),
        // `@everyone` may no longer see the channel; the owner still can.
        (
            "INSERT INTO channel_role_overrides (channel_id, role_id, allow, deny) SELECT w.channel_id, r.id, 0, 1 FROM voice_join_watches w JOIN channels c ON c.id = w.channel_id JOIN server_roles r ON r.server_id = c.server_id AND LOWER(r.name) = 'everyone' WHERE w.user_id = $1",
            "DELETE FROM channel_role_overrides o USING voice_join_watches w WHERE o.channel_id = w.channel_id AND w.user_id = $1",
            user_id,
        ),
    ];
    for (start, end, subject) in quiet {
        forget_departures(&state).await;
        let changed = sqlx::query(start)
            .bind(subject)
            .execute(&state.db)
            .await
            .unwrap();
        assert!(changed.rows_affected() > 0, "{start}");
        enter_voice(&mut owner, voice_id).await;
        assert!(joins_told(&mut listener).await.is_empty(), "{start}");
        leave_voice(&mut owner).await;
        sqlx::query(end)
            .bind(subject)
            .execute(&state.db)
            .await
            .unwrap();
    }

    // Nor while the listener is in voice themselves.
    forget_departures(&state).await;
    enter_voice(&mut listener, voice_id).await;
    ws_barrier(&mut listener).await;
    enter_voice(&mut owner, voice_id).await;
    assert!(joins_told(&mut listener).await.is_empty());
    leave_voice(&mut listener).await;
    leave_voice(&mut owner).await;

    // With no window open it can go out as a push, whatever the level of the server.
    add_push_subscription(&state, user_id).await;
    let push = PushPayload::VoiceJoin {
        sender: "owner".into(),
        others: 0,
        channel: "Gaming".into(),
        server: "Join notices".into(),
        server_id,
        channel_id: voice_id,
    };
    sqlx::query("INSERT INTO server_notification_levels (user_id, server_id, level) VALUES ($1, $2, 'none')")
        .bind(user_id)
        .bind(server_id)
        .execute(&state.db)
        .await
        .unwrap();
    assert!(push_wanted(&state, user_id, &push).await);

    let (status, choices) = api_json(
        &mut app,
        "PUT",
        &joins_path(voice_id),
        &auth,
        Some(json!({ "notify": false })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{choices}");
    forget_departures(&state).await;
    enter_voice(&mut owner, voice_id).await;
    assert!(joins_told(&mut listener).await.is_empty());
}
