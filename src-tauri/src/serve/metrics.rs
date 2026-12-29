//! Workflow metrics over HTTP (S79, metrics/): `POST /metrics` takes a batch
//! of events (the desktop's outbox, by curl through `tailscale serve`), and
//! `GET /metrics/summary?days=&app=&machine=` answers what they add up to
//! (the desktop's Metrics view, from the Mac). handle() has already let the
//! owner in, checked a token that was sent, and, when a page sent this,
//! that it's this server's page. The socket's `metrics_append` and
//! `metrics_summary` (commands.rs) do the same for the phone and the web build.

use axum::body::Body;
use axum::extract::Request;
use axum::http::{header, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use serde_json::Value;
use std::path::Path;

/// Plenty for a batch of 500.
const MAX_BODY: usize = 4 << 20;

pub fn is_route(path: &str) -> bool {
    path == "/metrics" || path.starts_with("/metrics/")
}

fn json(status: StatusCode, value: Value) -> Response {
    let mut res = (status, value.to_string()).into_response();
    res.headers_mut()
        .insert(header::CONTENT_TYPE, "application/json".parse().unwrap());
    res.headers_mut()
        .insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
    res
}

fn refuse(status: StatusCode, message: &str) -> Response {
    json(status, serde_json::json!({ "error": message }))
}

/// Append a `{batch, events}` this server was sent.
pub fn append(dir: &Path, body: &Value) -> Result<Value, String> {
    let batch = body.get("batch").and_then(Value::as_str);
    let events = body
        .get("events")
        .and_then(Value::as_array)
        .ok_or("A batch is {batch, events}.")?;
    let here = super::machines::get().here;
    let done = crate::metrics::append(dir, batch, events, Some(&here), crate::metrics::now_ms())?;
    serde_json::to_value(done).map_err(|e| e.to_string())
}

/// The summary for `days` (1 to 90), filtered to an app and a machine.
pub fn summary(
    dir: &Path,
    days: i64,
    app: Option<String>,
    machine: Option<String>,
) -> Result<Value, String> {
    let (app, machine) = (
        crate::metrics::filter(app)?,
        crate::metrics::filter(machine)?,
    );
    let s = crate::metrics::local_summary(
        dir,
        days,
        app.as_deref(),
        machine.as_deref(),
        crate::metrics::now_ms(),
    );
    serde_json::to_value(s).map_err(|e| e.to_string())
}

/// Keep the `{tasks}` another machine sent (outcomes/).
fn tasks(dir: &Path, body: &Value) -> Result<Value, String> {
    let rows = body.get("tasks").and_then(Value::as_array);
    let rows = rows.ok_or("Tasks are {tasks}.")?;
    let kept = crate::metrics::tasks::keep(dir, rows, crate::metrics::now_ms())?;
    Ok(serde_json::json!({ "kept": kept, "dropped": rows.len() - kept }))
}

/// The error alerts not put away.
pub fn alerts(dir: &Path) -> Result<Value, String> {
    let open = crate::metrics::alerts::open(dir, crate::metrics::now_ms())?;
    // The settings are beside the metrics' folder.
    let prefs = dir.with_file_name("desktop.json");
    let prefs = std::fs::read(prefs).unwrap_or_default();
    let prefs = serde_json::from_slice(&prefs).unwrap_or_default();
    let open = crate::metrics::alerts::told_here(open, &prefs);
    serde_json::to_value(open).map_err(|e| e.to_string())
}

/// Put the alert `{id}` away.
pub fn alert_away(dir: &Path, body: &Value) -> Result<Value, String> {
    let id = body.get("id").and_then(Value::as_str);
    let id = id.ok_or("Which alert is {id}.")?;
    crate::metrics::alerts::put_away(dir, id, crate::metrics::now_ms())?;
    Ok(Value::Null)
}

/// The weekly review's page (week/), after `body` is done when there's one.
/// What it keeps is beside the metrics folder.
pub fn week(dir: &Path, body: Option<&Value>) -> Result<Value, String> {
    let at = crate::week::Place {
        dir: dir.parent().unwrap_or(dir).to_path_buf(),
        metrics: dir.to_path_buf(),
    };
    let now = crate::metrics::now_ms();
    match body {
        Some(body) => crate::week::act(&at, body, now),
        None => crate::week::page(&at, now),
    }
}

/// Your merges by week (metrics/trend.rs). It asks GitHub, which takes seconds.
pub async fn trend(dir: &Path) -> Result<Value, String> {
    let dir = dir.to_path_buf();
    let read = move || crate::metrics::trend::here(&dir, crate::metrics::now_ms());
    let trend = tokio::task::spawn_blocking(read)
        .await
        .map_err(|e| e.to_string())??;
    serde_json::to_value(trend).map_err(|e| e.to_string())
}

fn query(req: &Request, key: &str) -> Option<String> {
    req.uri().query()?.split('&').find_map(|pair| {
        let (k, v) = pair.split_once('=')?;
        (k == key).then(|| v.to_string())
    })
}

pub async fn route(req: Request, dir: &Path) -> Response {
    let path = req.uri().path().to_string();
    match (req.method().clone(), path.as_str()) {
        (Method::POST, "/metrics" | "/metrics/tasks" | "/metrics/alerts/away" | "/metrics/week") => {
            let bytes = match axum::body::to_bytes(req.into_body(), MAX_BODY).await {
                Ok(b) => b,
                Err(_) => return refuse(StatusCode::PAYLOAD_TOO_LARGE, "Too big a batch."),
            };
            let Ok(body) = serde_json::from_slice::<Value>(&bytes) else {
                return refuse(StatusCode::BAD_REQUEST, "A batch is JSON.");
            };
            let done = match path.as_str() {
                "/metrics" => append(dir, &body),
                "/metrics/alerts/away" => alert_away(dir, &body),
                "/metrics/week" => week(dir, Some(&body)),
                _ => tasks(dir, &body),
            };
            match done {
                Ok(done) => json(StatusCode::OK, done),
                Err(e) => refuse(StatusCode::BAD_REQUEST, &e),
            }
        }
        (Method::GET, "/metrics/summary") => {
            let days = query(&req, "days")
                .and_then(|d| d.parse().ok())
                .unwrap_or(7);
            match summary(dir, days, query(&req, "app"), query(&req, "machine")) {
                Ok(s) => json(StatusCode::OK, s),
                Err(e) => refuse(StatusCode::BAD_REQUEST, &e),
            }
        }
        (Method::GET, "/metrics/alerts") => match alerts(dir) {
            Ok(a) => json(StatusCode::OK, a),
            Err(e) => refuse(StatusCode::BAD_REQUEST, &e),
        },
        (Method::GET, "/metrics/trend") => match trend(dir).await {
            Ok(t) => json(StatusCode::OK, t),
            Err(e) => refuse(StatusCode::BAD_REQUEST, &e),
        },
        (Method::GET, "/metrics/week") => match week(dir, None) {
            Ok(w) => json(StatusCode::OK, w),
            Err(e) => refuse(StatusCode::BAD_REQUEST, &e),
        },
        (
            _,
            "/metrics" | "/metrics/tasks" | "/metrics/summary" | "/metrics/alerts"
            | "/metrics/alerts/away" | "/metrics/week" | "/metrics/trend",
        ) => refuse(
            StatusCode::METHOD_NOT_ALLOWED,
            "POST /metrics, /metrics/tasks, /metrics/alerts/away, /metrics/week; GET /metrics/summary, /metrics/alerts, /metrics/week, /metrics/trend",
        ),
        _ => Response::builder()
            .status(StatusCode::NOT_FOUND)
            .body(Body::from("Not found"))
            .unwrap_or_else(|_| StatusCode::NOT_FOUND.into_response()),
    }
}

#[cfg(test)]
#[path = "metrics_tests.rs"]
mod tests;
