//! A device token sent as a WebSocket subprotocol (S76): the desktop's
//! webview reaching another machine can't set `Authorization` on a socket.

use super::*;
use axum::body::Body;
use axum::extract::State;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const OWNER: &str = "me@example.com";
const LOGIN: (&str, &str) = (auth::LOGIN, OWNER);
const HOST: (&str, &str) = ("host", "pc.example.ts.net:7443");
const PAGE: (&str, &str) = ("origin", "https://pc.example.ts.net:7443");
/// What a webview on the Mac sends as its socket's Origin.
const WEBVIEW: (&str, &str) = ("origin", "tauri://localhost");
/// What a development build's webview sends: Vite's page.
const DEV: (&str, &str) = ("origin", "http://localhost:1420");

fn app(name: &str) -> App {
    let dir = std::env::temp_dir().join(format!("obs-sockauth-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    App {
        web: Arc::new(Some(PathBuf::from("/nonexistent"))),
        owner: Arc::new(OWNER.into()),
        push: None,
        devices: Arc::new(devices::Devices::open(&dir)),
        apns: None,
        icon: Arc::new(crate::serve::icon::Icon::open(&std::env::temp_dir())),
        updates: None,
        metrics: Arc::new(std::env::temp_dir().join("obs-sockauth-metrics")),
        n8n: crate::n8n::global(),
    }
}

/// A device paired straight on the store, and its token.
fn paired(app: &App) -> String {
    let code = app.devices.offer(pairing::now()).unwrap();
    app.devices.pair(&code, "Mac", pairing::now()).unwrap().1
}

async fn status(app: &App, method: &str, uri: &str, headers: &[(&str, &str)]) -> StatusCode {
    let mut req = Request::builder().method(method).uri(uri);
    for (k, v) in headers {
        req = req.header(*k, *v);
    }
    handle(State(app.clone()), req.body(Body::empty()).unwrap())
        .await
        .status()
}

#[tokio::test]
async fn a_paired_token_as_a_subprotocol_gets_onto_the_socket() {
    let app = app("in");
    let token = paired(&app);
    let offer = format!("observatory, bearer.{token}");
    let got = status(
        &app,
        "GET",
        "/ws",
        &[LOGIN, HOST, WEBVIEW, ("sec-websocket-protocol", &offer)],
    )
    .await;
    // Past the checks: the request built here isn't a real upgrade, so the
    // socket itself answers 400, never 401 or 403.
    assert_eq!(got, StatusCode::BAD_REQUEST);
    // A release build's webview gets in by its origin alone (S44)...
    let got = status(&app, "GET", "/ws", &[LOGIN, HOST, WEBVIEW]).await;
    assert_eq!(got, StatusCode::BAD_REQUEST);
    // ...but a development build's page is another site's without the
    // token, and gets in with it.
    let got = status(&app, "GET", "/ws", &[LOGIN, HOST, DEV]).await;
    assert_eq!(got, StatusCode::FORBIDDEN);
    let got = status(
        &app,
        "GET",
        "/ws",
        &[LOGIN, HOST, DEV, ("sec-websocket-protocol", &offer)],
    )
    .await;
    assert_eq!(got, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn a_bad_token_as_a_subprotocol_is_refused_with_401() {
    let app = app("bad");
    let _ = paired(&app);
    for offer in ["observatory, bearer.made-up", "observatory,bearer.x"] {
        let got = status(
            &app,
            "GET",
            "/ws",
            &[LOGIN, HOST, WEBVIEW, ("sec-websocket-protocol", offer)],
        )
        .await;
        assert_eq!(got, StatusCode::UNAUTHORIZED, "{offer}");
    }
    // The owner check still comes first: a good token from no login is 403.
    let token = paired(&app);
    let offer = format!("observatory, bearer.{token}");
    let got = status(
        &app,
        "GET",
        "/ws",
        &[HOST, WEBVIEW, ("sec-websocket-protocol", &offer)],
    )
    .await;
    assert_eq!(got, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn a_subprotocol_token_counts_only_on_the_socket() {
    let app = app("only-ws");
    let token = paired(&app);
    let offer = format!("observatory, bearer.{token}");
    // Dictation wants the page or a paired app's Authorization header; the
    // subprotocol header there is just a header.
    let got = status(
        &app,
        "POST",
        "/transcribe",
        &[LOGIN, HOST, ("sec-websocket-protocol", &offer)],
    )
    .await;
    assert_eq!(got, StatusCode::FORBIDDEN);
    // And a made-up one there isn't a bad token either: it's ignored.
    let got = status(
        &app,
        "POST",
        "/transcribe",
        &[
            LOGIN,
            HOST,
            ("sec-websocket-protocol", "observatory, bearer.nope"),
        ],
    )
    .await;
    assert_eq!(got, StatusCode::FORBIDDEN);
}

#[test]
fn the_token_needs_observatory_offered_beside_it() {
    let mut h = axum::http::HeaderMap::new();
    h.insert("sec-websocket-protocol", "bearer.abc".parse().unwrap());
    assert_eq!(auth::socket_bearer(&h), None);
    h.insert(
        "sec-websocket-protocol",
        "observatory, bearer.abc".parse().unwrap(),
    );
    assert_eq!(auth::socket_bearer(&h), Some("abc"));
    h.insert(
        "sec-websocket-protocol",
        "observatory, bearer.".parse().unwrap(),
    );
    assert_eq!(auth::socket_bearer(&h), None);
}

#[tokio::test]
async fn hello_says_how_a_webview_sends_its_token() {
    let app = app("hello");
    let mut req = Request::builder().uri("/hello");
    for (k, v) in [LOGIN, HOST, PAGE] {
        req = req.header(k, v);
    }
    let res = handle(State(app), req.body(Body::empty()).unwrap()).await;
    let bytes = axum::body::to_bytes(res.into_body(), 1 << 20)
        .await
        .unwrap();
    let got: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(got["socketProtocol"], "observatory");
}

/// The upgrade itself, over a real connection: 101, answering with
/// `observatory` and never echoing the token.
#[tokio::test]
async fn the_upgrade_answers_with_observatory_not_the_token() {
    let app = app("upgrade");
    let token = paired(&app);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let router = Router::new().fallback(handle).with_state(app);
    tokio::spawn(async move {
        let _ = axum::serve(listener, router).await;
    });
    let mut conn = tokio::net::TcpStream::connect(addr).await.unwrap();
    let request = format!(
        "GET /ws HTTP/1.1\r\nHost: {addr}\r\nTailscale-User-Login: {OWNER}\r\n\
         Origin: tauri://localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\
         Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\
         Sec-WebSocket-Protocol: observatory, bearer.{token}\r\n\r\n"
    );
    conn.write_all(request.as_bytes()).await.unwrap();
    let mut buf = vec![0u8; 2048];
    let n = tokio::time::timeout(std::time::Duration::from_secs(5), conn.read(&mut buf))
        .await
        .expect("an answer")
        .unwrap();
    let head = String::from_utf8_lossy(&buf[..n]).to_ascii_lowercase();
    assert!(head.starts_with("http/1.1 101"), "{head}");
    assert!(
        head.contains("sec-websocket-protocol: observatory\r\n"),
        "{head}"
    );
    assert!(!head.contains(&token.to_ascii_lowercase()), "{head}");
}
