//! The serve's n8n commands (S148), through the socket a paired phone uses,
//! with an instance read from the fixtures (n8n/tests.rs `Fake`): never the
//! network, and never the key in an answer.

use super::*;
use crate::n8n::store::{self, Entry};
use crate::n8n::tests::Fake;
use crate::serve::{auth, devices, handle, pairing, App};
use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::StatusCode;
use axum::Router;
use serde_json::json;
use std::path::PathBuf;
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const OWNER: &str = "me@example.com";
const KEY: &str = "k-secret";
const ID: &str = "n8n.example.ts.net_5678";

fn temp(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("obs-serve-n8n-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    dir
}

/// A serve's n8n with one instance kept and read once from the fixtures.
fn n8n_read(dir: &std::path::Path) -> &'static N8n {
    let n8n: &'static N8n = Box::leak(Box::new(N8n::new(dir.to_path_buf())));
    let entry = Entry {
        id: ID.into(),
        base_url: "https://n8n.example.ts.net:5678".into(),
        added_at: 1,
        health: crate::n8n::health::Health::Ok,
        checked_at: None,
    };
    store::change(dir, |l| l.push(entry.clone())).unwrap();
    n8n.read_with(&entry, &Fake::default(), Default::default(), 1_000)
        .expect("read");
    n8n
}

fn app(name: &str, n8n: &'static N8n) -> App {
    App {
        web: Arc::new(Some(PathBuf::from("/nonexistent"))),
        owner: Arc::new(OWNER.into()),
        push: None,
        devices: Arc::new(devices::Devices::open(&temp(&format!("{name}-devices")))),
        apns: None,
        icon: Arc::new(crate::serve::icon::Icon::open(&std::env::temp_dir())),
        updates: None,
        metrics: Arc::new(temp(&format!("{name}-metrics"))),
        n8n,
    }
}

/// A WebSocket text frame from a client: masked, as RFC 6455 says.
fn frame(text: &str) -> Vec<u8> {
    let data = text.as_bytes();
    let mask = [7u8, 1, 9, 3];
    let mut out = vec![0x81];
    if data.len() < 126 {
        out.push(0x80 | data.len() as u8);
    } else {
        out.push(0x80 | 126);
        out.extend_from_slice(&(data.len() as u16).to_be_bytes());
    }
    out.extend_from_slice(&mask);
    out.extend(data.iter().enumerate().map(|(i, b)| b ^ mask[i % 4]));
    out
}

/// The text frames in what the server sent, after its handshake; the
/// length of what's whole.
fn frames(buf: &[u8]) -> (Vec<String>, usize) {
    let mut out = Vec::new();
    let mut at = 0;
    while buf.len() >= at + 2 {
        let mut len = (buf[at + 1] & 0x7f) as usize;
        let mut head = 2;
        if len == 126 {
            if buf.len() < at + 4 {
                break;
            }
            len = u16::from_be_bytes([buf[at + 2], buf[at + 3]]) as usize;
            head = 4;
        } else if len == 127 {
            if buf.len() < at + 10 {
                break;
            }
            len = u64::from_be_bytes(buf[at + 2..at + 10].try_into().unwrap()) as usize;
            head = 10;
        }
        if buf.len() < at + head + len {
            break;
        }
        out.push(String::from_utf8_lossy(&buf[at + head..at + head + len]).into_owned());
        at += head + len;
    }
    (out, at)
}

