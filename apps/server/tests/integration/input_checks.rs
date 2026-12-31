//! Input a client never sends on its own: refused with a clear answer, never with a server error.
use super::*;

async fn channel_with_message(
    app: &mut axum::Router,
    state: &Arc<AppState>,
    label: &str,
) -> (String, Uuid, Uuid, String) {
    let (owner, _, _) = register_named_user(app, label).await;
    let (server_id, channel_id, _) =
        create_server_with_default_text_channel(app, state, &owner, label).await;
    let message = send_text(app, &owner, channel_id, "hello").await;
    (owner, server_id, channel_id, message)
}

async fn send_text(app: &mut axum::Router, auth: &str, channel_id: Uuid, text: &str) -> String {
    let path = format!("/api/messages/{channel_id}");
    let (status, message) =
        api_json(app, "POST", &path, auth, Some(json!({ "content": text }))).await;
    assert_eq!(status, StatusCode::OK, "{message}");
    message["id"].as_str().unwrap().to_string()
}

#[tokio::test]
async fn text_with_a_nul_character_is_refused_everywhere() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (owner, server_id, channel_id, message) =
        channel_with_message(&mut app, &state, "nul").await;
    let nul = "a\0b";
    for (method, uri, body) in [
        (
            "POST",
            "/api/auth/login".to_string(),
            Some(json!({ "identifier": nul, "password": "password" })),
        ),
        ("GET", "/api/servers/invite/ab%00cd".into(), None),
        ("GET", format!("/api/messages/{channel_id}?q=%00"), None),
        (
            "POST",
            format!("/api/messages/{channel_id}"),
            Some(json!({ "content": nul })),
        ),
        (
            "PATCH",
            format!("/api/messages/item/{message}"),
            Some(json!({ "content": nul })),
        ),
        (
            "PATCH",
            format!("/api/servers/{server_id}"),
            Some(json!({ "name": nul })),
        ),
        (
            "POST",
            "/api/friends/requests".into(),
            Some(json!({ "username": nul })),
        ),
    ] {
        let auth = if uri.contains("/auth/") || uri.contains("/invite/") {
            ""
        } else {
            owner.as_str()
        };
        let (status, answer) = api_json(&mut app, method, &uri, auth, body).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{method} {uri}: {answer}");
        assert_eq!(
            answer["error"],
            "The text contains a character that cannot be used. Remove it and try again.",
            "{method} {uri}"
        );
    }
    let form = Request::builder()
        .method("POST")
        .uri("/api/auth/google/registration")
        .header("content-type", "application/x-www-form-urlencoded")
        .body(Body::from("csrf_token=a%00b"))
        .unwrap();
    assert_eq!(
        oneshot(&mut app, form).await.0,
        StatusCode::BAD_REQUEST,
        "forms too"
    );

    // Somebody who writes about the character may.
    let id = send_text(&mut app, &owner, channel_id, r"write \u0000 or %00").await;
    let stored: String = sqlx::query_scalar("SELECT content FROM messages WHERE id = $1")
        .bind(id.parse::<Uuid>().unwrap())
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert_eq!(stored, r"write \u0000 or %00");
}

