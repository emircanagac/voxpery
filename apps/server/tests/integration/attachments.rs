use super::*;

#[tokio::test]
async fn attachment_upload_stores_file_and_returns_signed_url() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;

    let uid = Uuid::new_v4();
    let email = format!("upload-{}@example.com", uid);
    let username = format!("upload_{}", uid.as_u128() % 1_000_000);
    let password = test_credential("default");
    let (token, user_id) = register_user(&mut app, &email, &username, password).await;
    let auth = format!("Bearer {}", token);

    let boundary = format!("----voxperyboundary{}", Uuid::new_v4());
    let body = format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"files\"; filename=\"hello.txt\"\r\nContent-Type: text/plain\r\n\r\nhello from integration test\r\n--{boundary}--\r\n"
    );

    let req = Request::builder()
        .method("POST")
        .uri("/api/attachments/upload")
        .header("Authorization", &auth)
        .header(
            "content-type",
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(Body::from(body.into_bytes()))
        .unwrap();
    let (status, body) = oneshot(&mut app, req).await;
    assert_eq!(
        status,
        StatusCode::OK,
        "upload failed: {}",
        String::from_utf8_lossy(&body)
    );

    let payload: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let arr = payload.as_array().expect("upload response must be array");
    assert_eq!(arr.len(), 1);
    let uploaded = &arr[0];
    let attachment_id = uploaded["id"]
        .as_str()
        .expect("attachment id must be present in upload response");
    Uuid::parse_str(attachment_id).expect("attachment id must be valid uuid");
    let url = uploaded["url"].as_str().unwrap_or_default();
    assert!(
        url.contains("/api/attachments/content/"),
        "unexpected upload URL: {url}"
    );
    assert!(
        url.contains("exp=") && url.contains("sig="),
        "signed URL must include exp/sig query params: {url}"
    );
    assert_eq!(uploaded["type"], "text/plain");
    assert_eq!(uploaded["name"], "hello.txt");
    assert_eq!(uploaded["size"], 27);

    let row: (String, String, String, i64, String) = sqlx::query_as(
        r#"SELECT storage_backend, content_type, original_name, size_bytes, storage_key
           FROM uploaded_attachments
           WHERE user_id = $1
           ORDER BY created_at DESC
           LIMIT 1"#,
    )
    .bind(user_id)
    .fetch_one(&state.db)
    .await
    .unwrap();
    assert_eq!(row.0, "local");
    assert_eq!(row.1, "text/plain");
    assert_eq!(row.2, "hello.txt");
    assert_eq!(row.3, 27);

    let signed_path = url
        .strip_prefix("http://localhost:3001")
        .expect("signed URL should use localhost API base")
        .to_string();
    let req = Request::builder()
        .method("GET")
        .uri(&signed_path)
        .header("Authorization", &auth)
        .body(Body::empty())
        .unwrap();
    let (status, body) = oneshot(&mut app, req).await;
    assert_eq!(
        status,
        StatusCode::OK,
        "signed content URL should serve file"
    );
    assert_eq!(
        body,
        bytes::Bytes::from_static(b"hello from integration test")
    );

    let tampered_path = if let Some((prefix, sig)) = signed_path.rsplit_once("sig=") {
        let replacement = if sig.ends_with('0') { '1' } else { '0' };
        let bad_sig = format!("{}{replacement}", &sig[..sig.len().saturating_sub(1)]);
        format!("{prefix}sig={bad_sig}")
    } else {
        panic!("signed URL must include sig param");
    };
    let req = Request::builder()
        .method("GET")
        .uri(&tampered_path)
        .header("Authorization", &auth)
        .body(Body::empty())
        .unwrap();
    let (status, _body) = oneshot(&mut app, req).await;
    assert_eq!(
        status,
        StatusCode::FORBIDDEN,
        "tampered signature must be rejected"
    );

    let req = Request::builder()
        .method("GET")
        .uri(format!("/uploads/{}", row.4))
        .body(Body::empty())
        .unwrap();
    let (status, _body) = oneshot(&mut app, req).await;
    assert_eq!(
        status,
        StatusCode::NOT_FOUND,
        "legacy public /uploads route must be disabled"
    );
}

#[tokio::test]
async fn zip_attachment_download_preserves_bytes_and_filename() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, _) = setup_app().await;
    let uid = Uuid::new_v4();
    let email = format!("zip-download-{uid}@example.com");
    let username = format!("zip_download_{}", uid.as_u128() % 1_000_000);
    let (token, _) = register_user(&mut app, &email, &username, test_credential("default")).await;
    let auth = format!("Bearer {token}");
    let archive = [b"PK\x05\x06".as_slice(), &[0; 18]].concat();
    let boundary = format!("----voxperyzip{uid}");
    let mut body = format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"files\"; filename=\"notes.zip\"\r\nContent-Type: application/zip\r\n\r\n"
    )
    .into_bytes();
    body.extend_from_slice(&archive);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());

    let upload = Request::builder()
        .method("POST")
        .uri("/api/attachments/upload")
        .header("Authorization", &auth)
        .header(
            "content-type",
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(Body::from(body))
        .unwrap();
    let (status, response_body) = oneshot(&mut app, upload).await;
    assert_eq!(status, StatusCode::OK);
    let uploaded: serde_json::Value = serde_json::from_slice(&response_body).unwrap();
    let url = uploaded[0]["url"].as_str().unwrap();
    let signed_path = url.strip_prefix("http://localhost:3001").unwrap();
    let download = Request::builder()
        .method("GET")
        .uri(signed_path)
        .header("Authorization", &auth)
        .body(Body::empty())
        .unwrap();
    let response = app.clone().oneshot(download).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        response.headers().get("content-disposition").unwrap(),
        "attachment; filename=\"notes.zip\""
    );
    let downloaded = response.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(downloaded.as_ref(), archive.as_slice());
}

