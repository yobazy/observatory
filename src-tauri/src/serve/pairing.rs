//! Pairing's routes (S55), once mod.rs has let a request in:
//!
//! - `POST /pair/offer` (the page, or a paired app): a new code, and the
//!   `observatory://pair?host=…&code=…` link for it.
//! - `POST /pair` `{code, name}` (the phone, which has no token yet; the
//!   tailnet owner check still applies): the device and its token, once.
//! - `GET /pair/devices`: the paired devices. `DELETE /pair/devices/<id>`
//!   revokes one and closes its open sockets.
//! - `GET /hello`: what a native client needs to know when it connects.
//!
//! Sockets opened with a device token are kept here by device, so a revoke
//! (from a route, or from `observatory pair --revoke`, which the watcher
//! below sees in the file) closes them.

use super::devices::{show_code, Device, Devices, OFFER_TTL};
use axum::extract::Request;
use axum::http::{header, HeaderMap, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use tokio::sync::Notify;

/// The `observatory serve` protocol a native client speaks: `/ws`'s
/// `{id, cmd, args}` and `{event, payload}`, these routes, and `/push/apns`.
pub const PROTOCOL: u32 = 1;
/// How often the file is checked for devices revoked by the CLI.
const REVOKE_POLL: std::time::Duration = std::time::Duration::from_secs(2);

pub fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn reply(status: StatusCode, body: Value) -> Response {
    (
        status,
        [
            (header::CONTENT_TYPE, "application/json"),
            (header::CACHE_CONTROL, "no-store"),
        ],
        body.to_string(),
    )
        .into_response()
}

/// The address the request came in on, as the phone should use it:
/// `pc.example.ts.net:7443`. Only a plain host[:port].
pub fn public_host(headers: &HeaderMap) -> Option<String> {
    ["x-forwarded-host", "host"]
        .iter()
        .filter_map(|h| headers.get(*h).and_then(|v| v.to_str().ok()))
        .map(str::trim)
        .find(|h| !h.is_empty())
        .filter(|h| {
            h.chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':'))
        })
        .map(str::to_ascii_lowercase)
}

/// The link a phone's camera or a tap opens the app's pairing screen with.
pub fn link(host: &str, code: &str) -> String {
    format!("observatory://pair?host={host}&code={code}")
}

/// One open socket a paired device holds.
struct Open {
    key: u64,
    device: String,
    /// When it last said something (unix seconds).
    heard: u64,
    kick: Arc<Notify>,
}

static SOCKETS: Mutex<Vec<Open>> = Mutex::new(Vec::new());

/// A socket's place in the list, taken out when it's dropped.
pub struct Held {
    key: u64,
    pub kick: Arc<Notify>,
}

impl Drop for Held {
    fn drop(&mut self) {
        if let Ok(mut open) = SOCKETS.lock() {
            open.retain(|o| o.key != self.key);
        }
        // Its icon is this machine's to keep right now.
        super::icon::MOVED.notify_one();
    }
}

impl Held {
    pub fn heard(&self) {
        if let Ok(mut open) = SOCKETS.lock() {
            if let Some(o) = open.iter_mut().find(|o| o.key == self.key) {
                o.heard = now();
            }
        }
    }
}

/// The app pings every 20 seconds: quiet for longer than this, its socket is
/// only a connection that died without saying so.
const QUIET: u64 = 45;

/// Whether `device` has the app open: it closes its sockets as it goes away.
pub fn in_front(device: &str) -> bool {
    let now = now();
    SOCKETS.lock().is_ok_and(|open| {
        open.iter()
            .any(|o| o.device == device && now.saturating_sub(o.heard) < QUIET)
    })
}

/// Note a socket opened with `device`'s token; `kick` fires when it's revoked.
pub fn hold_socket(device: &str) -> Held {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let key = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let kick = Arc::new(Notify::new());
    if let Ok(mut open) = SOCKETS.lock() {
        open.push(Open {
            key,
            device: device.to_string(),
            heard: now(),
            kick: kick.clone(),
        });
    }
    Held { key, kick }
}

/// Close the sockets `device` holds, and no one else's.
fn kick_device(device: &str) {
    if let Ok(open) = SOCKETS.lock() {
        for o in open.iter().filter(|o| o.device == device) {
            o.kick.notify_one();
        }
    }
}

