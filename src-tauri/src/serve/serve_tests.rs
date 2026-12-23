//! The server's own: its flags, who gets past dictation, the page without
//! a web build, and the socket's answers.

use super::*;

#[test]
fn a_flag_wins_over_the_environment() {
    let args: Vec<String> = ["--port", "8123"].iter().map(|s| s.to_string()).collect();
    assert_eq!(
        flag(&args, "--port", "OBSERVATORY_TEST_UNSET_VAR").as_deref(),
        Some("8123")
    );
    assert_eq!(flag(&args, "--owner", "OBSERVATORY_TEST_UNSET_VAR"), None);
}

#[tokio::test]
async fn dictation_from_another_origin_or_user_is_refused() {
    let app = App {
        web: Arc::new(Some(PathBuf::from("/nonexistent"))),
        owner: Arc::new("me@example.com".into()),
        push: None,
        devices: Arc::new(devices::Devices::open(
            &std::env::temp_dir().join(format!("obs-dictation-devices-{}", std::process::id())),
        )),
        apns: None,
        icon: Arc::new(crate::serve::icon::Icon::open(&std::env::temp_dir())),
        updates: None,
        metrics: Arc::new(std::env::temp_dir().join("obs-dictation-metrics")),
        n8n: crate::n8n::global(),
    };
    let post = |pairs: &[(&str, &str)]| {
        let mut req = Request::builder().method("POST").uri("/transcribe");
        for (k, v) in pairs {
            req = req.header(*k, *v);
        }
        req.body(Body::from(vec![1u8, 2, 3])).unwrap()
    };
    let host = ("host", "pc.example.ts.net:7443");
    let page = ("origin", "https://pc.example.ts.net:7443");
    for (pairs, why) in [
        (vec![host, page], "no tailnet login"),
        (
            vec![(auth::LOGIN, "friend@example.com"), host, page],
            "another user",
        ),
        (vec![(auth::LOGIN, "me@example.com"), host], "no origin"),
        (
            vec![
                (auth::LOGIN, "me@example.com"),
                host,
                ("origin", "https://evil.example"),
            ],
            "another site's page",
        ),
    ] {
        let res = handle(State(app.clone()), post(&pairs)).await;
        assert_eq!(res.status(), StatusCode::FORBIDDEN, "{why}");
    }
    // The owner, from the page: on to the dictation itself.
    let res = handle(
        State(app.clone()),
        post(&[(auth::LOGIN, "me@example.com"), host, page]),
    )
    .await;
    assert_ne!(res.status(), StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn without_a_web_build_the_page_says_to_use_the_iphone_app() {
    let app = App {
        web: Arc::new(None),
        owner: Arc::new("me@example.com".into()),
        push: None,
        devices: Arc::new(devices::Devices::open(
            &std::env::temp_dir().join(format!("obs-noweb-devices-{}", std::process::id())),
        )),
        apns: None,
        icon: Arc::new(crate::serve::icon::Icon::open(&std::env::temp_dir())),
        updates: None,
        metrics: Arc::new(std::env::temp_dir().join("obs-noweb-metrics")),
        n8n: crate::n8n::global(),
    };
    let req = Request::builder()
        .uri("/")
        .header(auth::LOGIN, "me@example.com")
        .body(Body::empty())
        .unwrap();
    let res = handle(State(app), req).await;
    assert_eq!(res.status(), StatusCode::NOT_FOUND);
    let body = axum::body::to_bytes(res.into_body(), 1 << 16)
        .await
        .unwrap();
    assert!(String::from_utf8_lossy(&body).contains("iPhone app"));
}

#[tokio::test]
async fn a_request_gets_its_answer_or_error_under_its_id() {
    let session = Session {
        daemon: DaemonState::default(),
        sink: Arc::new(SocketSink(mpsc::unbounded_channel().0)),
        n8n: crate::n8n::global(),
    };
    let reply: Value =
        serde_json::from_str(&answer(r#"{"id": 7, "cmd": "ping"}"#, &session).await).unwrap();
    assert_eq!(reply, json!({ "id": 7, "ok": "pong" }));
    let reply: Value = serde_json::from_str(
        &answer(r#"{"id": 8, "cmd": "update_tray", "args": {}}"#, &session).await,
    )
    .unwrap();
    assert_eq!(
        reply,
        json!({ "id": 8, "err": "update_tray is not available on the web." })
    );
    // No daemon connection yet: the app's own words for it.
    let reply: Value = serde_json::from_str(
        &answer(
            r#"{"id": 9, "cmd": "send", "args": {"request": "Subscribe"}}"#,
            &session,
        )
        .await,
    )
    .unwrap();
    assert_eq!(
        reply,
        json!({ "id": 9, "err": "Not connected to the nebula daemon." })
    );
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn another_machine_hears_a_loopback_only_dev_server_is_up_here() {
    let session = Session {
        daemon: DaemonState::default(),
        sink: Arc::new(SocketSink(mpsc::unbounded_channel().0)),
        n8n: crate::n8n::global(),
    };
    let server = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let port = server.local_addr().unwrap().port();
    let request = json!({ "id": 3, "cmd": "ports_reach", "args": { "ports": [port] } });
    let reply: Value = serde_json::from_str(&answer(&request.to_string(), &session).await).unwrap();
    assert_eq!(
        reply,
        json!({ "id": 3, "ok": [{ "port": port, "open": true, "loopback_only": true }] })
    );
}
