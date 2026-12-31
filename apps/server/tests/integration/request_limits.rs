//! Limits that keep one account or address from wearing out a server or other people's clients.
use super::*;
use axum::extract::ConnectInfo;
use std::net::SocketAddr;

async fn sign_in_from(
    app: &mut axum::Router,
    address: &str,
    identifier: &str,
    password: &str,
) -> StatusCode {
    let mut request = Request::builder()
        .method("POST")
        .uri("/api/auth/login")
        .header("content-type", "application/json")
        .body(Body::from(
            json!({ "identifier": identifier, "password": password }).to_string(),
        ))
        .unwrap();
    let peer: SocketAddr = format!("{address}:40000").parse().unwrap();
    request.extensions_mut().insert(ConnectInfo(peer));
    oneshot(app, request).await.0
}

/// An IPv4 address no other test run has used up.
fn fresh_address() -> String {
    let id = Uuid::new_v4().into_bytes();
    format!("10.{}.{}.{}", id[0], id[1], id[2])
}

#[tokio::test]
async fn wrong_passwords_from_elsewhere_do_not_lock_the_owner_out() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (_, user_id, password) = register_named_user(&mut app, "lockout").await;
    let username: String = sqlx::query_scalar("SELECT username FROM users WHERE id = $1")
        .bind(user_id)
        .fetch_one(&state.db)
        .await
        .unwrap();
    let (stranger, owner) = (fresh_address(), fresh_address());

    for _ in 0..state.login_failure_max_attempts {
        assert_eq!(
            sign_in_from(&mut app, &stranger, &username, "wrong-password").await,
            StatusCode::UNAUTHORIZED
        );
    }
    for _ in 0..3 {
        assert_eq!(
            sign_in_from(&mut app, &stranger, &username, password).await,
            StatusCode::TOO_MANY_REQUESTS,
            "the guessing address must wait"
        );
    }
    assert_eq!(
        sign_in_from(&mut app, &owner, &username, password).await,
        StatusCode::OK
    );
}

#[tokio::test]
async fn guessing_one_password_from_many_addresses_is_still_stopped() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (_, user_id, password) = register_named_user(&mut app, "spread").await;
    let username: String = sqlx::query_scalar("SELECT username FROM users WHERE id = $1")
        .bind(user_id)
        .fetch_one(&state.db)
        .await
        .unwrap();
    let mut refused = false;
    for _ in 0..12 {
        let address = fresh_address();
        for _ in 0..state.login_failure_max_attempts {
            refused |= sign_in_from(&mut app, &address, &username, "wrong-password").await
                == StatusCode::TOO_MANY_REQUESTS;
        }
    }
    assert!(refused, "failures from many addresses must add up");
    assert_eq!(
        sign_in_from(&mut app, &fresh_address(), &username, password).await,
        StatusCode::TOO_MANY_REQUESTS
    );
}

#[tokio::test]
async fn right_passwords_do_not_use_up_the_failures_of_an_address() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let mut accounts = Vec::new();
    for label in ["shared1", "shared2", "shared3"] {
        let (_, user_id, password) = register_named_user(&mut app, label).await;
        let username: String = sqlx::query_scalar("SELECT username FROM users WHERE id = $1")
            .bind(user_id)
            .fetch_one(&state.db)
            .await
            .unwrap();
        accounts.push((username, password));
    }
    let address = fresh_address();
    let limit = state.login_failure_ip_max_attempts;

    for attempt in 0..limit + 1 {
        let (username, password) = &accounts[attempt % accounts.len()];
        assert_eq!(
            sign_in_from(&mut app, &address, username, password).await,
            StatusCode::OK,
            "sign-in {attempt}"
        );
    }

    // Signing in between the guesses gives nobody a fresh set of them, and guesses sent together
    // are counted before the first one is answered.
    let guesser = app.clone();
    let guess = |index: usize| {
        let (mut app, address) = (guesser.clone(), address.clone());
        async move { sign_in_from(&mut app, &address, &format!("nobody-{index}"), "wrong").await }
    };
    let early = futures::future::join_all((0..limit / 2).map(guess)).await;
    assert!(early
        .iter()
        .all(|status| *status == StatusCode::UNAUTHORIZED));
    let (username, password) = &accounts[0];
    assert_eq!(
        sign_in_from(&mut app, &address, username, password).await,
        StatusCode::OK
    );
    let late = futures::future::join_all((limit..limit * 2).map(guess)).await;
    let accepted = late
        .iter()
        .filter(|status| **status == StatusCode::UNAUTHORIZED)
        .count();
    assert_eq!(accepted, limit - limit / 2);
    assert_eq!(
        sign_in_from(&mut app, &address, username, password).await,
        StatusCode::TOO_MANY_REQUESTS
    );
    assert_eq!(
        sign_in_from(&mut app, &fresh_address(), username, password).await,
        StatusCode::OK
    );
}

