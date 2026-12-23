//! Pairing and the device token, through the server's own `handle`, as a
//! phone and a page reach it.

use super::*;
use crate::serve::{handle, App};
use axum::body::Body;
use axum::extract::State;
use std::path::PathBuf;

const OWNER: &str = "me@example.com";
const LOGIN: (&str, &str) = ("tailscale-user-login", OWNER);
const HOST: (&str, &str) = ("host", "pc.example.ts.net:7443");
const PAGE: (&str, &str) = ("origin", "https://pc.example.ts.net:7443");

fn app(name: &str) -> App {
    let dir = std::env::temp_dir().join(format!("obs-pairing-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    App {
        web: Arc::new(Some(PathBuf::from("/nonexistent"))),
        owner: Arc::new(OWNER.into()),
        push: None,
        devices: Arc::new(Devices::open(&dir)),
        apns: None,
        icon: Arc::new(crate::serve::icon::Icon::open(&std::env::temp_dir())),
        updates: None,
        metrics: Arc::new(std::env::temp_dir().join("obs-pairing-metrics")),
        n8n: crate::n8n::global(),
    }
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
    let req = req.body(Body::from(body.to_string())).unwrap();
    let res = handle(State(app.clone()), req).await;
    let status = res.status();
    let bytes = axum::body::to_bytes(res.into_body(), 1 << 20)
        .await
        .unwrap();
    (
        status,
        serde_json::from_slice(&bytes)
            .unwrap_or(Value::String(String::from_utf8_lossy(&bytes).to_string())),
    )
}

/// Pair a phone the way the app does: the page makes a code, the phone
/// (no Origin) trades it. Its id and token.
async fn paired(app: &App) -> (String, String) {
    let (status, offer) = call(
        app,
        "POST",
        "/pair/offer",
        &[LOGIN, HOST, PAGE],
        Value::Null,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{offer}");
    let code = offer["code"].as_str().unwrap().to_string();
    let (status, got) = call(
        app,
        "POST",
        "/pair",
        &[LOGIN, HOST],
        json!({ "code": code, "name": "iPhone" }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{got}");
    assert_eq!(got["name"], "iPhone");
    (
        got["id"].as_str().unwrap().into(),
        got["token"].as_str().unwrap().into(),
    )
}

fn register_body() -> Value {
    json!({ "deviceToken": "ab".repeat(32), "sandbox": true })
}

#[tokio::test]
async fn an_offer_gives_a_code_and_a_link_to_the_address_it_came_in_on() {
    let app = app("offer");
    let (status, offer) = call(
        &app,
        "POST",
        "/pair/offer",
        &[
            LOGIN,
            ("host", "127.0.0.1:7420"),
            ("x-forwarded-host", "PC.example.ts.net:7443"),
            PAGE,
        ],
        Value::Null,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let code = offer["code"].as_str().unwrap();
    assert_eq!(code.len(), 9);
    assert_eq!(&code[4..5], "-");
    assert_eq!(offer["host"], "pc.example.ts.net:7443");
    assert_eq!(
        offer["link"],
        format!(
            "observatory://pair?host=pc.example.ts.net:7443&code={}",
            code.replace('-', "")
        )
    );
}

#[tokio::test]
async fn a_code_is_made_only_from_the_page_or_a_paired_app() {
    let app = app("offer-refused");
    for (headers, why) in [
        (vec![LOGIN, HOST], "no origin"),
        (
            vec![LOGIN, HOST, ("origin", "https://evil.example")],
            "another site",
        ),
        (vec![HOST, PAGE], "no tailnet login"),
        (
            vec![("tailscale-user-login", "friend@example.com"), HOST, PAGE],
            "another user",
        ),
    ] {
        let (status, _) = call(&app, "POST", "/pair/offer", &headers, Value::Null).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{why}");
    }
    let (_, token) = paired(&app).await;
    let bearer = format!("Bearer {token}");
    let (status, _) = call(
        &app,
        "POST",
        "/pair/offer",
        &[LOGIN, HOST, ("authorization", &bearer)],
        Value::Null,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn the_paired_app_reaches_the_page_only_routes_with_its_token() {
    let app = app("bearer");
    let (id, token) = paired(&app).await;
    let bearer = format!("Bearer {token}");
    // No Origin: the token stands in for the page.
    let (status, got) = call(
        &app,
        "POST",
        "/push/apns",
        &[LOGIN, HOST, ("authorization", &bearer)],
        register_body(),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{got}");
    assert_eq!(got, json!({ "apns": false }));
    let kept = &app.devices.list()[0];
    assert_eq!(
        (kept.id.as_str(), kept.apns_sandbox),
        (id.as_str(), Some(true))
    );
    assert_eq!(kept.apns.as_deref(), Some("ab".repeat(32).as_str()));
    // Dictation lets it past the gate, to say it isn't set up here.
    let (status, _) = call(
        &app,
        "POST",
        "/transcribe",
        &[LOGIN, HOST, ("authorization", &bearer)],
        Value::Null,
    )
    .await;
    assert_ne!(status, StatusCode::FORBIDDEN);
    assert_ne!(status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn a_token_never_stands_in_for_the_tailnet_owner() {
    let app = app("refusals");
    let (id, token) = paired(&app).await;
    let bearer = format!("Bearer {token}");
    let auth = ("authorization", bearer.as_str());
    for (headers, want, why) in [
        (vec![HOST], StatusCode::FORBIDDEN, "no token, no login"),
        (vec![LOGIN, HOST], StatusCode::FORBIDDEN, "no token"),
        (
            vec![LOGIN, HOST, PAGE],
            StatusCode::FORBIDDEN,
            "the page, which isn't a paired app",
        ),
        (
            vec![LOGIN, HOST, ("authorization", "Bearer made-up")],
            StatusCode::UNAUTHORIZED,
            "a bad token",
        ),
        (
            vec![LOGIN, HOST, ("authorization", "Basic abc")],
            StatusCode::FORBIDDEN,
            "not a bearer token",
        ),
        (
            vec![HOST, auth],
            StatusCode::FORBIDDEN,
            "a good token without a tailnet login",
        ),
        (
            vec![("tailscale-user-login", "friend@example.com"), HOST, auth],
            StatusCode::FORBIDDEN,
            "a good token from another tailnet user",
        ),
    ] {
        let (status, _) = call(&app, "POST", "/push/apns", &headers, register_body()).await;
        assert_eq!(status, want, "{why}");
    }
    assert_eq!(app.devices.list()[0].apns, None);
    // Revoked: refused everywhere, the static files included.
    let (status, _) = call(
        &app,
        "DELETE",
        &format!("/pair/devices/{id}"),
        &[LOGIN, HOST, PAGE],
        Value::Null,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    for (method, uri) in [("POST", "/push/apns"), ("GET", "/hello"), ("GET", "/")] {
        let (status, _) = call(&app, method, uri, &[LOGIN, HOST, auth], register_body()).await;
        assert_eq!(
            status,
            StatusCode::UNAUTHORIZED,
            "{method} {uri} once revoked"
        );
    }
}

#[tokio::test]
async fn revoking_a_device_closes_its_open_sockets_only() {
    let app = app("kick");
    let (id, _) = paired(&app).await;
    let (other, _) = paired(&app).await;
    let mine = hold_socket(&id);
    let theirs = hold_socket(&other);
    // A device this app's list doesn't hold, as another test's isn't.
    let elsewhere = hold_socket("paired-elsewhere");
    let (status, _) = call(
        &app,
        "DELETE",
        &format!("/pair/devices/{id}"),
        &[LOGIN, HOST, PAGE],
        Value::Null,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    tokio::time::timeout(std::time::Duration::from_secs(1), mine.kick.notified())
        .await
        .expect("the revoked device's socket is told to close");
    for (held, whose) in [
        (&theirs, "the other device's"),
        (&elsewhere, "a device's from another list"),
    ] {
        let kicked =
            tokio::time::timeout(std::time::Duration::from_millis(100), held.kick.notified()).await;
        assert!(kicked.is_err(), "{whose} socket stays");
    }
    let (status, _) = call(
        &app,
        "DELETE",
        &format!("/pair/devices/{id}"),
        &[LOGIN, HOST, PAGE],
        Value::Null,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn a_device_is_revoked_only_from_the_page_or_a_paired_app() {
    let app = app("revoke-refused");
    let (id, _) = paired(&app).await;
    let uri = format!("/pair/devices/{id}");
    let (status, _) = call(&app, "DELETE", &uri, &[LOGIN, HOST], Value::Null).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = call(
        &app,
        "DELETE",
        &uri,
        &[LOGIN, HOST, ("origin", "https://evil.example")],
        Value::Null,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(app.devices.list().len(), 1);
}

#[tokio::test]
async fn the_list_shows_devices_without_their_secrets() {
    let app = app("list");
    let (id, token) = paired(&app).await;
    let (status, list) = call(&app, "GET", "/pair/devices", &[LOGIN, HOST], Value::Null).await;
    assert_eq!(status, StatusCode::OK);
    let row = &list[0];
    assert_eq!(row["id"], id.as_str());
    assert_eq!(row["name"], "iPhone");
    assert_eq!(row["notifications"], false);
    assert!(row.get("hash").is_none());
    assert!(!list.to_string().contains(&token));
}

#[tokio::test]
async fn a_page_from_another_site_cant_trade_a_code() {
    let app = app("trade-cross");
    let (_, offer) = call(
        &app,
        "POST",
        "/pair/offer",
        &[LOGIN, HOST, PAGE],
        Value::Null,
    )
    .await;
    let body = json!({ "code": offer["code"], "name": "evil" });
    let (status, _) = call(
        &app,
        "POST",
        "/pair",
        &[LOGIN, HOST, ("origin", "https://evil.example")],
        body.clone(),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, said) = call(
        &app,
        "POST",
        "/pair",
        &[LOGIN, HOST],
        json!({ "code": "nope" }),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert!(said.as_str().unwrap().contains("pairing code"));
    // The code still works for the phone.
    let (status, _) = call(&app, "POST", "/pair", &[LOGIN, HOST], body).await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn hello_says_what_this_server_is_and_who_is_asking() {
    let app = app("hello");
    let (_, got) = call(&app, "GET", "/hello", &[LOGIN, HOST], Value::Null).await;
    assert_eq!(got["app"], "observatory");
    assert_eq!(got["version"], env!("CARGO_PKG_VERSION"));
    assert_eq!(got["protocol"], PROTOCOL);
    assert_eq!(got["nebulaProtocol"], nebula_core::PROTOCOL_VERSION);
    assert_eq!(got["socket"], "/ws");
    assert_eq!(got["features"]["apns"], false);
    assert_eq!(got["device"], Value::Null);
    let (id, token) = paired(&app).await;
    let bearer = format!("Bearer {token}");
    let (status, got) = call(
        &app,
        "GET",
        "/hello",
        &[LOGIN, HOST, ("authorization", &bearer)],
        Value::Null,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(got["device"]["id"], id.as_str());
    assert_eq!(got["device"]["name"], "iPhone");
}

#[tokio::test]
async fn the_desktops_own_requests_get_past_the_owner_and_page_checks() {
    // Settings › Machines › This Mac (S74) asks its own server on 127.0.0.1
    // for a code and the devices, as tailscale serve would pass it on.
    let app = app("desktop");
    let asked = |public: Option<&str>| -> Vec<(String, String)> {
        crate::phone_serve::admin_headers(7420, OWNER, public)
            .into_iter()
            .map(|(k, v)| (k.to_ascii_lowercase(), v))
            .collect()
    };
    let with = asked(Some("mac.example.ts.net:7443"));
    let pairs: Vec<(&str, &str)> = with.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();
    let (status, offer) = call(&app, "POST", "/pair/offer", &pairs, Value::Null).await;
    assert_eq!(status, StatusCode::OK, "{offer}");
    let link = offer["link"].as_str().unwrap();
    assert!(
        link.starts_with("observatory://pair?host=mac.example.ts.net:7443&code="),
        "{link}"
    );
    let without = asked(None);
    let pairs: Vec<(&str, &str)> = without
        .iter()
        .map(|(k, v)| (k.as_str(), v.as_str()))
        .collect();
    let (status, list) = call(&app, "GET", "/pair/devices", &pairs, Value::Null).await;
    assert_eq!((status, list), (StatusCode::OK, json!([])));
    // Another login, the same way: refused.
    let other: Vec<(&str, &str)> = pairs
        .iter()
        .map(|&(k, v)| {
            if k == "tailscale-user-login" {
                (k, "friend@example.com")
            } else {
                (k, v)
            }
        })
        .collect();
    let (status, _) = call(&app, "POST", "/pair/offer", &other, Value::Null).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}
