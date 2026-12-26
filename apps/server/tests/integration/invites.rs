//! Invite links that expire or admit a limited number of people.
use super::*;

struct Fixture {
    app: axum::Router,
    state: Arc<AppState>,
    owner: String,
    server_id: Uuid,
    own_code: String,
}

async fn fixture() -> Option<Fixture> {
    if test_db_url().is_none() {
        eprintln!("SKIP: DATABASE_URL not set");
        return None;
    }
    let (mut app, state) = setup_app().await;
    let (owner, _, _) = register_named_user(&mut app, "inviter").await;
    let (server_id, _, own_code) =
        create_server_with_default_text_channel(&mut app, &state, &owner, "Invites").await;
    Some(Fixture {
        app,
        state,
        owner,
        server_id,
        own_code,
    })
}

impl Fixture {
    fn uri(&self) -> String {
        format!("/api/servers/{}/invites", self.server_id)
    }

    async fn create(&mut self, body: serde_json::Value) -> String {
        let uri = self.uri();
        let (status, invite) = api_json(&mut self.app, "POST", &uri, &self.owner, Some(body)).await;
        assert_eq!(status, StatusCode::OK, "{invite}");
        invite["code"].as_str().unwrap().to_string()
    }

    async fn list(&mut self) -> serde_json::Value {
        let uri = self.uri();
        let (status, list) = api_json(&mut self.app, "GET", &uri, &self.owner, None).await;
        assert_eq!(status, StatusCode::OK, "{list}");
        list
    }
}

async fn join(app: &mut axum::Router, auth: &str, code: &str) -> (StatusCode, serde_json::Value) {
    api_json(
        app,
        "POST",
        "/api/servers/join",
        auth,
        Some(json!({ "invite_code": code })),
    )
    .await
}

#[tokio::test]
async fn links_admit_people_until_they_run_out_expire_or_are_removed() {
    let Some(mut f) = fixture().await else { return };
    let (first, _, _) = register_named_user(&mut f.app, "first").await;
    let (second, _, _) = register_named_user(&mut f.app, "second").await;

    let single = f
        .create(json!({ "expires_in_minutes": 30, "max_uses": 1 }))
        .await;
    let (status, preview) = api_json(
        &mut f.app,
        "GET",
        &format!("/api/servers/invite/{single}"),
        &second,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(preview["invite_code"], json!(single));
    assert_eq!(join(&mut f.app, &first, &single).await.0, StatusCode::OK);
    // Someone who is already a member does not count again.
    let reusable = f.create(json!({ "expires_in_minutes": 30 })).await;
    assert_eq!(join(&mut f.app, &first, &reusable).await.0, StatusCode::OK);

    let (status, body) = join(&mut f.app, &second, &single).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(
        body["error"].as_str().unwrap().contains("as many people"),
        "{body}"
    );
    let list = f.list().await;
    assert_eq!(list["invites"].as_array().unwrap().len(), 2);
    assert_eq!(list["invites"][0]["uses"], 0, "newest first");
    assert_eq!(list["invites"][1]["uses"], 1);

    sqlx::query("UPDATE server_invites SET expires_at = NOW() WHERE code = $1")
        .bind(&reusable)
        .execute(&f.state.db)
        .await
        .unwrap();
    let (status, body) = join(&mut f.app, &second, &reusable).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(
        body["error"].as_str().unwrap().contains("expired"),
        "{body}"
    );
    assert_eq!(f.list().await["invites"].as_array().unwrap().len(), 1);

    let lasting = f.create(json!({})).await;
    let uri = format!("{}/{lasting}", f.uri());
    let (status, _) = api_json(&mut f.app, "DELETE", &uri, &first, None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = api_json(&mut f.app, "DELETE", &uri, &f.owner, None).await;
    assert_eq!(status, StatusCode::OK);
    let (status, body) = join(&mut f.app, &second, &lasting).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body["error"], "Invalid invite code");

    // The server's own code keeps working, counts, and starts over when it is reset.
    let own_code = f.own_code.clone();
    assert_eq!(join(&mut f.app, &second, &own_code).await.0, StatusCode::OK);
    assert_eq!(f.list().await["invite_uses"], 1);
    let rotate = format!("/api/servers/{}/invite/rotate", f.server_id);
    let (status, _) = api_json(&mut f.app, "POST", &rotate, &f.owner, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(f.list().await["invite_uses"], 0);

    let details: Vec<String> = sqlx::query_scalar(
        "SELECT COALESCE(details::text, '') FROM audit_log WHERE server_id = $1 AND action LIKE 'invite%'",
    )
    .bind(f.server_id)
    .fetch_all(&f.state.db)
    .await
    .unwrap();
    assert_eq!(details.len(), 5);
    for code in [&single, &reusable, &lasting] {
        assert!(!details.iter().any(|text| text.contains(code.as_str())));
    }
}

#[tokio::test]
async fn simultaneous_joins_never_pass_the_limit() {
    let Some(mut f) = fixture().await else { return };
    let code = f.create(json!({ "max_uses": 2 })).await;
    let mut people = Vec::new();
    for index in 0..5 {
        people.push(
            register_named_user(&mut f.app, &format!("rush{index}"))
                .await
                .0,
        );
    }
    let joins = people.iter().map(|auth| {
        let (mut app, code) = (f.app.clone(), code.clone());
        async move { join(&mut app, auth, &code).await.0 }
    });
    let results = futures::future::join_all(joins).await;
    assert_eq!(
        results
            .iter()
            .filter(|status| **status == StatusCode::OK)
            .count(),
        2,
        "{results:?}"
    );
    let members: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM server_members WHERE server_id = $1")
            .bind(f.server_id)
            .fetch_one(&f.state.db)
            .await
            .unwrap();
    assert_eq!(members, 3);
    assert_eq!(f.list().await["invites"][0]["uses"], 2);
}

#[tokio::test]
async fn invite_links_need_manage_server_and_sane_limits() {
    let Some(mut f) = fixture().await else { return };
    let (member, _, _) = register_named_user(&mut f.app, "plain").await;
    let own_code = f.own_code.clone();
    assert_eq!(join(&mut f.app, &member, &own_code).await.0, StatusCode::OK);
    let uri = f.uri();
    for method in ["GET", "POST"] {
        let body = (method == "POST").then(|| json!({}));
        let (status, _) = api_json(&mut f.app, method, &uri, &member, body).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
    }
    for body in [
        json!({ "expires_in_minutes": 0 }),
        json!({ "expires_in_minutes": 60 * 24 * 31 }),
        json!({ "max_uses": 0 }),
        json!({ "max_uses": 1001 }),
    ] {
        let (status, _) = api_json(&mut f.app, "POST", &uri, &f.owner, Some(body)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }
    // Another server's manager cannot remove this server's link.
    let code = f.create(json!({})).await;
    let (other, _, _) = register_named_user(&mut f.app, "other").await;
    let (other_server, _, _) =
        create_server_with_default_text_channel(&mut f.app, &f.state, &other, "Other").await;
    let foreign = format!("/api/servers/{other_server}/invites/{code}");
    let (status, _) = api_json(&mut f.app, "DELETE", &foreign, &other, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(f.list().await["invites"].as_array().unwrap().len(), 1);
}