#[tokio::test]
async fn opening_conversations_that_exist_does_not_use_up_new_ones() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (alice, alice_id, _) = register_named_user(&mut app, "opener").await;
    let mut peers = Vec::new();
    for index in 0..6 {
        let (_, peer_id, _) = register_named_user(&mut app, &format!("peer{index}")).await;
        befriend(&state, alice_id, peer_id).await;
        peers.push(peer_id);
    }
    let mut open = async |peer: Uuid| {
        let path = format!("/api/dm/channels/{peer}");
        api_json(&mut app, "POST", &path, &alice, None).await.0
    };
    for peer in &peers[..5] {
        assert_eq!(open(*peer).await, StatusCode::OK);
    }
    for _ in 0..3 {
        for peer in &peers[..5] {
            assert_eq!(open(*peer).await, StatusCode::OK);
        }
    }
    assert_eq!(open(peers[5]).await, StatusCode::TOO_MANY_REQUESTS);
    let mut limited = false;
    for _ in 0..60 {
        limited |= open(peers[0]).await == StatusCode::TOO_MANY_REQUESTS;
    }
    assert!(limited, "opening has a limit of its own");
}

#[tokio::test]
async fn sign_ups_from_one_ipv6_network_share_a_limit() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, _) = setup_app().await;
    let network = Uuid::new_v4().into_bytes();
    let mut accepted = 0;
    let mut limited = 0;
    for host in 1..=12u16 {
        let suffix = Uuid::new_v4();
        let mut request = Request::builder()
            .method("POST")
            .uri("/api/auth/register")
            .header("content-type", "application/json")
            .body(Body::from(
                registration_body(
                    &format!("ipv6-{suffix}@example.com"),
                    &format!("ipv6_{}", suffix.as_u128() % 100_000_000),
                    test_credential("ipv6"),
                )
                .to_string(),
            ))
            .unwrap();
        let peer: SocketAddr = format!(
            "[2001:db8:{:x}:{:x}::{host:x}]:40000",
            u16::from_be_bytes([network[0], network[1]]),
            u16::from_be_bytes([network[2], network[3]]),
        )
        .parse()
        .unwrap();
        request.extensions_mut().insert(ConnectInfo(peer));
        match oneshot(&mut app, request).await.0 {
            StatusCode::OK => accepted += 1,
            StatusCode::TOO_MANY_REQUESTS => limited += 1,
            other => panic!("unexpected status {other}"),
        }
    }
    assert!(accepted > 0 && limited > 0, "{accepted} accepted");
}

#[tokio::test]
async fn only_a_member_can_leave_a_server() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (owner, _, _) = register_named_user(&mut app, "leaveowner").await;
    let (outsider, outsider_id, _) = register_named_user(&mut app, "leaveout").await;
    let (server_id, channel_id, _) =
        create_server_with_default_text_channel(&mut app, &state, &owner, "leave test").await;
    let addr = spawn_ws_app(&state).await;
    let mut socket = connect_ws(addr, &owner).await;
    ws_subscribe(&mut socket, &[channel_id]).await;

    let uri = format!("/api/servers/{server_id}/leave");
    let (status, _) = api_json(&mut app, "POST", &uri, &outsider, None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_no_ws_event_mentioning(
        &mut socket,
        "MemberLeft",
        &outsider_id.to_string(),
        std::time::Duration::from_millis(500),
    )
    .await;
}

