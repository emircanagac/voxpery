use super::*;
use voxpery_server::services::permissions::Permissions;

/// A server with its owner, a plain member and an outsider who owns another server.
struct ModeratedServer {
    owner: String,
    member: String,
    member_id: Uuid,
    outsider: String,
    outsider_server: Uuid,
    server_id: Uuid,
    channel_id: Uuid,
    invite_code: String,
}

async fn moderated_server(app: &mut axum::Router, state: &AppState) -> ModeratedServer {
    let (owner, _, _) = register_named_user(app, "modown").await;
    let (member, member_id, _) = register_named_user(app, "modmem").await;
    let (outsider, _, _) = register_named_user(app, "modout").await;
    let (server_id, channel_id, invite_code) =
        create_server_with_default_text_channel(app, state, &owner, "Moderated").await;
    let (outsider_server, _, _) =
        create_server_with_default_text_channel(app, state, &outsider, "Elsewhere").await;
    join_with_invite(app, &member, &invite_code).await;
    ModeratedServer {
        owner,
        member,
        member_id,
        outsider,
        outsider_server,
        server_id,
        channel_id,
        invite_code,
    }
}

async fn send(
    app: &mut axum::Router,
    auth: &str,
    channel_id: Uuid,
    content: &str,
) -> (StatusCode, serde_json::Value) {
    api_json(
        app,
        "POST",
        &format!("/api/messages/{channel_id}"),
        auth,
        Some(json!({ "content": content })),
    )
    .await
}

async fn audit_count(state: &AppState, server_id: Uuid, action: &str) -> i64 {
    sqlx::query_scalar("SELECT COUNT(*) FROM audit_log WHERE server_id = $1 AND action = $2")
        .bind(server_id)
        .bind(action)
        .fetch_one(&state.db)
        .await
        .unwrap()
}

