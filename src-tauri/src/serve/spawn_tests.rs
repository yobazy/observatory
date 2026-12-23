//! Another machine starting a thread here (S138): who's let in, and the
//! project and name it gets. Nothing here reaches a daemon: every case is
//! refused, or answered, before one would be asked.

use super::*;
use crate::serve::devices::Devices;
use crate::serve::{handle, App};
use axum::body::Body;
use axum::extract::State;
use std::path::PathBuf;

const OWNER: &str = "me@example.com";
const LOGIN: (&str, &str) = ("tailscale-user-login", OWNER);
const HOST: (&str, &str) = ("host", "pc.example.ts.net:7443");
const PAGE: (&str, &str) = ("origin", "https://pc.example.ts.net:7443");

fn app(name: &str) -> App {
    let dir = std::env::temp_dir().join(format!("obs-spawn-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    App {
        web: Arc::new(Some(PathBuf::from("/nonexistent"))),
        owner: Arc::new(OWNER.into()),
        push: None,
        devices: Arc::new(Devices::open(&dir)),
        apns: None,
        icon: Arc::new(crate::serve::icon::Icon::open(&std::env::temp_dir())),
        updates: None,
        metrics: Arc::new(std::env::temp_dir().join("obs-spawn-metrics")),
        n8n: crate::n8n::global(),
    }
}

async fn call(
    app: &App,
    method: &str,
    uri: &str,
    headers: &[(&str, &str)],
    body: &str,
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
    let said = serde_json::from_slice(&bytes)
        .unwrap_or(Value::String(String::from_utf8_lossy(&bytes).to_string()));
    (status, said)
}

/// A machine paired the way the Mac pairs: a code from the page, traded
/// with no Origin. Its token.
async fn paired(app: &App) -> String {
    let (_, offer) = call(app, "POST", "/pair/offer", &[LOGIN, HOST, PAGE], "null").await;
    let ask = json!({ "code": offer["code"], "name": "mac" }).to_string();
    let (status, got) = call(app, "POST", "/pair", &[LOGIN, HOST], &ask).await;
    assert_eq!(status, StatusCode::OK, "{got}");
    got["token"].as_str().unwrap().to_string()
}

#[tokio::test]
async fn only_a_paired_machine_through_the_owner_check_gets_in() {
    let app = app("who");
    let body = r#"{"project":"shop","kind":"claude","task":"say hi"}"#;
    // Not through tailscale serve, or another tailnet user: refused first.
    let (status, _) = call(&app, "POST", SPAWN, &[HOST], body).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = call(
        &app,
        "POST",
        SPAWN,
        &[("tailscale-user-login", "friend@example.com"), HOST],
        body,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    // The owner, from a page or a curl, but no machine's token.
    let refused =
        json!("Only a paired device starts threads here: pair it in its Settings › Machines.");
    for headers in [vec![LOGIN, HOST], vec![LOGIN, HOST, PAGE]] {
        let (status, said) = call(&app, "POST", SPAWN, &headers, body).await;
        assert_eq!((status, said), (StatusCode::FORBIDDEN, refused.clone()));
        let (status, _) = call(&app, "GET", PROJECTS, &headers, "").await;
        assert_eq!(status, StatusCode::FORBIDDEN);
    }
    // A token that isn't (or is no longer) paired.
    let (status, _) = call(
        &app,
        "POST",
        SPAWN,
        &[LOGIN, HOST, ("authorization", "Bearer nope")],
        body,
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn a_paired_machines_bad_asks_are_refused_before_the_daemon() {
    let app = app("bad");
    let token = paired(&app).await;
    let bearer = format!("Bearer {token}");
    let headers = [LOGIN, HOST, ("authorization", bearer.as_str())];
    let (status, said) = call(
        &app,
        "POST",
        SPAWN,
        &headers,
        r#"{"project":"shop","kind":"claude","task":"  "}"#,
    )
    .await;
    assert_eq!(
        (status, said),
        (StatusCode::BAD_REQUEST, json!("A thread needs a task."))
    );
    let (status, said) = call(
        &app,
        "POST",
        SPAWN,
        &headers,
        r#"{"project":"shop","kind":"pi","task":"x"}"#,
    )
    .await;
    assert_eq!(
        (status, said),
        (
            StatusCode::BAD_REQUEST,
            json!("--kind is claude or codex, not pi.")
        )
    );
    // From a machine whose command didn't check it first (S139).
    let (status, said) = call(
        &app,
        "POST",
        SPAWN,
        &headers,
        r#"{"project":"shop","kind":"codex","task":"x","effort":"loud"}"#,
    )
    .await;
    assert_eq!(
        (status, said),
        (
            StatusCode::BAD_REQUEST,
            json!("--effort for codex is minimal, low, medium, high or xhigh, not loud.")
        )
    );
    let (status, _) = call(&app, "POST", SPAWN, &headers, "not json").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _) = call(&app, "GET", SPAWN, &headers, "").await;
    assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
}

fn project(id: &str, name: &str, order: i64) -> nebula_core::Project {
    nebula_core::Project {
        id: nebula_core::ProjectId(id.into()),
        name: name.into(),
        repo_path: PathBuf::from(format!("/home/me/Programming/{name}")),
        sort_order: order,
    }
}

#[test]
fn an_unknown_project_is_refused_with_the_names_there() {
    let projects = [
        project("p2", "shop", 2),
        project("p1", "demo-api", 1),
        project("p3", "Blog", 3),
    ];
    assert_eq!(pick_project(&projects, "SHOP", "pc").unwrap().id.0, "p2");
    assert_eq!(pick_project(&projects, " blog ", "pc").unwrap().id.0, "p3");
    assert_eq!(
        pick_project(&projects, "shp", "pc").unwrap_err(),
        "No project called shp on pc. Projects there: demo-api, shop, Blog."
    );
    assert_eq!(
        pick_project(&[], "shop", "pc").unwrap_err(),
        "pc has no projects yet."
    );
}

#[test]
fn a_new_thread_takes_the_first_free_agent_name_in_its_worktree() {
    assert_eq!(next_name(&[]), "agent-1");
    assert_eq!(next_name(&["agent-1", "agent-3", "Cart fix"]), "agent-2");
}