#[tokio::test]
async fn role_colors_must_be_hex_colors() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (owner, _, _) = register_named_user(&mut app, "colorowner").await;
    let (server_id, _, _) =
        create_server_with_default_text_channel(&mut app, &state, &owner, "color test").await;
    let roles = format!("/api/servers/{server_id}/roles");
    let (status, role) = api_json(
        &mut app,
        "POST",
        &roles,
        &owner,
        Some(json!({ "name": "blue", "color": " #5865f2 " })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{role}");
    assert_eq!(role["color"], "#5865f2");
    let role_uri = format!("{roles}/{}", role["id"].as_str().unwrap());

    for color in [
        "url(//x.co/a)",
        "red",
        "#fff",
        "#12345g",
        "#é1234",
        "rgb(1, 2, 3) url(https://example.com/a)",
    ] {
        let (status, body) = api_json(
            &mut app,
            "POST",
            &roles,
            &owner,
            Some(json!({ "name": format!("bad {color}"), "color": color })),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{color}: {body}");
        let (status, body) = api_json(
            &mut app,
            "PATCH",
            &role_uri,
            &owner,
            Some(json!({ "color": color })),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{color}: {body}");
    }

    let (status, role) = api_json(
        &mut app,
        "PATCH",
        &role_uri,
        &owner,
        Some(json!({ "color": "" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{role}");
    assert!(role["color"].is_null());
}

/// Sends the request until it is refused and returns how many were accepted.
async fn accepted_until_limited(
    app: &mut axum::Router,
    method: &str,
    uri: &str,
    auth: &str,
    body: Option<serde_json::Value>,
    at_most: usize,
) -> usize {
    for sent in 0..at_most {
        let (status, _) = api_json(app, method, uri, auth, body.clone()).await;
        if status == StatusCode::TOO_MANY_REQUESTS {
            return sent;
        }
    }
    panic!("{method} {uri} was never limited");
}

#[tokio::test]
async fn changes_that_reach_other_people_are_limited_per_user() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (owner, owner_id, _) = register_named_user(&mut app, "limits").await;
    let (_, friend_one, _) = register_named_user(&mut app, "limitsone").await;
    let (_, friend_two, _) = register_named_user(&mut app, "limitstwo").await;
    let (server_id, channel_id, _) =
        create_server_with_default_text_channel(&mut app, &state, &owner, "limit test").await;
    befriend(&state, owner_id, friend_one).await;
    befriend(&state, owner_id, friend_two).await;
    let (status, group) = api_json(
        &mut app,
        "POST",
        "/api/dm/groups",
        &owner,
        Some(json!({ "member_ids": [friend_one, friend_two] })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{group}");
    let group_uri = format!("/api/dm/groups/{}", group["id"].as_str().unwrap());

    let renames = accepted_until_limited(
        &mut app,
        "PATCH",
        &group_uri,
        &owner,
        Some(json!({ "name": "again" })),
        40,
    )
    .await;
    assert!(renames >= 10, "ordinary use must fit: {renames}");
    let missing = Uuid::new_v4();
    accepted_until_limited(
        &mut app,
        "DELETE",
        &format!("/api/messages/{channel_id}/pins/{missing}"),
        &owner,
        None,
        60,
    )
    .await;
    accepted_until_limited(
        &mut app,
        "DELETE",
        &format!("/api/messages/item/{missing}"),
        &owner,
        None,
        100,
    )
    .await;

    // Server settings and channels share one budget; reading is not limited by it.
    let changes = accepted_until_limited(
        &mut app,
        "PATCH",
        &format!("/api/servers/{server_id}"),
        &owner,
        Some(json!({ "name": "limit test" })),
        200,
    )
    .await;
    assert!(changes >= 60, "setting up a server must fit: {changes}");
    let (status, _) = api_json(
        &mut app,
        "PATCH",
        &format!("/api/channels/{channel_id}"),
        &owner,
        Some(json!({ "name": "renamed" })),
    )
    .await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
    let (status, _) = api_json(
        &mut app,
        "GET",
        &format!("/api/servers/{server_id}"),
        &owner,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn server_rules_and_filters_are_capped_and_rule_edits_are_recorded() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (owner, _, _) = register_named_user(&mut app, "rulecap").await;
    let (server_id, _, invite_code) =
        create_server_with_default_text_channel(&mut app, &state, &owner, "rule caps").await;
    let rules_uri = format!("/api/servers/{server_id}/rules");
    let (status, rule) = api_json(
        &mut app,
        "POST",
        &rules_uri,
        &owner,
        Some(json!({ "rule_text": "Be kind" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{rule}");
    let (status, body) = api_json(
        &mut app,
        "PATCH",
        &format!("{rules_uri}/{}", rule["id"].as_str().unwrap()),
        &owner,
        Some(json!({ "rule_text": "Be very kind" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (_, log) = api_json(
        &mut app,
        "GET",
        &format!("/api/servers/{server_id}/audit-log?action=server_rule_update"),
        &owner,
        None,
    )
    .await;
    assert_eq!(log["entries"].as_array().unwrap().len(), 1, "{log}");
    assert!(!log.to_string().contains("very kind"), "{log}");

    // A server from before the cap: too many rules already.
    sqlx::query(
        r#"INSERT INTO server_rules (id, server_id, rule_text, position, created_at)
           SELECT uuid_generate_v4(), $1, 'rule ' || g, g, NOW() FROM generate_series(1, 80) AS g"#,
    )
    .bind(server_id)
    .execute(&state.db)
    .await
    .unwrap();
    let (status, body) = api_json(
        &mut app,
        "POST",
        &rules_uri,
        &owner,
        Some(json!({ "rule_text": "one more" })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let (_, shown) = api_json(
        &mut app,
        "GET",
        &format!("/api/servers/invite/{invite_code}/rules"),
        "",
        None,
    )
    .await;
    assert_eq!(shown.as_array().unwrap().len(), 50);

    sqlx::query(
        r#"INSERT INTO server_automod_rules (id, server_id, name, trigger_type, pattern)
           SELECT uuid_generate_v4(), $1, 'filter ' || g, 'blocked_keyword', 'word' || g
           FROM generate_series(1, 100) AS g"#,
    )
    .bind(server_id)
    .execute(&state.db)
    .await
    .unwrap();
    let (status, body) = api_json(
        &mut app,
        "POST",
        &format!("/api/servers/{server_id}/automod-rules"),
        &owner,
        Some(json!({ "name": "more", "trigger_type": "link_filter" })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
}

#[tokio::test]
async fn pins_and_edits_name_their_channel_in_the_audit_log() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (owner, _, _) = register_named_user(&mut app, "pinlog").await;
    let (server_id, channel_id, _) =
        create_server_with_default_text_channel(&mut app, &state, &owner, "pin log").await;
    let (status, message) = api_json(
        &mut app,
        "POST",
        &format!("/api/messages/{channel_id}"),
        &owner,
        Some(json!({ "content": "hello" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{message}");
    let message_id = message["id"].as_str().unwrap();
    for (method, uri, body) in [
        (
            "POST",
            format!("/api/messages/{channel_id}/pins"),
            Some(json!({ "message_id": message_id })),
        ),
        (
            "DELETE",
            format!("/api/messages/{channel_id}/pins/{message_id}"),
            None,
        ),
        (
            "PATCH",
            format!("/api/messages/item/{message_id}"),
            Some(json!({ "content": "hello again" })),
        ),
    ] {
        let (status, body) = api_json(&mut app, method, &uri, &owner, body).await;
        assert_eq!(status, StatusCode::OK, "{method} {uri}: {body}");
    }
    let (_, log) = api_json(
        &mut app,
        "GET",
        &format!("/api/servers/{server_id}/audit-log?channel_id={channel_id}"),
        &owner,
        None,
    )
    .await;
    let entries = log["entries"].as_array().unwrap();
    for action in ["message_pin", "message_unpin", "message_edit"] {
        let entry = entries
            .iter()
            .find(|entry| entry["action"] == action)
            .unwrap_or_else(|| panic!("no {action} entry: {log}"));
        assert_eq!(entry["channel_name"], "general", "{entry}");
    }
}