/// Close the sockets of every device `paired` doesn't hold.
fn kick_unpaired(paired: &[Device]) {
    if let Ok(open) = SOCKETS.lock() {
        for o in open
            .iter()
            .filter(|o| !paired.iter().any(|d| d.id == o.device))
        {
            o.kick.notify_one();
        }
    }
}

/// For as long as the server runs: close the sockets of devices revoked from
/// the CLI.
pub async fn watch_revocations(devices: Arc<Devices>) {
    loop {
        tokio::time::sleep(REVOKE_POLL).await;
        let any_open = SOCKETS.lock().map(|o| !o.is_empty()).unwrap_or(false);
        if any_open {
            kick_unpaired(&devices.list());
        }
    }
}

async fn json_body(req: Request) -> Value {
    match axum::body::to_bytes(req.into_body(), 16 << 10).await {
        Ok(b) => serde_json::from_slice(&b).unwrap_or(Value::Null),
        Err(_) => Value::Null,
    }
}

/// `/pair`, `/pair/offer` and `/pair/devices[/<id>]`.
pub async fn route(req: Request, devices: &Devices, now: u64) -> Response {
    let path = req.uri().path().to_string();
    let method = req.method().clone();
    match (method, path.as_str()) {
        (Method::POST, "/pair/offer") => {
            let host = public_host(req.headers());
            match devices.offer(now) {
                Ok(code) => reply(
                    StatusCode::OK,
                    json!({
                        "code": show_code(&code),
                        "host": host,
                        "link": host.as_deref().map(|h| link(h, &code)),
                        "expires": now + OFFER_TTL,
                    }),
                ),
                Err(e) => reply(StatusCode::INTERNAL_SERVER_ERROR, json!(e)),
            }
        }
        (Method::POST, "/pair") => {
            let body = json_body(req).await;
            let code = body.get("code").and_then(Value::as_str).unwrap_or("");
            let name = body.get("name").and_then(Value::as_str).unwrap_or("");
            match devices.pair(code, name, now) {
                Ok((device, token)) => reply(
                    StatusCode::OK,
                    json!({
                        "id": device.id,
                        "name": device.name,
                        "token": token,
                        "device": device.public(),
                    }),
                ),
                Err(super::devices::PairError::Failed(e)) => {
                    reply(StatusCode::INTERNAL_SERVER_ERROR, json!(e))
                }
                Err(e) => reply(StatusCode::FORBIDDEN, json!(e.message())),
            }
        }
        (Method::GET, "/pair/devices") => {
            let list: Vec<Value> = devices.list().iter().map(Device::public).collect();
            reply(StatusCode::OK, json!(list))
        }
        (Method::DELETE, p) if p.starts_with("/pair/devices/") => {
            let id = &p["/pair/devices/".len()..];
            match devices.revoke(id) {
                Ok(true) => {
                    kick_device(id);
                    reply(StatusCode::OK, json!(true))
                }
                Ok(false) => reply(
                    StatusCode::NOT_FOUND,
                    json!("No paired device with that id."),
                ),
                Err(e) => reply(StatusCode::INTERNAL_SERVER_ERROR, json!(e)),
            }
        }
        _ => reply(StatusCode::NOT_FOUND, json!("Not found")),
    }
}

/// What this server can do, for each setting `GET /hello` reports.
pub struct Features {
    pub web_push: bool,
    pub apns: Option<String>,
    pub dictation: bool,
}

/// `GET /hello`: who this is, what it speaks, and who's asking.
pub fn hello(device: Option<&Device>, features: Features) -> Response {
    let machines = super::machines::get();
    reply(
        StatusCode::OK,
        json!({
            "app": "observatory",
            "name": machines.here,
            "version": env!("CARGO_PKG_VERSION"),
            "protocol": PROTOCOL,
            "nebulaProtocol": nebula_core::PROTOCOL_VERSION,
            "socket": "/ws",
            // How a client that can't set a header on a WebSocket (the
            // desktop's webview, S76) sends its token: as this subprotocol
            // beside `bearer.<token>`. An older server doesn't say it.
            "socketProtocol": super::auth::SUBPROTOCOL,
            "peers": machines.peers,
            "features": {
                "webPush": features.web_push,
                "apns": features.apns.is_some(),
                "apnsTopic": features.apns,
                "dictation": features.dictation,
            },
            "device": device.map(Device::public),
        }),
    )
}

#[cfg(test)]
#[path = "pairing_tests.rs"]
mod tests;
