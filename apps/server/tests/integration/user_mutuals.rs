use super::*;

#[tokio::test]
async fn people_see_the_servers_and_friends_they_have_in_common() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (alice_auth, alice_id, _) = register_named_user(&mut app, "mutalice").await;
    let (bob_auth, bob_id, _) = register_named_user(&mut app, "mutbob").await;
    let (_, carol_id, _) = register_named_user(&mut app, "mutcarol").await;
    let (_, dave_id, _) = register_named_user(&mut app, "mutdave").await;
    let path = format!("/api/users/{bob_id}/mutuals");

    // Carol knows both, Dave only Bob. Strangers learn nothing about each other's friends.
    befriend(&state, alice_id, carol_id).await;
    befriend(&state, bob_id, carol_id).await;
    befriend(&state, bob_id, dave_id).await;
    let nothing = json!({ "server_ids": [], "friend_ids": [] });
    let (status, body) = api_json(&mut app, "GET", &path, &alice_auth, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body, nothing);

    let (shared, _, invite) =
        create_server_with_default_text_channel(&mut app, &state, &alice_auth, "Common").await;
    create_server_with_default_text_channel(&mut app, &state, &bob_auth, "Bob only").await;
    join_with_invite(&mut app, &bob_auth, &invite).await;
    let common = json!({ "server_ids": [shared], "friend_ids": [carol_id] });
    let (_, body) = api_json(&mut app, "GET", &path, &alice_auth, None).await;
    assert_eq!(body, common);
    let (_, body) = api_json(
        &mut app,
        "GET",
        &format!("/api/users/{alice_id}/mutuals"),
        &bob_auth,
        None,
    )
    .await;
    assert_eq!(body, common);
    let (_, own) = api_json(
        &mut app,
        "GET",
        &format!("/api/users/{alice_id}/mutuals"),
        &alice_auth,
        None,
    )
    .await;
    assert_eq!(own, nothing);

    // A block hides the friends from both sides.
    let (status, _) = api_json(
        &mut app,
        "PUT",
        &format!("/api/blocks/{alice_id}"),
        &bob_auth,
        None,
    )
    .await;
    assert!(status.is_success(), "{status}");
    let (_, body) = api_json(&mut app, "GET", &path, &alice_auth, None).await;
    assert_eq!(body, json!({ "server_ids": [shared], "friend_ids": [] }));
}
