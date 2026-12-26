//! Handing a server over to another member.
use super::*;

struct Fixture {
    app: axum::Router,
    state: Arc<AppState>,
    server_id: Uuid,
    owner: (String, Uuid, &'static str),
    member: (String, Uuid, &'static str),
}

/// A server with its owner and one regular member.
async fn fixture() -> Option<Fixture> {
    if test_db_url().is_none() {
        eprintln!("SKIP: DATABASE_URL not set");
        return None;
    }
    let (mut app, state) = setup_app().await;
    let owner = register_named_user(&mut app, "giver").await;
    let member = register_named_user(&mut app, "taker").await;
    let (status, server) = api_json(
        &mut app,
        "POST",
        "/api/servers",
        &owner.0,
        Some(json!({ "name": "Handover" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{server}");
    join_with_invite(&mut app, &member.0, server["invite_code"].as_str().unwrap()).await;
    Some(Fixture {
        server_id: server["id"].as_str().unwrap().parse().unwrap(),
        app,
        state,
        owner,
        member,
    })
}

impl Fixture {
    fn uri(&self, rest: &str) -> String {
        format!("/api/servers/{}{rest}", self.server_id)
    }

    async fn offer(&mut self) -> (StatusCode, serde_json::Value) {
        let uri = self.uri("/ownership-transfer");
        api_json(
            &mut self.app,
            "POST",
            &uri,
            &self.owner.0,
            Some(json!({ "user_id": self.member.1, "password": self.owner.2 })),
        )
        .await
    }

    async fn accept(&mut self) -> (StatusCode, serde_json::Value) {
        let uri = self.uri("/ownership-transfer/accept");
        api_json(&mut self.app, "POST", &uri, &self.member.0, None).await
    }

    async fn owner_id(&self) -> Uuid {
        sqlx::query_scalar("SELECT owner_id FROM servers WHERE id = $1")
            .bind(self.server_id)
            .fetch_one(&self.state.db)
            .await
            .unwrap()
    }

    async fn open_offers(&self) -> i64 {
        sqlx::query_scalar("SELECT COUNT(*) FROM server_ownership_transfers WHERE server_id = $1")
            .bind(self.server_id)
            .fetch_one(&self.state.db)
            .await
            .unwrap()
    }
}

#[tokio::test]
async fn a_member_takes_the_server_over_and_the_former_owner_can_leave() {
    let Some(mut f) = fixture().await else { return };
    sqlx::query(
        r#"INSERT INTO server_member_timeouts (server_id, user_id, timeout_by, timed_out_until)
           VALUES ($1, $2, $3, NOW() + INTERVAL '1 hour')"#,
    )
    .bind(f.server_id)
    .bind(f.member.1)
    .bind(f.owner.1)
    .execute(&f.state.db)
    .await
    .unwrap();

    let (status, transfer) = f.offer().await;
    assert_eq!(status, StatusCode::OK, "{transfer}");
    assert_eq!(transfer["to_user_id"], json!(f.member.1));
    assert_eq!(
        f.owner_id().await,
        f.owner.1,
        "an offer alone changes nothing"
    );
    let (_, offers) = api_json(
        &mut f.app,
        "GET",
        "/api/servers/ownership-offers",
        &f.member.0,
        None,
    )
    .await;
    assert_eq!(offers[0]["server_id"], json!(f.server_id));
    assert_eq!(offers[0]["from_user_id"], json!(f.owner.1));
    let (status, _) = f.offer().await;
    assert_eq!(status, StatusCode::CONFLICT, "one open offer at a time");

    let (status, body) = f.accept().await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(f.owner_id().await, f.member.1);
    assert_eq!(f.open_offers().await, 0);
    let timeouts: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM server_member_timeouts WHERE server_id = $1")
            .bind(f.server_id)
            .fetch_one(&f.state.db)
            .await
            .unwrap();
    assert_eq!(timeouts, 0, "an owner cannot stay timed out");

    let (uri, former, new) = (f.uri(""), f.owner.0.clone(), f.member.0.clone());
    let rename = Some(json!({ "name": "Renamed" }));
    let (status, _) = api_json(&mut f.app, "PATCH", &uri, &former, rename.clone()).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = api_json(&mut f.app, "PATCH", &uri, &new, rename).await;
    assert_eq!(status, StatusCode::OK);
    let leave = f.uri("/leave");
    let (status, _) = api_json(&mut f.app, "POST", &leave, &new, None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = api_json(&mut f.app, "POST", &leave, &former, None).await;
    assert_eq!(status, StatusCode::OK);

    let actions = sqlx::query_scalar::<_, String>(
        "SELECT action FROM audit_log WHERE server_id = $1 AND action LIKE 'ownership%' ORDER BY at",
    )
    .bind(f.server_id)
    .fetch_all(&f.state.db)
    .await
    .unwrap();
    assert_eq!(actions, ["ownership_offer", "ownership_transfer"]);
}

#[tokio::test]
async fn only_the_owner_offers_and_confirms_and_only_to_a_member() {
    let Some(mut f) = fixture().await else { return };
    let (outsider, outsider_id, outsider_password) =
        register_named_user(&mut f.app, "outsider").await;
    let uri = f.uri("/ownership-transfer");
    let (owner, member) = (f.owner.clone(), f.member.clone());

    for (auth, user_id, password, expected) in [
        (&member.0, member.1, Some(member.2), StatusCode::FORBIDDEN),
        (
            &outsider,
            outsider_id,
            Some(outsider_password),
            StatusCode::FORBIDDEN,
        ),
        (
            &owner.0,
            member.1,
            Some("not-the-password"),
            StatusCode::FORBIDDEN,
        ),
        (&owner.0, member.1, None, StatusCode::BAD_REQUEST),
        (&owner.0, owner.1, Some(owner.2), StatusCode::BAD_REQUEST),
        (&owner.0, outsider_id, Some(owner.2), StatusCode::NOT_FOUND),
    ] {
        let (status, body) = api_json(
            &mut f.app,
            "POST",
            &uri,
            auth,
            Some(json!({ "user_id": user_id, "password": password })),
        )
        .await;
        assert_eq!(status, expected, "{body}");
    }
    assert_eq!(f.open_offers().await, 0);

    // An account without a password needs a recent sign-in instead; this session is new.
    sqlx::query("UPDATE users SET password_hash = 'oauth', google_id = $2 WHERE id = $1")
        .bind(owner.1)
        .bind(Uuid::new_v4().to_string())
        .execute(&f.state.db)
        .await
        .unwrap();
    let (status, body) = api_json(
        &mut f.app,
        "POST",
        &uri,
        &owner.0,
        Some(json!({ "user_id": member.1 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");

    // Nobody but the member can accept, decline or read it.
    let accept = f.uri("/ownership-transfer/accept");
    for auth in [&owner.0, &outsider] {
        let (status, _) = api_json(&mut f.app, "POST", &accept, auth, None).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }
    let (status, _) = api_json(&mut f.app, "DELETE", &uri, &outsider, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = api_json(&mut f.app, "GET", &uri, &member.0, None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(f.owner_id().await, owner.1);
}

#[tokio::test]
async fn a_closed_offer_can_no_longer_be_accepted() {
    let Some(mut f) = fixture().await else { return };
    let uri = f.uri("/ownership-transfer");
    let (owner, member) = (f.owner.clone(), f.member.clone());

    // Withdrawn by the owner, then declined by the member.
    for closer in [&owner.0, &member.0] {
        assert_eq!(f.offer().await.0, StatusCode::OK);
        let (status, _) = api_json(&mut f.app, "DELETE", &uri, closer, None).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(f.accept().await.0, StatusCode::NOT_FOUND);
    }

    assert_eq!(f.offer().await.0, StatusCode::OK);
    sqlx::query("UPDATE server_ownership_transfers SET expires_at = NOW() WHERE server_id = $1")
        .bind(f.server_id)
        .execute(&f.state.db)
        .await
        .unwrap();
    assert_eq!(f.accept().await.0, StatusCode::NOT_FOUND);
    let (_, open) = api_json(&mut f.app, "GET", &uri, &owner.0, None).await;
    assert_eq!(open, json!(null));

    // An expired offer does not block a new one, and leaving closes that one.
    assert_eq!(f.offer().await.0, StatusCode::OK);
    let kick = f.uri(&format!("/members/{}", member.1));
    let (status, body) = api_json(&mut f.app, "DELETE", &kick, &owner.0, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(f.open_offers().await, 0);
    assert_eq!(f.accept().await.0, StatusCode::NOT_FOUND);
    assert_eq!(f.owner_id().await, owner.1);
}

/// Accepting at the same moment as leaving, being kicked or deleting an account: the server always
/// ends up with an owner who is still a member.
#[tokio::test]
async fn accepting_races_with_leaving_kicking_and_account_deletion() {
    let Some(_) = test_db_url() else { return };
    for case in ["leave", "kick", "member_deletes", "owner_deletes"] {
        for _ in 0..3 {
            let mut f = fixture().await.unwrap();
            assert_eq!(f.offer().await.0, StatusCode::OK);
            let (method, uri, auth, body) = match case {
                "leave" => ("POST", f.uri("/leave"), &f.member.0, None),
                "kick" => (
                    "DELETE",
                    f.uri(&format!("/members/{}", f.member.1)),
                    &f.owner.0,
                    None,
                ),
                "member_deletes" => (
                    "DELETE",
                    "/api/auth/account".to_string(),
                    &f.member.0,
                    Some(json!({ "confirm": "DELETE", "password": f.member.2 })),
                ),
                _ => (
                    "DELETE",
                    "/api/auth/account".to_string(),
                    &f.owner.0,
                    Some(json!({ "confirm": "DELETE", "password": f.owner.2 })),
                ),
            };
            let accept_uri = f.uri("/ownership-transfer/accept");
            let (mut first, mut second) = (f.app.clone(), f.app.clone());
            let ((accepted, accept_body), (other, other_body)) = tokio::join!(
                api_json(&mut first, "POST", &accept_uri, &f.member.0, None),
                api_json(&mut second, method, &uri, auth, body),
            );
            for (status, body) in [(accepted, &accept_body), (other, &other_body)] {
                assert!(!status.is_server_error(), "{case}: {status} {body}");
            }
            let owner_id = f.owner_id().await;
            let owner_is_member: bool = sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM server_members WHERE server_id = $1 AND user_id = $2)",
            )
            .bind(f.server_id)
            .bind(owner_id)
            .fetch_one(&f.state.db)
            .await
            .unwrap();
            assert!(owner_is_member, "{case}: the owner is not a member");
            assert_eq!(f.open_offers().await, 0, "{case}");
        }
    }
}
