//! `POST /metrics` and `GET /metrics/summary` through the server's own
//! `handle`, as the desktop's curl, a page and the phone reach them.

use crate::serve::devices::Devices;
use crate::serve::{handle, App};
use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::StatusCode;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::Arc;

const OWNER: &str = "me@example.com";
const LOGIN: (&str, &str) = ("tailscale-user-login", OWNER);
const HOST: (&str, &str) = ("host", "pc.example.ts.net:7443");
const PAGE: (&str, &str) = ("origin", "https://pc.example.ts.net:7443");

fn app(name: &str) -> (App, PathBuf) {
    let dir = std::env::temp_dir().join(format!("obs-serve-metrics-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let app = App {
        web: Arc::new(Some(PathBuf::from("/nonexistent"))),
        owner: Arc::new(OWNER.into()),
        push: None,
        devices: Arc::new(Devices::open(&dir.join("devices"))),
        apns: None,
        icon: Arc::new(crate::serve::icon::Icon::open(&std::env::temp_dir())),
        updates: None,
        metrics: Arc::new(dir.join("metrics")),
        n8n: crate::n8n::global(),
    };
    (app, dir)
}

async fn call(
    app: &App,
    method: &str,
    uri: &str,
    headers: &[(&str, &str)],
    body: Value,
) -> (StatusCode, Value) {
    let mut req = Request::builder().method(method).uri(uri);
    for (k, v) in headers {
        req = req.header(*k, *v);
    }
    let res = handle(
        State(app.clone()),
        req.body(Body::from(body.to_string())).unwrap(),
    )
    .await;
    let status = res.status();
    let bytes = axum::body::to_bytes(res.into_body(), 1 << 20)
        .await
        .unwrap();
    (
        status,
        serde_json::from_slice(&bytes)
            .unwrap_or(Value::String(String::from_utf8_lossy(&bytes).into())),
    )
}

fn batch(id: &str) -> Value {
    let now = crate::metrics::now_ms();
    json!({
        "batch": id,
        "events": [
            { "t": now, "app": "desktop", "sid": "d1", "k": "action", "n": "task.start", "ok": true },
            { "t": now, "app": "desktop", "sid": "d1", "k": "action", "n": "/Users/me/secret" },
        ],
    })
}

/// Every event kept in the folder.
fn kept(dir: &std::path::Path) -> Vec<Value> {
    let now = crate::metrics::now_ms();
    crate::metrics::read(&dir.join("metrics"), now - 86_400_000, now + 86_400_000)
}

#[tokio::test]
async fn posting_metrics_takes_the_owner_or_a_paired_phone_and_no_one_else() {
    let (app, dir) = app("auth");
    let bearer = |t: &str| format!("Bearer {t}");
    let made_up = bearer("not-a-token");
    for (headers, status, why) in [
        (vec![HOST], StatusCode::FORBIDDEN, "no tailnet login"),
        (
            vec![("tailscale-user-login", "friend@example.com"), HOST],
            StatusCode::FORBIDDEN,
            "another user",
        ),
        (
            vec![LOGIN, HOST, ("origin", "https://evil.example")],
            StatusCode::FORBIDDEN,
            "another site's page",
        ),
        (
            vec![LOGIN, HOST, ("authorization", made_up.as_str())],
            StatusCode::UNAUTHORIZED,
            "a made-up token",
        ),
    ] {
        let (got, body) = call(&app, "POST", "/metrics", &headers, batch("refused")).await;
        assert_eq!(got, status, "{why}: {body}");
    }
    assert!(kept(&dir).is_empty(), "nothing refused was written");

    // The desktop's curl through tailscale serve: the owner, no Origin.
    let (got, body) = call(&app, "POST", "/metrics", &[LOGIN, HOST], batch("curl1")).await;
    assert_eq!(got, StatusCode::OK, "{body}");
    assert_eq!(body, json!({ "kept": 1, "dropped": 1 }));
    let events = kept(&dir);
    assert_eq!(events.len(), 1);
    assert_eq!(events[0]["n"], "task.start");
    // Sent again after a lost answer: taken once.
    let (_, body) = call(&app, "POST", "/metrics", &[LOGIN, HOST], batch("curl1")).await;
    assert_eq!(body, json!({ "kept": 0, "dropped": 0, "duplicate": true }));
    // This server's own page.
    let (got, _) = call(
        &app,
        "POST",
        "/metrics",
        &[LOGIN, HOST, PAGE],
        batch("page1"),
    )
    .await;
    assert_eq!(got, StatusCode::OK);

    // A paired phone, with no Origin.
    let now = crate::serve::pairing::now();
    let code = app.devices.offer(now).unwrap();
    let (_, token) = app.devices.pair(&code, "iPhone", now).unwrap();
    let auth = bearer(&token);
    let (got, body) = call(
        &app,
        "POST",
        "/metrics",
        &[LOGIN, HOST, ("authorization", auth.as_str())],
        batch("phone1"),
    )
    .await;
    assert_eq!(got, StatusCode::OK, "{body}");
    assert_eq!(kept(&dir).len(), 3);

    // And the summary, for the Mac's Metrics view.
    let (got, s) = call(
        &app,
        "GET",
        "/metrics/summary?days=7&app=desktop",
        &[LOGIN, HOST],
        Value::Null,
    )
    .await;
    assert_eq!(got, StatusCode::OK, "{s}");
    assert_eq!(s["events"], 3);
    assert_eq!(s["source"], "local");
    assert_eq!(
        s["workflows"][0],
        json!({ "app": "desktop", "name": "task.start", "count": 3, "failed": 0 })
    );
    let (got, _) = call(
        &app,
        "GET",
        "/metrics/summary?app=Desktop",
        &[LOGIN, HOST],
        Value::Null,
    )
    .await;
    assert_eq!(got, StatusCode::BAD_REQUEST);
    let (got, _) = call(&app, "GET", "/metrics/summary", &[HOST], Value::Null).await;
    assert_eq!(got, StatusCode::FORBIDDEN);
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn another_machines_tasks_are_kept_by_the_same_rules() {
    let (app, dir) = app("tasks");
    let now = crate::metrics::now_ms();
    let row = |agent: &str| {
        json!({
            "id": format!("t-{}", agent.len()), "m": "mac", "p": "a1", "from": now - 9_000, "t": now - 1_000,
            "end": "merged", "agent": agent, "whole": true, "threads": 1, "workMs": 1, "waits": 0,
            "waitMs": 0, "said": 0, "back": 0, "nudged": 0, "satMs": 0, "reviews": 0, "fails": 0,
        })
    };
    let body = json!({ "tasks": [row("claude"), row("Fix the login page")] });
    let post = |headers: Vec<(&'static str, &'static str)>, body: Value| {
        let app = &app;
        async move { call(app, "POST", "/metrics/tasks", &headers, body).await }
    };
    assert_eq!(
        post(vec![HOST], body.clone()).await.0,
        StatusCode::FORBIDDEN
    );
    let got = post(vec![LOGIN, HOST], body).await;
    assert_eq!(got, (StatusCode::OK, json!({ "kept": 1, "dropped": 1 })));
    assert_eq!(
        post(vec![LOGIN, HOST], json!({ "events": [] })).await.0,
        StatusCode::BAD_REQUEST
    );
    let (_, sum) = call(&app, "GET", "/metrics/summary", &[LOGIN, HOST], Value::Null).await;
    assert_eq!(sum["tasks"]["merged"], 1);
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn an_alert_put_away_on_one_device_is_away_for_all() {
    let (app, dir) = app("alerts");
    let now = crate::metrics::now_ms();
    let day = crate::metrics::DAY_MS;
    let ev = |t: i64, k: &str| json!({ "t": t, "app": "desktop", "sid": "d1", "k": k, "n": "js" });
    let mut events: Vec<Value> = (1..5)
        .map(|d| ev(now - d * day - 60_000, "screen"))
        .collect();
    events.extend((0..6).map(|i| ev(now - 1_000 - i, "error")));
    let head = [LOGIN, HOST];
    call(
        &app,
        "POST",
        "/metrics",
        &head,
        json!({ "batch": "a", "events": events }),
    )
    .await;
    let (status, got) = call(&app, "GET", "/metrics/alerts", &head, Value::Null).await;
    assert_eq!(
        (status, got[0]["count"].as_i64()),
        (StatusCode::OK, Some(6))
    );
    let id = got[0]["id"].clone();
    let away = |headers: Vec<(&'static str, &'static str)>, body: Value| {
        let app = &app;
        async move {
            call(app, "POST", "/metrics/alerts/away", &headers, body)
                .await
                .0
        }
    };
    assert_eq!(
        away(vec![HOST], json!({ "id": id })).await,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        away(vec![LOGIN, HOST], json!({})).await,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        away(vec![LOGIN, HOST], json!({ "id": id })).await,
        StatusCode::OK
    );
    let (_, got) = call(&app, "GET", "/metrics/alerts", &head, Value::Null).await;
    assert_eq!(got, json!([]));
    let _ = std::fs::remove_dir_all(&dir);
}