/// Upgrade to the socket with `token` as a paired app's webview sends it,
/// ask `request`, and give the answer with its id.
async fn ask_over_socket(app: App, token: &str, request: serde_json::Value) -> serde_json::Value {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let router = Router::new().fallback(handle).with_state(app);
    tokio::spawn(async move {
        let _ = axum::serve(listener, router).await;
    });
    let mut conn = tokio::net::TcpStream::connect(addr).await.unwrap();
    let hello = format!(
        "GET /ws HTTP/1.1\r\nHost: {addr}\r\nTailscale-User-Login: {OWNER}\r\n\
         Origin: tauri://localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\
         Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\
         Sec-WebSocket-Protocol: observatory, bearer.{token}\r\n\r\n"
    );
    conn.write_all(hello.as_bytes()).await.unwrap();
    let mut buf = Vec::new();
    let mut chunk = vec![0u8; 1 << 16];
    let wait = std::time::Duration::from_secs(5);
    let end = loop {
        let n = tokio::time::timeout(wait, conn.read(&mut chunk))
            .await
            .unwrap()
            .unwrap();
        buf.extend_from_slice(&chunk[..n]);
        if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break i + 4;
        }
    };
    assert!(
        buf.starts_with(b"HTTP/1.1 101"),
        "{}",
        String::from_utf8_lossy(&buf)
    );
    buf.drain(..end);
    conn.write_all(&frame(&request.to_string())).await.unwrap();
    let id = request["id"].clone();
    loop {
        let (texts, used) = frames(&buf);
        for t in texts {
            let v: serde_json::Value = serde_json::from_str(&t).unwrap();
            if v.get("id") == Some(&id) {
                return v;
            }
        }
        buf.drain(..used);
        let n = tokio::time::timeout(wait, conn.read(&mut chunk))
            .await
            .unwrap()
            .unwrap();
        assert!(n > 0, "the socket closed before its answer");
        buf.extend_from_slice(&chunk[..n]);
    }
}