#[tokio::test]
async fn documents_are_download_only_and_refused_files_say_why() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, _) = setup_app().await;
    let uid = Uuid::new_v4().simple().to_string();
    let (token, _) = register_user(
        &mut app,
        &format!("documents-{uid}@example.com"),
        &format!("docs_{}", &uid[..10]),
        test_credential("default"),
    )
    .await;
    let auth = format!("Bearer {token}");
    let docx = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    // The test service takes files of up to 5 MB.
    let too_large = vec![b'a'; 5 * 1024 * 1024 + 1];
    let far_too_large = vec![b'a'; 7 * 1024 * 1024];
    for (name, content_type, content, stored_type) in [
        (
            "report.docx",
            docx,
            b"PK\x03\x04document".as_slice(),
            Some(docx),
        ),
        (
            "theme.css",
            "text/css",
            b"a { color: red }",
            Some("text/plain"),
        ),
        (
            "data.json",
            "application/json",
            b"{\"a\": 1}",
            Some("text/plain"),
        ),
        ("page.html", "text/html", b"<p>hello</p>", None),
        ("too-large.txt", "text/plain", &too_large, None),
        ("far-too-large.txt", "text/plain", &far_too_large, None),
    ] {
        let boundary = format!("----voxperydocs{uid}");
        let body = [
            format!("--{boundary}\r\nContent-Disposition: form-data; name=\"files\"; filename=\"{name}\"\r\nContent-Type: {content_type}\r\n\r\n").as_bytes(),
            content,
            format!("\r\n--{boundary}--\r\n").as_bytes(),
        ]
        .concat();
        let upload = Request::builder()
            .method("POST")
            .uri("/api/attachments/upload")
            .header("Authorization", &auth)
            .header(
                "content-type",
                format!("multipart/form-data; boundary={boundary}"),
            )
            .body(Body::from(body))
            .unwrap();
        let (status, answer) = oneshot(&mut app, upload).await;
        let answer: serde_json::Value = serde_json::from_slice(&answer).unwrap();
        let Some(stored_type) = stored_type else {
            assert_eq!(status, StatusCode::BAD_REQUEST, "{name}: {answer}");
            assert_eq!(answer["code"], "ATTACHMENT_REFUSED", "{name}: {answer}");
            continue;
        };
        assert_eq!(status, StatusCode::OK, "{name}: {answer}");
        assert_eq!(answer[0]["type"], stored_type);
        let url = answer[0]["url"].as_str().unwrap();
        let download = Request::builder()
            .uri(url.strip_prefix("http://localhost:3001").unwrap())
            .header("Authorization", &auth)
            .body(Body::empty())
            .unwrap();
        let response = app.clone().oneshot(download).await.unwrap();
        assert_eq!(
            response.headers()["content-disposition"],
            format!("attachment; filename=\"{name}\"")
        );
    }

    // Every other address keeps the 10 MB limit.
    let (status, _) = oneshot(
        &mut app,
        Request::builder()
            .method("POST")
            .uri("/api/servers")
            .header("Authorization", &auth)
            .header("content-type", "application/json")
            .body(Body::from(
                [
                    b"{\"name\":\"".as_slice(),
                    &vec![b'a'; 10 * 1024 * 1024],
                    b"\"}",
                ]
                .concat(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
}

#[tokio::test]
async fn attachment_upload_rejects_mime_spoofed_executable() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;

    let uid = Uuid::new_v4();
    let email = format!("upload-spoof-{}@example.com", uid);
    let username = format!("upload_spoof_{}", uid.as_u128() % 1_000_000);
    let password = test_credential("default");
    let (token, user_id) = register_user(&mut app, &email, &username, password).await;
    let auth = format!("Bearer {}", token);

    let boundary = format!("----voxperyspoof{}", Uuid::new_v4());
    let mut body = Vec::new();
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"files\"; filename=\"photo.png\"\r\nContent-Type: image/png\r\n\r\n"
        )
        .as_bytes(),
    );
    body.extend_from_slice(b"MZfake-portable-executable");
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());

    let req = Request::builder()
        .method("POST")
        .uri("/api/attachments/upload")
        .header("Authorization", &auth)
        .header(
            "content-type",
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(Body::from(body))
        .unwrap();
    let (status, response_body) = oneshot(&mut app, req).await;
    assert_eq!(
        status,
        StatusCode::BAD_REQUEST,
        "spoofed executable should be rejected: {}",
        String::from_utf8_lossy(&response_body)
    );

    let stored_count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM uploaded_attachments WHERE user_id = $1")
            .bind(user_id)
            .fetch_one(&state.db)
            .await
            .unwrap();
    assert_eq!(stored_count, 0, "rejected content must not be persisted");
}

#[tokio::test]
async fn attachment_upload_fails_when_user_storage_quota_is_exceeded() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;

    let uid = Uuid::new_v4();
    let email = format!("quota-{}@example.com", uid);
    let username = format!("quota_{}", uid.as_u128() % 1_000_000);
    let password = test_credential("default");
    let (token, user_id) = register_user(&mut app, &email, &username, password).await;
    let auth = format!("Bearer {}", token);

    sqlx::query("UPDATE users SET storage_used_bytes = $1 WHERE id = $2")
        .bind(1_073_741_824_i64)
        .bind(user_id)
        .execute(&state.db)
        .await
        .unwrap();

    let boundary = format!("----voxperyquota{}", Uuid::new_v4());
    let body = format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"files\"; filename=\"small.txt\"\r\nContent-Type: text/plain\r\n\r\nhello\r\n--{boundary}--\r\n"
    );

    let req = Request::builder()
        .method("POST")
        .uri("/api/attachments/upload")
        .header("Authorization", &auth)
        .header(
            "content-type",
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(Body::from(body.into_bytes()))
        .unwrap();
    let (status, body) = oneshot(&mut app, req).await;
    assert_eq!(
        status,
        StatusCode::BAD_REQUEST,
        "upload should fail when quota is full: {}",
        String::from_utf8_lossy(&body)
    );
    assert!(
        String::from_utf8_lossy(&body).contains("Storage quota exceeded"),
        "quota error message should be explicit: {}",
        String::from_utf8_lossy(&body)
    );
}