#[tokio::test]
async fn reactions_are_emoji_and_older_text_can_still_be_removed() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (owner, owner_id, _) = register_named_user(&mut app, "react").await;
    let (_, peer_id, _) = register_named_user(&mut app, "reactpeer").await;
    let (_, channel_id, _) =
        create_server_with_default_text_channel(&mut app, &state, &owner, "react").await;
    let message = send_text(&mut app, &owner, channel_id, "hello").await;
    befriend(&state, owner_id, peer_id).await;
    let (_, dm) = api_json(
        &mut app,
        "POST",
        &format!("/api/dm/channels/{peer_id}"),
        &owner,
        None,
    )
    .await;
    let (status, dm_message) = api_json(
        &mut app,
        "POST",
        &format!("/api/dm/messages/{}", dm["id"].as_str().unwrap()),
        &owner,
        Some(json!({ "content": "hello" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{dm_message}");
    let dm_message = dm_message["id"].as_str().unwrap().to_string();

    for (uri, id, table) in [
        (
            format!("/api/messages/item/{message}/reactions"),
            &message,
            "message_reactions",
        ),
        (
            format!("/api/dm/messages/item/{dm_message}/reactions"),
            &dm_message,
            "dm_message_reactions",
        ),
    ] {
        for (emoji, expected) in [
            ("👩🏽‍💻", StatusCode::OK),
            ("🇹🇷", StatusCode::OK),
            ("SALAK", StatusCode::BAD_REQUEST),
            ("\u{200b}", StatusCode::BAD_REQUEST),
        ] {
            let body = Some(json!({ "emoji": emoji }));
            let (status, answer) = api_json(&mut app, "POST", &uri, &owner, body).await;
            assert_eq!(status, expected, "{uri} {emoji:?}: {answer}");
        }
        sqlx::query(AssertSqlSafe(format!(
            "INSERT INTO {table} (message_id, user_id, emoji) VALUES ($1, $2, 'SALAK')"
        )))
        .bind(id.parse::<Uuid>().unwrap())
        .bind(owner_id)
        .execute(&state.db)
        .await
        .unwrap();
        let old = format!("{uri}?emoji=SALAK");
        let (status, answer) = api_json(&mut app, "DELETE", &old, &owner, None).await;
        assert_eq!(status, StatusCode::OK, "{answer}");
        assert!(!answer.to_string().contains("SALAK"), "{answer}");
    }
}

#[tokio::test]
async fn reserved_names_cannot_be_taken_but_stay_with_those_who_have_them() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let refusal = "This username is reserved. Choose another one.";
    let (status, answer) = api_json(
        &mut app,
        "POST",
        "/api/auth/register",
        "",
        Some(registration_body(
            &format!("reserved-{}@example.com", Uuid::new_v4()),
            "Everyone",
            test_credential("reserved"),
        )),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{answer}");
    assert_eq!(answer["error"], refusal);

    let (user, user_id, _) = register_named_user(&mut app, "reserved").await;
    let check = "/api/auth/check-username?username=System";
    let (_, answer) = api_json(&mut app, "GET", check, &user, None).await;
    assert_eq!(answer["available"], false);
    let (status, answer) = api_json(
        &mut app,
        "PATCH",
        "/api/auth/profile",
        &user,
        Some(json!({ "username": "System" })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{answer}");
    assert_eq!(answer["error"], refusal);

    // As if the account had taken the name before it was reserved.
    sqlx::query("UPDATE users SET username = left('old' || md5(id::text), 32) WHERE lower(username) = 'system'")
        .execute(&state.db)
        .await
        .unwrap();
    sqlx::query("UPDATE users SET username = 'system' WHERE id = $1")
        .bind(user_id)
        .execute(&state.db)
        .await
        .unwrap();
    let (_, answer) = api_json(&mut app, "GET", check, &user, None).await;
    assert_eq!(answer["available"], true);
    let (status, answer) = api_json(
        &mut app,
        "PATCH",
        "/api/auth/profile",
        &user,
        Some(json!({ "username": "System", "about_me": "still here" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    assert_eq!(answer["username"], "System");
    sqlx::query("UPDATE users SET username = left('old' || md5(id::text), 32) WHERE id = $1")
        .bind(user_id)
        .execute(&state.db)
        .await
        .unwrap();
}

#[tokio::test]
async fn file_names_show_their_real_ending_and_mislabelled_pictures_arrive() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (owner, _, _) = register_named_user(&mut app, "names").await;
    let (_, channel_id, _) =
        create_server_with_default_text_channel(&mut app, &state, &owner, "names").await;
    let mut shown = async |upload: Uuid| {
        let message = send_with_attachment(&mut app, &owner, channel_id, upload).await;
        let path = format!("/api/messages/{channel_id}");
        let (_, list) = api_json(&mut app, "GET", &path, &owner, None).await;
        let messages = list.as_array().or(list["messages"].as_array()).unwrap();
        messages
            .iter()
            .find(|entry| entry["id"] == message.as_str())
            .unwrap()["attachments"][0]
            .clone()
    };
    let (mut uploader, auth) = (setup_app().await.0, owner.clone());
    let new = upload_text_file(&mut uploader, &auth, "foto\u{202e}gpj.txt", b"one").await;
    assert_eq!(shown(new).await["name"], "fotogpj.txt");

    let old = upload_text_file(&mut uploader, &auth, "old.txt", b"two").await;
    sqlx::query("UPDATE uploaded_attachments SET original_name = $2 WHERE id = $1")
        .bind(old)
        .bind("foto\u{202e}gpj.txt")
        .execute(&state.db)
        .await
        .unwrap();
    assert_eq!(shown(old).await["name"], "fotogpj.txt", "sent earlier");

    let mut jpeg = Vec::new();
    image::DynamicImage::new_rgb8(2, 2)
        .write_to(&mut Cursor::new(&mut jpeg), image::ImageFormat::Jpeg)
        .unwrap();
    let picture = upload_file(&mut uploader, &auth, "foto.webp", "image/webp", &jpeg).await;
    let picture = shown(picture).await;
    assert_eq!(picture["type"], "image/jpeg");
    assert_eq!(picture["name"], "foto.webp");
}

#[tokio::test]
async fn automod_exemptions_belong_to_the_server_and_deleted_ones_do_not_block_edits() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (owner, server_id, channel_id, _) = channel_with_message(&mut app, &state, "exempt").await;
    let (_, elsewhere, _) =
        create_server_with_default_text_channel(&mut app, &state, &owner, "elsewhere").await;
    let everyone = everyone_role_id(&state, server_id).await;
    let rules = format!("/api/servers/{server_id}/automod-rules");
    let rule = |channels: Vec<Uuid>, roles: Vec<Uuid>| {
        json!({
            "name": "links",
            "trigger_type": "link_filter",
            "exempt_channel_ids": channels,
            "exempt_role_ids": roles,
        })
    };
    for body in [
        rule(vec![elsewhere], vec![]),
        rule(vec![channel_id, Uuid::new_v4()], vec![]),
        rule(vec![], vec![Uuid::new_v4()]),
    ] {
        let (status, answer) = api_json(&mut app, "POST", &rules, &owner, Some(body)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{answer}");
    }
    let body = rule(vec![channel_id], vec![everyone]);
    let (status, created) = api_json(&mut app, "POST", &rules, &owner, Some(body)).await;
    assert_eq!(status, StatusCode::OK, "{created}");
    let path = format!("{rules}/{}", created["id"].as_str().unwrap());

    // The channel is deleted afterwards; the client may still send its id back.
    let gone = Uuid::new_v4();
    sqlx::query("UPDATE server_automod_rules SET exempt_channel_ids = $2 WHERE server_id = $1")
        .bind(server_id)
        .bind(vec![channel_id, gone])
        .execute(&state.db)
        .await
        .unwrap();
    let body = json!({ "exempt_channel_ids": [elsewhere] });
    let (status, answer) = api_json(&mut app, "PATCH", &path, &owner, Some(body)).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{answer}");
    let body = json!({ "name": "no links", "exempt_channel_ids": [gone, channel_id] });
    let (status, edited) = api_json(&mut app, "PATCH", &path, &owner, Some(body)).await;
    assert_eq!(status, StatusCode::OK, "{edited}");
    assert_eq!(edited["exempt_channel_ids"], json!([channel_id]));
    assert_eq!(edited["exempt_role_ids"], json!([everyone]));
}

#[tokio::test]
async fn requests_at_the_same_moment_get_a_clear_answer() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (owner, owner_id, _) = register_named_user(&mut app, "race").await;
    let (_, peer_id, _) = register_named_user(&mut app, "racepeer").await;
    befriend(&state, owner_id, peer_id).await;
    let (server_id, channel_id, _) =
        create_server_with_default_text_channel(&mut app, &state, &owner, "race").await;
    let send = |method: &'static str, uri: String, body: Option<serde_json::Value>| {
        let (mut app, owner) = (app.clone(), owner.clone());
        async move { api_json(&mut app, method, &uri, &owner, body).await }
    };

    for round in 0..3 {
        let body = json!({ "server_id": server_id, "name": format!("same-{round}") });
        let answers = futures::future::join_all(
            (0..4).map(|_| send("POST", "/api/channels".into(), Some(body.clone()))),
        )
        .await;
        let created = answers.iter().filter(|(status, _)| status.is_success());
        assert_eq!(created.count(), 1, "{answers:?}");
        for (status, answer) in answers.iter().filter(|(status, _)| !status.is_success()) {
            assert_eq!(*status, StatusCode::BAD_REQUEST, "{answer}");
            assert!(
                answer.to_string().contains("already exists"),
                "says why: {answer}"
            );
        }
    }

    let (_, dm) = send("POST", format!("/api/dm/channels/{peer_id}"), None).await;
    for (list, item) in [
        (format!("/api/messages/{channel_id}"), "/api/messages/item/"),
        (
            format!("/api/dm/messages/{}", dm["id"].as_str().unwrap()),
            "/api/dm/messages/item/",
        ),
    ] {
        for round in 0..3 {
            let text = json!({ "content": format!("message {round}") });
            let (_, message) = send("POST", list.clone(), Some(text)).await;
            let uri = format!("{item}{}", message["id"].as_str().unwrap());
            let edit = Some(json!({ "content": format!("edited {round}") }));
            let (edited, deleted) = futures::join!(
                send("PATCH", uri.clone(), edit),
                send("DELETE", uri.clone(), None)
            );
            assert_eq!(deleted.0, StatusCode::OK, "{}", deleted.1);
            assert!(
                matches!(edited.0, StatusCode::OK | StatusCode::NOT_FOUND),
                "{}: {}",
                edited.0,
                edited.1
            );
        }

        // A pin refers to the message, so it waits for the deletion instead of failing on it.
        for round in 0..4 {
            let text = json!({ "content": format!("pinned {round}") });
            let (_, message) = send("POST", list.clone(), Some(text)).await;
            let pin = Some(json!({ "message_id": message["id"] }));
            let (deleted, pinned) = futures::join!(
                send(
                    "DELETE",
                    format!("{item}{}", message["id"].as_str().unwrap()),
                    None
                ),
                send("POST", format!("{list}/pins"), pin)
            );
            assert_eq!(deleted.0, StatusCode::OK, "{}", deleted.1);
            assert!(
                matches!(pinned.0, StatusCode::OK | StatusCode::NOT_FOUND),
                "{}: {}",
                pinned.0,
                pinned.1
            );
        }
    }

    sqlx::query("INSERT INTO server_members (server_id, user_id) VALUES ($1, $2)")
        .bind(server_id)
        .bind(peer_id)
        .execute(&state.db)
        .await
        .unwrap();
    for round in 0..4 {
        let roles = format!("/api/servers/{server_id}/roles");
        let role = json!({ "name": format!("Role {round}"), "permissions": 0 });
        let (status, role) = send("POST", roles.clone(), Some(role)).await;
        assert_eq!(status, StatusCode::OK, "{role}");
        let role_id = role["id"].as_str().unwrap();
        let (deleted, given) = futures::join!(
            send("DELETE", format!("{roles}/{role_id}"), None),
            send(
                "PUT",
                format!("/api/servers/{server_id}/members/{peer_id}/roles"),
                Some(json!({ "role_ids": [role_id] }))
            )
        );
        assert_eq!(deleted.0, StatusCode::OK, "{}", deleted.1);
        assert!(
            matches!(given.0, StatusCode::OK | StatusCode::BAD_REQUEST),
            "{}: {}",
            given.0,
            given.1
        );
    }
}