#[tokio::test]
async fn a_paired_device_gets_the_snapshot_and_an_unpaired_one_is_refused() {
    let dir = temp("socket");
    let n8n = n8n_read(&dir);
    let app = app("socket", n8n);
    let code = app.devices.offer(pairing::now()).unwrap();
    let token = app.devices.pair(&code, "iPhone", pairing::now()).unwrap().1;

    // Unpaired: a made-up token is 401, and a page from elsewhere with no
    // token is 403, before any command is read.
    for (headers, want) in [
        (
            vec![
                (auth::LOGIN, OWNER),
                ("host", "pc.example.ts.net:7443"),
                ("origin", "tauri://localhost"),
                ("sec-websocket-protocol", "observatory, bearer.made-up"),
            ],
            StatusCode::UNAUTHORIZED,
        ),
        (
            vec![
                (auth::LOGIN, OWNER),
                ("host", "pc.example.ts.net:7443"),
                ("origin", "http://localhost:1420"),
            ],
            StatusCode::FORBIDDEN,
        ),
    ] {
        let mut req = Request::builder().uri("/ws");
        for (k, v) in headers {
            req = req.header(k, v);
        }
        let res = handle(State(app.clone()), req.body(Body::empty()).unwrap()).await;
        assert_eq!(res.status(), want);
    }

    // Paired: the workflows, as read, over the socket.
    let got = ask_over_socket(
        app.clone(),
        &token,
        json!({ "id": 1, "cmd": "n8n_snapshot", "args": { "id": ID } }),
    )
    .await;
    let snap = &got["ok"];
    assert_eq!(snap["id"], ID);
    assert_eq!(snap["health"], "ok");
    let names: Vec<&str> = snap["workflows"]
        .as_array()
        .unwrap()
        .iter()
        .map(|w| w["name"].as_str().unwrap())
        .collect();
    assert_eq!(
        names,
        [
            "Ingest RSS feeds",
            "Summarise with Ollama",
            "Nightly store to Postgres"
        ]
    );
    let ingest = snap["workflows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|w| w["id"] == "wf1")
        .unwrap();
    assert_eq!(ingest["executions"][1]["status"], "error");
    assert_eq!(ingest["executions"][1]["failedNode"], "Parse items");
    assert!(!got.to_string().contains(KEY));
}

/// n8n answering Connect's test call. Only the off-macOS test below uses it.
#[cfg(not(target_os = "macos"))]
struct Answers;

#[cfg(not(target_os = "macos"))]
impl crate::n8n::client::Fetch for Answers {
    fn get(&self, _path: &str) -> Result<crate::n8n::client::Reply, String> {
        Ok(crate::n8n::client::Reply {
            status: 200,
            body: r#"{"data":[],"nextCursor":null}"#.into(),
            retry_after: None,
        })
    }
}

// Off macOS, where the key goes to a file and not the Keychain (pc's case).
#[cfg(not(target_os = "macos"))]
#[tokio::test]
async fn the_key_goes_in_once_and_no_answer_carries_it() {
    let dir = temp("key");
    let n8n: &'static N8n = Box::leak(Box::new(N8n::new(dir.clone())));
    // Connect, as `n8n_connect` does once its address and key are read.
    let entry = n8n
        .connect_with("https://n8n.example.ts.net:5678".into(), KEY, &Answers)
        .unwrap();
    assert!(!serde_json::to_string(&entry).unwrap().contains(KEY));
    assert_eq!(store::key(&dir, &entry.id).as_deref(), Some(KEY));
    n8n.read_with(&entry, &Fake::default(), Default::default(), 1_000);
    for (cmd, args) in [
        ("n8n_instances", json!({})),
        ("n8n_snapshot", json!({ "id": entry.id })),
        ("n8n_dismissed", json!({ "id": entry.id })),
    ] {
        let reply = call(cmd, &args, n8n).await.expect(cmd);
        let text = serde_json::to_string(&reply).unwrap();
        assert!(reply.is_ok(), "{cmd}: {text}");
        assert!(!text.contains(KEY), "{cmd}: {text}");
    }
    // A key that isn't one is refused without saying it back, and so is a
    // key sent as the wrong type.
    for key in [json!("k-secret with spaces"), json!({ "k-secret": 1 })] {
        let reply = call(
            "n8n_connect",
            &json!({ "url": "https://n8n.example.ts.net", "key": key }),
            n8n,
        )
        .await
        .unwrap();
        let text = serde_json::to_string(&reply).unwrap();
        assert!(reply.is_err() && !text.contains(KEY), "{text}");
    }
    // Nothing kept beside the key file holds it.
    for file in ["n8n.json", "n8n-dismissed.json"] {
        let kept = std::fs::read_to_string(dir.join(file)).unwrap_or_default();
        assert!(!kept.contains(KEY), "{file}");
    }
    // Commands that aren't n8n's are left to the rest.
    assert!(call("ping", &json!({}), n8n).await.is_none());
}

#[tokio::test]
async fn a_dismissal_through_the_serve_is_kept_and_forgotten_with_its_instance() {
    let dir = temp("dismiss");
    let n8n = n8n_read(&dir);
    let got = call(
        "n8n_dismiss",
        &json!({ "id": ID, "workflowId": "wf1", "executionId": "1007" }),
        n8n,
    )
    .await
    .unwrap();
    assert_eq!(got, Ok(json!({ "wf1": "1007" })));
    let got = call("n8n_dismissed", &json!({ "id": ID }), n8n)
        .await
        .unwrap();
    assert_eq!(got, Ok(json!({ "wf1": "1007" })));
    // Kept on disk, so a restart (and the other phone) sees it.
    assert_eq!(
        dismissed(&dir, ID).get("wf1").map(String::as_str),
        Some("1007")
    );
    // Another instance's are its own.
    assert_eq!(
        call("n8n_dismissed", &json!({ "id": "other" }), n8n)
            .await
            .unwrap(),
        Ok(json!({}))
    );
    // Removing the instance forgets them.
    call("n8n_remove", &json!({ "id": ID }), n8n)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(dismissed(&dir, ID), Dismissed::new());
    assert_eq!(
        call("n8n_instances", &json!({}), n8n).await.unwrap(),
        Ok(json!([]))
    );
}