#[tokio::test]
async fn attachment_upload_rolls_back_prior_files_when_later_file_exceeds_quota() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;

    let uid = Uuid::new_v4();
    let email = format!("quota-rollback-{}@example.com", uid);
    let username = format!("quota_rollback_{}", uid.as_u128() % 1_000_000);
    let password = test_credential("default");
    let (token, user_id) = register_user(&mut app, &email, &username, password).await;
    let auth = format!("Bearer {}", token);
    let initial_storage_used = 1_073_741_819_i64;

    sqlx::query("UPDATE users SET storage_used_bytes = $1 WHERE id = $2")
        .bind(initial_storage_used)
        .bind(user_id)
        .execute(&state.db)
        .await
        .unwrap();

    let boundary = format!("----voxperyquotarollback{}", Uuid::new_v4());
    let body = format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"files\"; filename=\"first.txt\"\r\nContent-Type: text/plain\r\n\r\nhello\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"files\"; filename=\"second.txt\"\r\nContent-Type: text/plain\r\n\r\nworld\r\n--{boundary}--\r\n"
    );

    let req = Request::builder()
        .method("POST")
        .uri("/api/attachments/upload")
        .header("Authorization", &auth)
        .header(
            "content-type",
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(Body::from(body.into_bytes()))
        .unwrap();
    let (status, response_body) = oneshot(&mut app, req).await;
    assert_eq!(
        status,
        StatusCode::BAD_REQUEST,
        "second upload should exceed quota: {}",
        String::from_utf8_lossy(&response_body)
    );

    let storage_used: i64 =
        sqlx::query_scalar("SELECT storage_used_bytes FROM users WHERE id = $1")
            .bind(user_id)
            .fetch_one(&state.db)
            .await
            .unwrap();
    assert_eq!(
        storage_used, initial_storage_used,
        "quota reservation must roll back"
    );

    let stored_count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM uploaded_attachments WHERE user_id = $1")
            .bind(user_id)
            .fetch_one(&state.db)
            .await
            .unwrap();
    assert_eq!(stored_count, 0, "attachment metadata must roll back");

    let storage_root = state
        .attachment_service
        .local_storage_dir()
        .expect("local attachment storage root");
    assert_eq!(
        count_regular_files(&storage_root).await,
        0,
        "rollback must remove files stored earlier in the request"
    );
}

#[tokio::test]
async fn attachment_content_rate_limit_runs_before_signature_and_storage_work() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, _) = setup_app().await;
    let suffix = Uuid::new_v4();
    let (token, _) = register_user(
        &mut app,
        &format!("attachment-read-limit-{suffix}@example.com"),
        &format!("attachment_read_{}", suffix.as_u128() % 1_000_000),
        test_credential("default"),
    )
    .await;
    let auth_header = format!("Bearer {token}");
    let attachment_id = Uuid::new_v4();
    let content_request = |requested_attachment_id: Uuid| {
        Request::builder()
            .uri(format!(
                "/api/attachments/content/{requested_attachment_id}?exp=4102444800&sig=invalid"
            ))
            .header("Authorization", &auth_header)
            .body(Body::empty())
            .unwrap()
    };

    for attempt in 1..=30 {
        let (status, body) = oneshot(&mut app, content_request(attachment_id)).await;
        assert_eq!(
            status,
            StatusCode::FORBIDDEN,
            "attachment attempt {attempt} should reach signature validation: {}",
            String::from_utf8_lossy(&body)
        );
    }
    let (status, body) = oneshot(&mut app, content_request(attachment_id)).await;
    assert_eq!(
        status,
        StatusCode::TOO_MANY_REQUESTS,
        "the thirty-first attachment request should be limited before validation: {}",
        String::from_utf8_lossy(&body)
    );

    for attempt in 32..=240 {
        let (status, body) = oneshot(&mut app, content_request(Uuid::new_v4())).await;
        assert_eq!(
            status,
            StatusCode::FORBIDDEN,
            "attachment attempt {attempt} should remain under the user-wide limit: {}",
            String::from_utf8_lossy(&body)
        );
    }
    let (status, body) = oneshot(&mut app, content_request(Uuid::new_v4())).await;
    assert_eq!(
        status,
        StatusCode::TOO_MANY_REQUESTS,
        "the 241st attachment request should hit the user-wide limit: {}",
        String::from_utf8_lossy(&body)
    );
}

#[tokio::test]
async fn repeated_attachment_upload_reuses_storage_and_quota() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let suffix = Uuid::new_v4();
    let (token, user_id) = register_user(
        &mut app,
        &format!("idempotent-upload-{suffix}@example.com"),
        &format!("idem_upload_{}", suffix.as_u128() % 1_000_000),
        test_credential("default"),
    )
    .await;
    let auth = format!("Bearer {token}");
    let upload_request = || {
        let boundary = format!("----voxpery-idempotent-{suffix}");
        let body = format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"files\"; filename=\"retry.txt\"\r\nContent-Type: text/plain\r\n\r\nretry-safe upload\r\n--{boundary}--\r\n"
        );
        Request::builder()
            .method("POST")
            .uri("/api/attachments/upload")
            .header("Authorization", &auth)
            .header(
                "content-type",
                format!("multipart/form-data; boundary={boundary}"),
            )
            .body(Body::from(body.into_bytes()))
            .unwrap()
    };
    let (first_status, first_body) = oneshot(&mut app, upload_request()).await;
    let (retry_status, retry_body) = oneshot(&mut app, upload_request()).await;
    assert_eq!(first_status, StatusCode::OK);
    assert_eq!(retry_status, StatusCode::OK);
    let first: serde_json::Value = serde_json::from_slice(&first_body).unwrap();
    let retry: serde_json::Value = serde_json::from_slice(&retry_body).unwrap();
    assert_eq!(first[0]["id"], retry[0]["id"]);
    let attachment_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM uploaded_attachments WHERE user_id = $1 AND original_name = 'retry.txt'",
    )
    .bind(user_id)
    .fetch_one(&state.db)
    .await
    .unwrap();
    assert_eq!(attachment_count, 1);
    let storage_used: i64 =
        sqlx::query_scalar("SELECT storage_used_bytes FROM users WHERE id = $1")
            .bind(user_id)
            .fetch_one(&state.db)
            .await
            .unwrap();
    assert_eq!(storage_used, 17);
}

#[tokio::test]
async fn markdown_files_upload_as_plain_text() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, _state) = setup_app().await;
    let (auth, _, _) = register_named_user(&mut app, "markdown").await;

    let boundary = format!("----voxperymarkdown{}", Uuid::new_v4());
    let body = format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"files\"; filename=\"notes.md\"\r\nContent-Type: text/markdown\r\n\r\n# Notes\n\n- one\n\r\n--{boundary}--\r\n"
    );
    let req = Request::builder()
        .method("POST")
        .uri("/api/attachments/upload")
        .header("Authorization", &auth)
        .header(
            "content-type",
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(Body::from(body.into_bytes()))
        .unwrap();
    let (status, body) = oneshot(&mut app, req).await;
    assert_eq!(
        status,
        StatusCode::OK,
        "markdown upload failed: {}",
        String::from_utf8_lossy(&body)
    );
    let uploaded: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(uploaded[0]["name"], "notes.md");
    assert_eq!(uploaded[0]["type"], "text/plain");
}