#[tokio::test]
async fn automod_blocks_new_and_edited_messages_until_the_rule_is_off() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let server = moderated_server(&mut app, &state).await;
    let rules_uri = format!("/api/servers/{}/automod-rules", server.server_id);

    let (status, rule) = api_json(
        &mut app,
        "POST",
        &rules_uri,
        &server.owner,
        Some(json!({ "name": "No spoilers", "trigger_type": "blocked_keyword", "pattern": "spoiler" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "rule create failed: {rule}");
    let rule_uri = format!("{rules_uri}/{}", rule["id"].as_str().unwrap());

    let (status, body) = send(
        &mut app,
        &server.member,
        server.channel_id,
        "a SPOILER here",
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    assert!(body.to_string().contains("No spoilers"), "{body}");

    let (status, message) = send(&mut app, &server.member, server.channel_id, "harmless").await;
    assert_eq!(status, StatusCode::OK, "{message}");
    let message_uri = format!("/api/messages/item/{}", message["id"].as_str().unwrap());
    let (status, body) = api_json(
        &mut app,
        "PATCH",
        &message_uri,
        &server.member,
        Some(json!({ "content": "now a spoiler" })),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::FORBIDDEN,
        "an edit must not get around the rule: {body}"
    );
    let stored: Vec<String> =
        sqlx::query_scalar("SELECT content FROM messages WHERE channel_id = $1")
            .bind(server.channel_id)
            .fetch_all(&state.db)
            .await
            .unwrap();
    assert_eq!(stored, ["harmless"]);
    assert_eq!(
        audit_count(&state, server.server_id, "automod_message_block").await,
        2
    );

    // An exempt channel, then a disabled rule, then a deleted rule let the word through.
    for change in [
        json!({ "exempt_channel_ids": [server.channel_id] }),
        json!({ "exempt_channel_ids": [], "enabled": false }),
    ] {
        let (status, body) =
            api_json(&mut app, "PATCH", &rule_uri, &server.owner, Some(change)).await;
        assert_eq!(status, StatusCode::OK, "rule update failed: {body}");
        assert_eq!(body["pattern"], "spoiler", "other fields stay as they were");
        let (status, body) = send(&mut app, &server.member, server.channel_id, "spoiler").await;
        assert_eq!(status, StatusCode::OK, "{body}");
    }
    let (status, _) = api_json(
        &mut app,
        "PATCH",
        &rule_uri,
        &server.owner,
        Some(json!({ "enabled": true })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = send(&mut app, &server.member, server.channel_id, "spoiler").await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = api_json(&mut app, "DELETE", &rule_uri, &server.owner, None).await;
    assert_eq!(status, StatusCode::OK);
    let (status, body) = send(&mut app, &server.member, server.channel_id, "spoiler").await;
    assert_eq!(status, StatusCode::OK, "{body}");
}

#[tokio::test]
async fn automod_rules_are_validated_and_only_for_moderators_of_that_server() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let server = moderated_server(&mut app, &state).await;
    let rules_uri = format!("/api/servers/{}/automod-rules", server.server_id);
    let valid = json!({ "name": "Links", "trigger_type": "link_filter" });

    for invalid in [
        json!({ "name": " ", "trigger_type": "link_filter" }),
        json!({ "name": "Unknown", "trigger_type": "everything" }),
        json!({ "name": "Empty", "trigger_type": "blocked_keyword" }),
        json!({ "name": "Limit", "trigger_type": "mention_spam", "mention_limit": 1 }),
    ] {
        let (status, body) = api_json(
            &mut app,
            "POST",
            &rules_uri,
            &server.owner,
            Some(invalid.clone()),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{invalid}: {body}");
    }

    let (status, rule) = api_json(
        &mut app,
        "POST",
        &rules_uri,
        &server.owner,
        Some(valid.clone()),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{rule}");
    let rule_id = rule["id"].as_str().unwrap();
    let rule_uri = format!("{rules_uri}/{rule_id}");

    for auth in [&server.member, &server.outsider] {
        for (method, uri, body) in [
            ("GET", &rules_uri, None),
            ("POST", &rules_uri, Some(valid.clone())),
            ("PATCH", &rule_uri, Some(json!({ "enabled": false }))),
            ("DELETE", &rule_uri, None),
        ] {
            let (status, body) = api_json(&mut app, method, uri, auth, body).await;
            assert_eq!(status, StatusCode::FORBIDDEN, "{method} {uri}: {body}");
        }
    }
    // Owning another server gives no reach into this one's rules.
    let borrowed = format!(
        "/api/servers/{}/automod-rules/{rule_id}",
        server.outsider_server
    );
    let (status, _) = api_json(&mut app, "DELETE", &borrowed, &server.outsider, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    grant_role_with_permissions(
        &state,
        server.server_id,
        server.member_id,
        "Message keeper",
        5,
        Permissions::MANAGE_MESSAGES.bits(),
    )
    .await;
    let (status, rules) = api_json(&mut app, "GET", &rules_uri, &server.member, None).await;
    assert_eq!(status, StatusCode::OK, "{rules}");
    assert_eq!(rules.as_array().unwrap().len(), 1);
    assert_eq!(rules[0]["id"], rule_id);
    assert_eq!(rules[0]["enabled"], true);
}

#[tokio::test]
async fn a_ban_is_listed_and_lifting_it_lets_the_member_return() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let server = moderated_server(&mut app, &state).await;
    let (watcher, _, _) = register_named_user(&mut app, "modwatch").await;
    join_with_invite(&mut app, &watcher, &server.invite_code).await;
    let bans_uri = format!("/api/servers/{}/bans", server.server_id);
    let ban_uri = format!("{bans_uri}/{}", server.member_id);
    let join_body = json!({ "invite_code": server.invite_code });

    let (status, body) = api_json(
        &mut app,
        "POST",
        &format!(
            "/api/servers/{}/members/{}/ban",
            server.server_id, server.member_id
        ),
        &server.owner,
        Some(json!({ "reason": "raiding" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "ban failed: {body}");
    let (status, _) = api_json(
        &mut app,
        "POST",
        "/api/servers/join",
        &server.member,
        Some(join_body.clone()),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let (status, bans) = api_json(&mut app, "GET", &bans_uri, &server.owner, None).await;
    assert_eq!(status, StatusCode::OK, "{bans}");
    assert_eq!(bans.as_array().unwrap().len(), 1);
    assert_eq!(bans[0]["user_id"], json!(server.member_id));
    assert_eq!(bans[0]["reason"], "raiding");

    for (method, uri) in [("GET", &bans_uri), ("DELETE", &ban_uri)] {
        let (status, body) = api_json(&mut app, method, uri, &watcher, None).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{method}: {body}");
    }

    let (status, body) = api_json(&mut app, "DELETE", &ban_uri, &server.owner, None).await;
    assert_eq!(status, StatusCode::OK, "unban failed: {body}");
    assert_eq!(
        audit_count(&state, server.server_id, "member_unban").await,
        1
    );
    let (status, _) = api_json(&mut app, "DELETE", &ban_uri, &server.owner, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (_, bans) = api_json(&mut app, "GET", &bans_uri, &server.owner, None).await;
    assert_eq!(bans, json!([]));
    join_with_invite(&mut app, &server.member, &server.invite_code).await;
}

#[tokio::test]
async fn a_message_deleted_by_a_moderator_is_in_the_audit_log_without_its_text() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let server = moderated_server(&mut app, &state).await;
    let (_, own) = send(&mut app, &server.member, server.channel_id, "my own words").await;
    let (_, reported) = send(&mut app, &server.member, server.channel_id, "rude words").await;

    let reports_uri = format!("/api/servers/{}/reports", server.server_id);
    let (status, body) = api_json(
        &mut app,
        "POST",
        &format!("{reports_uri}/message"),
        &server.owner,
        Some(json!({ "message_id": reported["id"], "reason": "spam" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "report failed: {body}");

    for (auth, message) in [(&server.member, &own), (&server.owner, &reported)] {
        let uri = format!("/api/messages/item/{}", message["id"].as_str().unwrap());
        let (status, body) = api_json(&mut app, "DELETE", &uri, auth, None).await;
        assert_eq!(status, StatusCode::OK, "{body}");
    }

    let audit_uri = format!(
        "/api/servers/{}/audit-log?action=message_delete",
        server.server_id
    );
    let (status, page) = api_json(&mut app, "GET", &audit_uri, &server.owner, None).await;
    assert_eq!(status, StatusCode::OK, "{page}");
    let entries = page["entries"].as_array().unwrap();
    assert_eq!(
        entries.len(),
        1,
        "deleting your own message is not recorded: {page}"
    );
    assert_eq!(entries[0]["resource_id"], json!(server.member_id));
    assert_eq!(entries[0]["channel_id"], json!(server.channel_id));
    assert!(entries[0]["channel_name"].is_string(), "{page}");
    assert!(!page.to_string().contains("rude words"), "{page}");

    // The report still says that it was about a message.
    let (_, reports) = api_json(&mut app, "GET", &reports_uri, &server.owner, None).await;
    assert_eq!(reports[0]["message_id"], serde_json::Value::Null);
    assert_eq!(reports[0]["about_message"], true);
}

#[tokio::test]
async fn text_limits_count_characters_not_bytes() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let server = moderated_server(&mut app, &state).await;
    let base = format!("/api/servers/{}", server.server_id);
    let automod = |name: usize, word: usize| json!({ "name": "ş".repeat(name), "trigger_type": "blocked_keyword", "pattern": "ğ".repeat(word) });
    let cases = [
        (
            "POST",
            format!("{base}/roles"),
            json!({ "name": "ş".repeat(64), "permissions": 0 }),
            true,
        ),
        (
            "POST",
            format!("{base}/roles"),
            json!({ "name": "ş".repeat(65), "permissions": 0 }),
            false,
        ),
        (
            "PATCH",
            base.clone(),
            json!({ "description": "ş".repeat(500) }),
            true,
        ),
        (
            "PATCH",
            base.clone(),
            json!({ "description": "ş".repeat(501) }),
            false,
        ),
        (
            "POST",
            "/api/servers".to_string(),
            json!({ "name": "Uzun", "description": "ş".repeat(501) }),
            false,
        ),
        (
            "POST",
            format!("{base}/automod-rules"),
            automod(80, 128),
            true,
        ),
        (
            "POST",
            format!("{base}/automod-rules"),
            automod(81, 2),
            false,
        ),
        (
            "POST",
            format!("{base}/automod-rules"),
            automod(80, 1),
            false,
        ),
        (
            "POST",
            format!("{base}/rules"),
            json!({ "rule_text": "ş".repeat(1000) }),
            true,
        ),
        (
            "POST",
            format!("{base}/rules"),
            json!({ "rule_text": "ş".repeat(1001) }),
            false,
        ),
    ];
    for (method, uri, body, accepted) in cases {
        let (status, answer) =
            api_json(&mut app, method, &uri, &server.owner, Some(body.clone())).await;
        assert_eq!(
            status.is_success(),
            accepted,
            "{method} {uri} {body}: {answer}"
        );
        if !accepted {
            assert_eq!(status, StatusCode::BAD_REQUEST, "{answer}");
        }
    }
}

#[tokio::test]
async fn reports_are_resolved_once_seen_by_a_moderator_of_that_server() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let server = moderated_server(&mut app, &state).await;
    let (reporter, _, _) = register_named_user(&mut app, "modrep").await;
    join_with_invite(&mut app, &reporter, &server.invite_code).await;
    let reports_uri = format!("/api/servers/{}/reports", server.server_id);
    let report = json!({ "reported_user_id": server.member_id, "reason": "spam" });

    let (status, body) = api_json(
        &mut app,
        "POST",
        &format!("{reports_uri}/user"),
        &reporter,
        Some(report),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "report failed: {body}");
    let (status, reports) = api_json(&mut app, "GET", &reports_uri, &server.owner, None).await;
    assert_eq!(status, StatusCode::OK, "{reports}");
    assert_eq!(reports[0]["status"], "open");
    let report_id = reports[0]["id"].as_str().unwrap().to_string();
    let resolve_uri = format!("{reports_uri}/{report_id}/resolve");

    let (status, _) = api_json(&mut app, "POST", &resolve_uri, &server.member, None).await;
    assert_eq!(
        status,
        StatusCode::FORBIDDEN,
        "the reported member cannot close it"
    );
    let borrowed = format!(
        "/api/servers/{}/reports/{report_id}/resolve",
        server.outsider_server
    );
    let (status, _) = api_json(&mut app, "POST", &borrowed, &server.outsider, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let (status, body) = api_json(&mut app, "POST", &resolve_uri, &server.owner, None).await;
    assert_eq!(status, StatusCode::OK, "resolve failed: {body}");
    let (_, reports) = api_json(&mut app, "GET", &reports_uri, &server.owner, None).await;
    assert_eq!(reports[0]["id"], json!(report_id));
    assert_eq!(reports[0]["status"], "resolved");
    assert!(reports[0]["resolved_by_username"].is_string());
    assert_eq!(
        audit_count(&state, server.server_id, "report_resolve").await,
        1
    );
}

#[tokio::test]
async fn invite_spam_is_stopped_and_shown_to_moderators_as_one_raid_event() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let server = moderated_server(&mut app, &state).await;
    let events_uri = format!("/api/servers/{}/raid-events", server.server_id);

    let mut statuses = Vec::new();
    for attempt in 0..4 {
        let content = format!("join https://example.com/invite/abc{attempt}");
        statuses.push(
            send(&mut app, &server.member, server.channel_id, &content)
                .await
                .0,
        );
    }
    assert_eq!(
        statuses,
        [
            StatusCode::OK,
            StatusCode::OK,
            StatusCode::TOO_MANY_REQUESTS,
            StatusCode::TOO_MANY_REQUESTS,
        ]
    );

    let (status, _) = api_json(&mut app, "GET", &events_uri, &server.member, None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, events) = api_json(&mut app, "GET", &events_uri, &server.owner, None).await;
    assert_eq!(status, StatusCode::OK, "{events}");
    let spikes: Vec<_> = events
        .as_array()
        .unwrap()
        .iter()
        .filter(|event| event["event_type"] == "invite_spike")
        .collect();
    assert_eq!(spikes.len(), 1, "{events}");
    assert_eq!(spikes[0]["user_id"], json!(server.member_id));
    assert_eq!(spikes[0]["channel_id"], json!(server.channel_id));
}

#[tokio::test]
async fn the_timeout_list_shows_only_running_timeouts_to_moderators() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let server = moderated_server(&mut app, &state).await;
    let list_uri = format!("/api/servers/{}/timeouts", server.server_id);

    let (status, body) = api_json(
        &mut app,
        "POST",
        &format!(
            "/api/servers/{}/members/{}/timeout",
            server.server_id, server.member_id
        ),
        &server.owner,
        Some(json!({ "duration_minutes": 5, "reason": "cool down" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "timeout failed: {body}");

    let (status, _) = api_json(&mut app, "GET", &list_uri, &server.member, None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, timeouts) = api_json(&mut app, "GET", &list_uri, &server.owner, None).await;
    assert_eq!(status, StatusCode::OK, "{timeouts}");
    assert_eq!(timeouts.as_array().unwrap().len(), 1);
    assert_eq!(timeouts[0]["user_id"], json!(server.member_id));
    assert_eq!(timeouts[0]["reason"], "cool down");

    sqlx::query(
        "UPDATE server_member_timeouts SET timed_out_until = NOW() - INTERVAL '1 second' WHERE server_id = $1",
    )
    .bind(server.server_id)
    .execute(&state.db)
    .await
    .unwrap();
    let (_, timeouts) = api_json(&mut app, "GET", &list_uri, &server.owner, None).await;
    assert_eq!(timeouts, json!([]));
}

#[tokio::test]
async fn server_rules_change_only_by_managers_of_that_server() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let server = moderated_server(&mut app, &state).await;
    let rules_uri = format!("/api/servers/{}/rules", server.server_id);

    let (status, rule) = api_json(
        &mut app,
        "POST",
        &rules_uri,
        &server.owner,
        Some(json!({ "rule_text": "Be kind" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{rule}");
    let rule_id = rule["id"].as_str().unwrap();
    let rule_uri = format!("{rules_uri}/{rule_id}");
    let edit = json!({ "rule_text": "Be very kind" });
    for (method, body) in [("PATCH", Some(edit.clone())), ("DELETE", None)] {
        let (status, _) = api_json(&mut app, method, &rule_uri, &server.member, body.clone()).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{method}");
        let borrowed = format!("/api/servers/{}/rules/{rule_id}", server.outsider_server);
        let (status, _) = api_json(&mut app, method, &borrowed, &server.outsider, body).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{method}");
    }

    let (status, body) = api_json(&mut app, "PATCH", &rule_uri, &server.owner, Some(edit)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (_, rules) = api_json(&mut app, "GET", &rules_uri, &server.member, None).await;
    assert_eq!(rules[0]["rule_text"], "Be very kind", "{rules}");
    let (status, _) = api_json(&mut app, "DELETE", &rule_uri, &server.owner, None).await;
    assert_eq!(status, StatusCode::OK);
    let (_, rules) = api_json(&mut app, "GET", &rules_uri, &server.member, None).await;
    assert_eq!(rules, json!([]));
}