#[tokio::test]
async fn a_message_and_the_upload_release_cannot_both_win_an_old_upload() {
    use voxpery_server::services::attachment_release::{
        lock_uploads_for_message, release_unused_uploads,
    };
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (auth, user_id, _) = register_named_user(&mut app, "racer").await;
    let (_, channel_id, _) =
        create_server_with_default_text_channel(&mut app, &state, &auth, "Races").await;

    // The message is being stored: the release leaves the upload alone, then sees it in use.
    let kept = upload_text_file(&mut app, &auth, "kept.txt", b"kept race bytes").await;
    age_upload(&state, kept, true).await;
    let attachments = json!([{ "id": kept.to_string() }]);
    let mut tx = state.db.begin().await.unwrap();
    lock_uploads_for_message(&mut tx, user_id, Some(&attachments))
        .await
        .unwrap();
    let outcome = release_unused_uploads(&state.db, &state.attachment_service, Some(&[kept]))
        .await
        .unwrap();
    assert_eq!(outcome.checked, 0, "a locked upload must be skipped");
    sqlx::query(
        "INSERT INTO messages (id, channel_id, user_id, content, attachments, created_at)
         VALUES ($1, $2, $3, 'file', $4, NOW())",
    )
    .bind(Uuid::new_v4())
    .bind(channel_id)
    .bind(user_id)
    .bind(&attachments)
    .execute(&mut *tx)
    .await
    .unwrap();
    tx.commit().await.unwrap();
    let outcome = release_unused_uploads(&state.db, &state.attachment_service, Some(&[kept]))
        .await
        .unwrap();
    assert_eq!(outcome.released, 0);
    assert!(upload_release_state(&state, kept).await.is_some());

    // The release got there first: the message is refused instead of pointing at nothing.
    let released = upload_text_file(&mut app, &auth, "released.txt", b"released race bytes").await;
    age_upload(&state, released, true).await;
    let attachments = json!([{ "id": released.to_string() }]);
    release_unused_uploads(&state.db, &state.attachment_service, Some(&[released]))
        .await
        .unwrap();
    let mut tx = state.db.begin().await.unwrap();
    let refused = lock_uploads_for_message(&mut tx, user_id, Some(&attachments)).await;
    assert!(
        refused.is_err(),
        "a released upload must refuse the message"
    );
    let (status, _) = api_json(
        &mut app,
        "POST",
        &format!("/api/messages/{channel_id}"),
        &auth,
        Some(json!({ "content": "file", "attachments": attachments })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn unused_uploads_are_released_and_their_quota_returned() {
    use voxpery_server::services::attachment_release::release_unused_uploads;
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (auth, user_id, _) = register_named_user(&mut app, "uploader").await;
    let (_, channel_id, _) =
        create_server_with_default_text_channel(&mut app, &state, &auth, "Uploads").await;

    // A file used by two messages stays until the second one is deleted.
    let shared = upload_text_file(&mut app, &auth, "shared.txt", b"shared release bytes").await;
    let (shared_key, _) = upload_release_state(&state, shared).await.unwrap();
    let first = send_with_attachment(&mut app, &auth, channel_id, shared).await;
    let second = send_with_attachment(&mut app, &auth, channel_id, shared).await;
    age_upload(&state, shared, false).await;
    let used_before = storage_used(&state, user_id).await;
    let (status, _) = api_json(
        &mut app,
        "DELETE",
        &format!("/api/messages/item/{first}"),
        &auth,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (_, check_at) = upload_release_state(&state, shared)
        .await
        .expect("still in use");
    assert!(
        check_at.is_none(),
        "a file in use waits for its next message deletion"
    );
    let (status, _) = api_json(
        &mut app,
        "DELETE",
        &format!("/api/messages/item/{second}"),
        &auth,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        upload_release_state(&state, shared).await.is_none(),
        "unused file must be released"
    );
    assert!(state
        .attachment_service
        .open_local_attachment_file(&shared_key)
        .await
        .is_err());
    assert_eq!(
        storage_used(&state, user_id).await,
        used_before - b"shared release bytes".len() as i64
    );

    // An unsent upload is kept through the grace period, then released.
    let draft = upload_text_file(&mut app, &auth, "draft.txt", b"draft bytes").await;
    let outcome = release_unused_uploads(&state.db, &state.attachment_service, Some(&[draft]))
        .await
        .unwrap();
    assert_eq!(outcome.released, 0);
    let (_, check_at) = upload_release_state(&state, draft).await.unwrap();
    assert!(
        check_at.unwrap() > voxpery_server::timestamp::Timestamp::now() + time::Duration::hours(23)
    );
    age_upload(&state, draft, true).await;
    let outcome = release_unused_uploads(&state.db, &state.attachment_service, Some(&[draft]))
        .await
        .unwrap();
    assert_eq!(outcome.released, 1);

    // Uploading the same file again reuses the upload and restarts its grace period.
    let reused = upload_text_file(&mut app, &auth, "again.txt", b"reuse bytes").await;
    age_upload(&state, reused, true).await;
    assert_eq!(
        upload_text_file(&mut app, &auth, "again.txt", b"reuse bytes").await,
        reused
    );
    release_unused_uploads(&state.db, &state.attachment_service, Some(&[reused]))
        .await
        .unwrap();
    assert!(
        upload_release_state(&state, reused).await.is_some(),
        "a fresh re-upload is kept"
    );

    // Messages removed with their channel mark their files for the next check.
    let cascaded = upload_text_file(&mut app, &auth, "cascade.txt", b"cascade bytes").await;
    send_with_attachment(&mut app, &auth, channel_id, cascaded).await;
    age_upload(&state, cascaded, false).await;
    sqlx::query("UPDATE uploaded_attachments SET release_check_at = NULL WHERE id = $1")
        .bind(cascaded)
        .execute(&state.db)
        .await
        .unwrap();
    sqlx::query("DELETE FROM channels WHERE id = $1")
        .bind(channel_id)
        .execute(&state.db)
        .await
        .unwrap();
    let (_, check_at) = upload_release_state(&state, cascaded).await.unwrap();
    assert!(
        check_at.is_some(),
        "deleting messages must queue their files"
    );
    let outcome = release_unused_uploads(&state.db, &state.attachment_service, Some(&[cascaded]))
        .await
        .unwrap();
    assert_eq!(outcome.released, 1);

    let remaining: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(size_bytes), 0)::BIGINT FROM uploaded_attachments WHERE user_id = $1",
    )
    .bind(user_id)
    .fetch_one(&state.db)
    .await
    .unwrap();
    assert_eq!(
        storage_used(&state, user_id).await,
        remaining,
        "quota matches the files left"
    );
}

#[tokio::test]
async fn image_proxy_serves_only_server_signed_grants() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let uid = Uuid::new_v4();
    let (token, _) = register_user(
        &mut app,
        &format!("img-{uid}@example.com"),
        &format!("img_{}", uid.as_u128() % 1_000_000),
        test_credential("image-grant"),
    )
    .await;
    let auth_header = format!("Bearer {token}");
    let get = |uri: String, auth: Option<&str>| {
        let mut builder = Request::builder().method("GET").uri(uri);
        if let Some(auth) = auth {
            builder = builder.header("Authorization", auth);
        }
        builder.body(Body::empty()).unwrap()
    };
    let proxy = |url: &str, grant: Option<&str>| {
        let mut uri = format!("/api/images/remote?url={}", urlencoding::encode(url));
        if let Some(grant) = grant {
            uri.push_str(&format!("&grant={}", urlencoding::encode(grant)));
        }
        uri
    };

    // The session snapshot and the refresh endpoint hand signed-in clients a grant.
    let (status, body) = oneshot(
        &mut app,
        get("/api/auth/session".into(), Some(&auth_header)),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let session: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let user_grant = session["image_proxy"]["grant"]
        .as_str()
        .unwrap()
        .to_string();
    assert!(
        session["image_proxy"]["expires_at"].as_i64().unwrap()
            > voxpery_server::timestamp::Timestamp::now().timestamp()
    );
    let (status, _) = oneshot(&mut app, get("/api/images/grant".into(), None)).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, body) = oneshot(
        &mut app,
        get("/api/images/grant".into(), Some(&auth_header)),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let refreshed: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert!(refreshed["grant"]
        .as_str()
        .is_some_and(|grant| !grant.is_empty()));

    // Without a valid grant nothing is fetched, even for signed-in callers.
    let image = "https://cdn.example.com/a.png";
    for (grant, auth) in [
        (None, None),
        (None, Some(auth_header.as_str())),
        (Some("u.0.0.AAAA"), None),
    ] {
        let (status, _) = oneshot(&mut app, get(proxy(image, grant), auth)).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "grant {grant:?}");
    }
    // A valid grant passes the check; this URL then fails validation without any fetch.
    let (status, _) = oneshot(
        &mut app,
        get(proxy("https://127.0.0.1/a.png", Some(&user_grant)), None),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // Invite previews carry a grant for the server icon only.
    let (_, _, invite_code) =
        create_server_with_default_text_channel(&mut app, &state, &auth_header, "Icon server")
            .await;
    sqlx::query("UPDATE servers SET icon_url = $1 WHERE invite_code = $2")
        .bind(image)
        .bind(&invite_code)
        .execute(&state.db)
        .await
        .unwrap();
    let (status, body) = oneshot(
        &mut app,
        get(format!("/api/servers/invite/{invite_code}"), None),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let preview: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let icon_grant = preview["icon_grant"].as_str().unwrap();
    let now = voxpery_server::timestamp::Timestamp::now().timestamp();
    assert_eq!(
        image_proxy_grant::verify(&state.jwt_secret, icon_grant, image, now),
        Some(image_proxy_grant::VerifiedGrant::Image)
    );
    assert!(image_proxy_grant::verify(
        &state.jwt_secret,
        icon_grant,
        "https://cdn.example.com/other.png",
        now
    )
    .is_none());
    let (status, _) = oneshot(
        &mut app,
        get(
            proxy("https://cdn.example.com/other.png", Some(icon_grant)),
            None,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn image_grants_end_with_the_session() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, _state) = setup_app().await;
    let uid = Uuid::new_v4();
    let email = format!("imgend-{uid}@example.com");
    let password = test_credential("image-grant-end");
    let (first_token, _) = register_user(
        &mut app,
        &email,
        &format!("imgend_{}", uid.as_u128() % 1_000_000),
        password,
    )
    .await;
    let request =
        |method: &str, uri: &str, token: Option<&str>, body: Option<serde_json::Value>| {
            let mut builder = Request::builder().method(method).uri(uri);
            if let Some(token) = token {
                builder = builder.header("Authorization", format!("Bearer {token}"));
            }
            match body {
                Some(body) => builder
                    .header("content-type", "application/json")
                    .body(Body::from(serde_json::to_vec(&body).unwrap()))
                    .unwrap(),
                None => builder.body(Body::empty()).unwrap(),
            }
        };
    // A valid grant passes the check and the private address then fails validation (400);
    // a refused grant is 401 before anything else happens.
    let proxy_status = |grant: &str| {
        request(
            "GET",
            &format!(
                "/api/images/remote?url={}&grant={}",
                urlencoding::encode("https://127.0.0.1/a.png"),
                urlencoding::encode(grant)
            ),
            None,
            None,
        )
    };
    let grant_for = |body: &[u8]| -> String {
        let value: serde_json::Value = serde_json::from_slice(body).unwrap();
        value["grant"].as_str().unwrap().to_string()
    };

    let second_token = {
        let (status, body) = oneshot(
            &mut app,
            request(
                "POST",
                "/api/auth/login",
                None,
                Some(json!({ "identifier": email, "password": password })),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let value: serde_json::Value = serde_json::from_slice(&body).unwrap();
        value["token"].as_str().unwrap().to_string()
    };
    let (_, body) = oneshot(
        &mut app,
        request("GET", "/api/images/grant", Some(&first_token), None),
    )
    .await;
    let first_grant = grant_for(&body);
    let (_, body) = oneshot(
        &mut app,
        request("GET", "/api/images/grant", Some(&second_token), None),
    )
    .await;
    let second_grant = grant_for(&body);
    for grant in [&first_grant, &second_grant] {
        let (status, _) = oneshot(&mut app, proxy_status(grant)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }

    // Logging out ends that sign-in's grants only, even for sign-ins in the same second.
    let (status, _) = oneshot(
        &mut app,
        request("POST", "/api/auth/logout", Some(&first_token), None),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = oneshot(&mut app, proxy_status(&first_grant)).await;
    assert_eq!(
        status,
        StatusCode::UNAUTHORIZED,
        "grant of the logged-out sign-in"
    );
    let (status, _) = oneshot(&mut app, proxy_status(&second_grant)).await;
    assert_eq!(
        status,
        StatusCode::BAD_REQUEST,
        "grant of the other sign-in"
    );

    // A password change ends every grant of the account.
    let (status, _) = oneshot(
        &mut app,
        request(
            "POST",
            "/api/auth/change-password",
            Some(&second_token),
            Some(json!({
                "old_password": password,
                "new_password": test_credential("image-grant-end-new")
            })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = oneshot(&mut app, proxy_status(&second_grant)).await;
    assert_eq!(
        status,
        StatusCode::UNAUTHORIZED,
        "grant after password change"
    );
}

#[tokio::test]
async fn a_player_reads_parts_of_a_sound_while_its_listener_may_see_it() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (owner, _, _) = register_named_user(&mut app, "mediaowner").await;
    let (listener, listener_id, _) = register_named_user(&mut app, "medialistener").await;
    let (outsider, _, _) = register_named_user(&mut app, "mediaoutsider").await;
    let (server_id, channel_id, _) =
        create_server_with_default_text_channel(&mut app, &state, &owner, "Media").await;
    sqlx::query("INSERT INTO server_members (server_id, user_id) VALUES ($1, $2)")
        .bind(server_id)
        .bind(listener_id)
        .execute(&state.db)
        .await
        .unwrap();
    let sound = [b"RIFF\x24\0\0\0WAVEfmt ".as_slice(), &[7; 84]].concat();
    let attachment = upload_file(&mut app, &owner, "clip.wav", "audio/wav", &sound).await;
    let text = upload_text_file(&mut app, &owner, "notes.txt", b"plain words").await;
    send_with_attachment(&mut app, &owner, channel_id, attachment).await;
    send_with_attachment(&mut app, &owner, channel_id, text).await;

    let link = format!("/api/attachments/link/{attachment}");
    let (status, _) = api_json(&mut app, "GET", &link, &outsider, None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, links) = api_json(&mut app, "GET", &link, &listener, None).await;
    assert_eq!(status, StatusCode::OK, "{links}");
    let local = |url: &serde_json::Value| {
        url.as_str()
            .unwrap()
            .strip_prefix("http://localhost:3001")
            .unwrap()
            .to_string()
    };
    let (status, _) = api_json(&mut app, "GET", &local(&links["url"]), &outsider, None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let media = local(&links["media_url"]);
    let (_, text_links) = api_json(
        &mut app,
        "GET",
        &format!("/api/attachments/link/{text}"),
        &listener,
        None,
    )
    .await;
    assert!(text_links["media_url"].is_null());

    // A player sends no token, only the range it wants.
    let player = app.clone();
    let play = |uri: String, range: Option<&'static str>| {
        let app = player.clone();
        async move {
            let mut request = Request::builder().uri(uri);
            if let Some(range) = range {
                request = request.header("range", range);
            }
            let response = app
                .oneshot(request.body(Body::empty()).unwrap())
                .await
                .unwrap();
            let status = response.status();
            let headers = response.headers().clone();
            let body = response.into_body().collect().await.unwrap().to_bytes();
            (status, headers, body)
        }
    };
    let (status, headers, body) = play(media.clone(), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(headers["accept-ranges"], "bytes");
    assert_eq!(headers["content-type"], "audio/wav");
    assert_eq!(body.as_ref(), sound.as_slice());
    let (status, headers, body) = play(media.clone(), Some("bytes=8-11")).await;
    assert_eq!(status, StatusCode::PARTIAL_CONTENT);
    assert_eq!(headers["content-range"], "bytes 8-11/100");
    assert_eq!(headers["content-length"], "4");
    assert_eq!(body.as_ref(), b"WAVE");
    let (status, headers, _) = play(media.clone(), Some("bytes=100-")).await;
    assert_eq!(status, StatusCode::RANGE_NOT_SATISFIABLE);
    assert_eq!(headers["content-range"], "bytes */100");

    // The grant is for this file only, and a file that is no media cannot be played.
    let other = media.replace(&attachment.to_string(), &text.to_string());
    assert_eq!(play(other, None).await.0, StatusCode::FORBIDDEN);
    let forged = format!("{media}x");
    assert_eq!(play(forged, None).await.0, StatusCode::FORBIDDEN);

    // Out of the server, and after signing out, the address stops working.
    sqlx::query("DELETE FROM server_members WHERE server_id = $1 AND user_id = $2")
        .bind(server_id)
        .bind(listener_id)
        .execute(&state.db)
        .await
        .unwrap();
    assert_eq!(play(media, None).await.0, StatusCode::FORBIDDEN);
    let (_, links) = api_json(&mut app, "GET", &link, &owner, None).await;
    let own = local(&links["media_url"]);
    assert_eq!(play(own.clone(), None).await.0, StatusCode::OK);
    let (status, _) = api_json(&mut app, "POST", "/api/auth/logout", &owner, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(play(own, None).await.0, StatusCode::FORBIDDEN);
}

/// Runs against a real S3 compatible server when TEST_S3_ENDPOINT is set.
#[tokio::test]
async fn attachments_work_end_to_end_on_object_storage() {
    use voxpery_server::services::object_storage::{ObjectStore, ObjectStoreConfig};
    let (Some(_), Ok(endpoint)) = (test_db_url(), std::env::var("TEST_S3_ENDPOINT")) else {
        eprintln!("SKIP: TEST_S3_ENDPOINT not set");
        return;
    };
    let store = ObjectStore::new(ObjectStoreConfig {
        endpoint,
        bucket: "voxpery-tests".into(),
        region: "us-east-1".into(),
        access_key: std::env::var("TEST_S3_ACCESS_KEY").unwrap(),
        secret_key: std::env::var("TEST_S3_SECRET_KEY").unwrap(),
        virtual_host: false,
    })
    .unwrap();
    store.create_bucket().await.unwrap();

    let (mut app, state) = setup_app_with_object_store(store.clone()).await;
    let (auth, user_id, password) = register_named_user(&mut app, "s3user").await;
    let (_, channel_id, _) =
        create_server_with_default_text_channel(&mut app, &state, &auth, "Objects").await;

    let attachment = upload_text_file(&mut app, &auth, "stored.txt", b"bytes in a bucket").await;
    let (backend, storage_key): (String, String) = sqlx::query_as(
        "SELECT storage_backend, storage_key FROM uploaded_attachments WHERE id = $1",
    )
    .bind(attachment)
    .fetch_one(&state.db)
    .await
    .unwrap();
    assert_eq!(backend, "s3");
    assert!(state
        .attachment_service
        .local_storage_dir()
        .map(|root| !std::fs::read_dir(root)
            .unwrap()
            .any(|entry| entry.unwrap().path().is_file()))
        .unwrap());
    send_with_attachment(&mut app, &auth, channel_id, attachment).await;

    let avatar = format!(
        "data:image/png;base64,{}",
        BASE64.encode(
            [
                &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a][..],
                &[7; 64]
            ]
            .concat()
        )
    );
    let (status, body) = api_json(
        &mut app,
        "PATCH",
        "/api/auth/profile",
        &auth,
        Some(json!({ "avatar_url": avatar })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "avatar failed: {body}");
    let avatar_key: String = sqlx::query_scalar("SELECT avatar_file_key FROM users WHERE id = $1")
        .bind(user_id)
        .fetch_one(&state.db)
        .await
        .unwrap();
    assert!(
        store.get(&avatar_key, None).await.is_ok(),
        "the avatar is an object"
    );

    // Signed download through the API, not from the bucket.
    let url = state
        .attachment_service
        .signed_content_url(attachment, &state.jwt_secret);
    let path = url.split_once("3001").unwrap().1.to_string();
    let request = Request::builder()
        .uri(&path)
        .header("Authorization", &auth)
        .body(Body::empty())
        .unwrap();
    let (status, body) = oneshot(&mut app, request).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(&body[..], b"bytes in a bucket");
    let request = Request::builder()
        .uri(&path)
        .header("Authorization", &auth)
        .header("range", "bytes=6-7")
        .body(Body::empty())
        .unwrap();
    let (status, body) = oneshot(&mut app, request).await;
    assert_eq!(status, StatusCode::PARTIAL_CONTENT);
    assert_eq!(&body[..], b"in");

    // The data export reads the object.
    let request = Request::builder()
        .method("POST")
        .uri("/api/auth/data-export")
        .header("Authorization", &auth)
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::to_vec(&json!({ "password": password })).unwrap(),
        ))
        .unwrap();
    let (status, body) = oneshot(&mut app, request).await;
    assert_eq!(status, StatusCode::OK);
    let mut archive = zip::ZipArchive::new(Cursor::new(body.to_vec())).unwrap();
    let mut text = String::new();
    archive
        .by_name("files/attachments/0001-stored.txt")
        .unwrap()
        .read_to_string(&mut text)
        .unwrap();
    assert_eq!(text, "bytes in a bucket");
    drop(archive);

    // Deleting the account removes the object.
    let (status, body) = api_json(
        &mut app,
        "DELETE",
        "/api/auth/account",
        &auth,
        Some(json!({ "confirm": "DELETE", "password": password })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "delete failed: {body}");
    assert!(
        store.get(&storage_key, None).await.is_err(),
        "object must be gone"
    );
    assert!(
        store.get(&avatar_key, None).await.is_err(),
        "the avatar must be gone"
    );
    let remaining: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM uploaded_attachments WHERE user_id = $1")
            .bind(user_id)
            .fetch_one(&state.db)
            .await
            .unwrap();
    assert_eq!(remaining, 0);
}

fn stored_files(root: &std::path::Path) -> Vec<std::path::PathBuf> {
    let mut files = Vec::new();
    let mut folders = vec![root.to_path_buf()];
    while let Some(folder) = folders.pop() {
        for entry in std::fs::read_dir(folder).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                folders.push(path);
            } else {
                files.push(path);
            }
        }
    }
    files
}

#[tokio::test]
async fn avatars_live_in_file_storage_and_older_ones_move_there() {
    use voxpery_server::services::avatar_files::move_data_url_avatars;
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (auth, user_id, password) = register_named_user(&mut app, "avatarfile").await;
    let root = state.attachment_service.local_storage_dir().unwrap();
    let png = |fill: u8| {
        let bytes = [
            &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a][..],
            &[fill; 256][..],
        ]
        .concat();
        format!("data:image/png;base64,{}", BASE64.encode(bytes))
    };
    let set_avatar = |body: serde_json::Value| {
        Request::builder()
            .method("PATCH")
            .uri("/api/auth/profile")
            .header("Authorization", &auth)
            .header("content-type", "application/json")
            .body(Body::from(serde_json::to_vec(&body).unwrap()))
            .unwrap()
    };
    let columns = |state: Arc<AppState>| async move {
        sqlx::query_as::<_, (Option<String>, Option<String>, Option<String>)>(
            "SELECT avatar_url, avatar_version, avatar_file_key FROM users WHERE id = $1",
        )
        .bind(user_id)
        .fetch_one(&state.db)
        .await
        .unwrap()
    };

    let (status, body) = oneshot(&mut app, set_avatar(json!({ "avatar_url": png(1) }))).await;
    assert_eq!(status, StatusCode::OK, "{}", String::from_utf8_lossy(&body));
    let profile: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let (stored, version, key) = columns(state.clone()).await;
    assert!(stored.unwrap().starts_with("file:"));
    assert_eq!(
        profile["avatar_url"],
        format!(
            "/api/images/users/{user_id}/avatar?v={}",
            version.as_deref().unwrap()
        )
    );
    assert!(key.is_some());
    assert_eq!(stored_files(&root).len(), 1);

    // A new picture replaces the file, and removing the picture removes it.
    let (status, _) = oneshot(&mut app, set_avatar(json!({ "avatar_url": png(2) }))).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(stored_files(&root).len(), 1);
    let (status, _) = oneshot(&mut app, set_avatar(json!({ "clear_avatar": true }))).await;
    assert_eq!(status, StatusCode::OK);
    assert!(stored_files(&root).is_empty());
    assert_eq!(columns(state.clone()).await, (None, None, None));

    // An avatar from before this release moves over and keeps its version.
    sqlx::query("UPDATE users SET avatar_url = $2 WHERE id = $1")
        .bind(user_id)
        .bind(png(3))
        .execute(&state.db)
        .await
        .unwrap();
    let (_, version_before, _) = columns(state.clone()).await;
    let moved = move_data_url_avatars(&state.db, &state.attachment_service)
        .await
        .unwrap();
    assert!(moved >= 1);
    let (stored, version_after, key) = columns(state.clone()).await;
    assert_eq!(version_before, version_after);
    assert!(stored.unwrap().starts_with("file:"));
    // Other rows in the shared test database may have moved too, so look for this one file.
    let file_name = key.unwrap().rsplit('/').next().unwrap().to_string();
    let has_file = || {
        stored_files(&root)
            .iter()
            .any(|path| path.ends_with(&file_name))
    };
    assert!(has_file());

    let (status, body) = api_json(
        &mut app,
        "DELETE",
        "/api/auth/account",
        &auth,
        Some(json!({ "confirm": "DELETE", "password": password })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "delete failed: {body}");
    assert!(!has_file(), "the file goes with the account");
}

#[tokio::test]
async fn profile_banners_are_served_exported_replaced_and_deleted() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, state) = setup_app().await;
    let (auth, user_id, password) = register_named_user(&mut app, "banner").await;
    let root = state.attachment_service.local_storage_dir().unwrap();
    let png = |fill: u8| {
        [
            &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a][..],
            &[fill; 256][..],
        ]
        .concat()
    };
    let data_url = |bytes: &[u8]| format!("data:image/png;base64,{}", BASE64.encode(bytes));

    for refused in [
        "https://example.com/banner.png".to_string(),
        data_url(b"<html>"),
    ] {
        let (status, _) = api_json(
            &mut app,
            "PATCH",
            "/api/auth/profile",
            &auth,
            Some(json!({ "banner": refused })),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{refused}");
    }
    assert!(stored_files(&root).is_empty());

    // The avatar and the banner are kept apart: a new banner replaces only the old banner's file.
    let mut banner_urls = Vec::new();
    for body in [
        json!({ "avatar_url": data_url(&png(1)), "banner": data_url(&png(2)) }),
        json!({ "banner": data_url(&png(3)) }),
    ] {
        let (status, profile) =
            api_json(&mut app, "PATCH", "/api/auth/profile", &auth, Some(body)).await;
        assert_eq!(status, StatusCode::OK, "{profile}");
        assert!(profile["avatar_url"].is_string());
        banner_urls.push(profile["banner_url"].as_str().unwrap().to_string());
        assert_eq!(stored_files(&root).len(), 2);
    }
    assert_ne!(banner_urls[0], banner_urls[1]);
    let banner_url = banner_urls.pop().unwrap();
    assert!(banner_url.starts_with(&format!("/api/images/users/{user_id}/banner?v=")));

    let (status, server) = api_json(
        &mut app,
        "POST",
        "/api/servers",
        &auth,
        Some(json!({ "name": "Banner Guild" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{server}");
    let uri = format!("/api/servers/{}", server["id"].as_str().unwrap());
    let (_, detail) = api_json(&mut app, "GET", &uri, &auth, None).await;
    assert_eq!(detail["members"][0]["banner_url"], banner_url);

    let get = |uri: String| Request::builder().uri(uri).body(Body::empty()).unwrap();
    let (status, _) = oneshot(&mut app, get(banner_url.clone())).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (_, grant) = api_json(&mut app, "GET", "/api/images/grant", &auth, None).await;
    let grant = grant["grant"].as_str().unwrap();
    let (status, served) = oneshot(&mut app, get(format!("{banner_url}&grant={grant}"))).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(served, png(3));

    let export = Request::builder()
        .method("POST")
        .uri("/api/auth/data-export")
        .header("Authorization", &auth)
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::to_vec(&json!({ "password": password })).unwrap(),
        ))
        .unwrap();
    let (status, body) = oneshot(&mut app, export).await;
    assert_eq!(status, StatusCode::OK);
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(body.to_vec())).unwrap();
    assert!(archive.by_name("files/banner.png").is_ok());
    assert!(archive.by_name("files/avatar.png").is_ok());

    let (status, profile) = api_json(
        &mut app,
        "PATCH",
        "/api/auth/profile",
        &auth,
        Some(json!({ "clear_banner": true })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(profile["banner_url"].is_null() && profile["avatar_url"].is_string());
    assert_eq!(stored_files(&root).len(), 1);
    let (status, _) = oneshot(&mut app, get(format!("{banner_url}&grant={grant}"))).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Deleting the account removes the banner too.
    let (status, _) = api_json(
        &mut app,
        "PATCH",
        "/api/auth/profile",
        &auth,
        Some(json!({ "banner": data_url(&png(4)) })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, body) = api_json(
        &mut app,
        "DELETE",
        "/api/auth/account",
        &auth,
        Some(json!({ "confirm": "DELETE", "password": password })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "delete failed: {body}");
    assert!(stored_files(&root).is_empty());
}

/// A multipart upload of one text file; returns the status and body.
async fn try_upload(
    app: &mut axum::Router,
    auth: &str,
    bytes: &[u8],
) -> (StatusCode, serde_json::Value) {
    let boundary = format!("----voxperyquota{}", Uuid::new_v4());
    let body = [
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"files\"; filename=\"quota.txt\"\r\nContent-Type: text/plain\r\n\r\n"
        )
        .into_bytes(),
        bytes.to_vec(),
        format!("\r\n--{boundary}--\r\n").into_bytes(),
    ]
    .concat();
    let request = Request::builder()
        .method("POST")
        .uri("/api/attachments/upload")
        .header("Authorization", auth)
        .header(
            "content-type",
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(Body::from(body))
        .unwrap();
    let (status, body) = oneshot(app, request).await;
    (
        status,
        serde_json::from_slice(&body).unwrap_or(serde_json::Value::Null),
    )
}

#[tokio::test]
async fn uploads_respect_the_configured_account_quota() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let (mut app, _state) = setup_app_with_attachment_quotas(500 * 1024 * 1024, None).await;
    let (auth, user_id, _) = register_named_user(&mut app, "quotauser").await;
    let db = PgPoolOptions::new()
        .max_connections(1)
        .connect(&test_db_url().unwrap())
        .await
        .unwrap();
    sqlx::query("UPDATE users SET storage_used_bytes = $1 WHERE id = $2")
        .bind(500_i64 * 1024 * 1024 - 8)
        .bind(user_id)
        .execute(&db)
        .await
        .unwrap();

    let (status, body) = try_upload(&mut app, &auth, b"more than eight bytes").await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    assert!(
        body["error"]
            .as_str()
            .unwrap_or_default()
            .contains("(500 MB)"),
        "{body}"
    );
    let (status, body) = try_upload(&mut app, &auth, b"tiny").await;
    assert_eq!(status, StatusCode::OK, "{body}");
}

#[tokio::test]
async fn uploads_stop_when_the_server_wide_quota_is_full() {
    let Some(_) = test_db_url() else {
        eprintln!("SKIP: DATABASE_URL not set");
        return;
    };
    let db = PgPoolOptions::new()
        .max_connections(1)
        .connect(&test_db_url().unwrap())
        .await
        .unwrap();
    run_migrations(&db).await.unwrap();
    let used: i64 =
        sqlx::query_scalar("SELECT COALESCE(SUM(storage_used_bytes), 0)::BIGINT FROM users")
            .fetch_one(&db)
            .await
            .unwrap();
    // 64 bytes of room left on the whole server.
    let (mut app, _state) =
        setup_app_with_attachment_quotas(1024 * 1024 * 1024, Some(used + 64)).await;
    let (auth, _, _) = register_named_user(&mut app, "quotatotal").await;

    let (status, body) = try_upload(&mut app, &auth, &[b'x'; 200]).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    assert!(
        body["error"]
            .as_str()
            .unwrap_or_default()
            .contains("file storage is full"),
        "{body}"
    );
    let (status, body) = try_upload(&mut app, &auth, b"fits in the room").await;
    assert_eq!(status, StatusCode::OK, "{body}");
}
