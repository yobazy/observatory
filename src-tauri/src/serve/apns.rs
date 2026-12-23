//! Apple notifications for the native app (S56), beside Web Push (push.rs):
//! the same notes, sent to every paired device (devices.rs) that registered
//! an APNs device token with `POST /push/apns`.
//!
//! Token-based auth: an ES256 JWT signed with the team's .p8 key (with
//! `ring`, as webpush.rs signs VAPID), kept for 50 minutes since Apple refuses
//! a new one more often than every 20 and an old one after 60. Sent over
//! HTTP/2, which APNs requires, by curl (as push.rs sends Web Push), so the
//! server needs no HTTP client of its own; everything secret goes to curl on
//! stdin, never on its command line. Without `--apns-key` this is all off.

use super::devices::{Device, Devices};
use super::icon::Icon;
use super::push::{Note, Phones, Sent};
use axum::extract::Request;
use axum::http::{Method, StatusCode};
use axum::response::{IntoResponse, Response};
use base64::engine::general_purpose::{STANDARD as B64, URL_SAFE_NO_PAD as B64URL};
use base64::Engine;
use ring::rand::SystemRandom;
use ring::signature::{EcdsaKeyPair, ECDSA_P256_SHA256_FIXED_SIGNING};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};

/// The app's bundle id, which APNs calls the topic.
pub const DEFAULT_TOPIC: &str = "dev.bazil.observatory.mobile";
/// The category a "waiting on you" note carries, for the app's actions.
pub const NEEDS_YOU: &str = "THREAD_NEEDS_YOU";
const PRODUCTION: &str = "https://api.push.apple.com";
const SANDBOX: &str = "https://api.sandbox.push.apple.com";
/// How long a provider token is reused, in seconds.
const TOKEN_LIFE: u64 = 50 * 60;

/// The team's key, and where and as what its pushes go.
pub struct Apns {
    pair: EcdsaKeyPair,
    key_id: String,
    team_id: String,
    pub topic: String,
    /// `https://api.push.apple.com`, or the sandbox with `--apns-sandbox`,
    /// for a device that doesn't say which.
    host: String,
    /// The provider token and when it was made.
    cached: Mutex<Option<(u64, String)>>,
}

/// The `-----BEGIN PRIVATE KEY-----` file Apple gives, as PKCS#8 bytes.
fn pem_to_der(pem: &str) -> Result<Vec<u8>, String> {
    let body: String = pem
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with("-----"))
        .collect();
    B64.decode(body)
        .map_err(|_| "The APNs key isn't a .p8 file (PEM)".to_string())
}

fn truthy(v: &str) -> bool {
    matches!(
        v.trim().to_ascii_lowercase().as_str(),
        "1" | "true" | "yes" | "on"
    )
}

/// What `--apns-*` (or `OBSERVATORY_APNS_*`) said.
#[derive(Default)]
pub struct Config {
    pub key: Option<String>,
    pub key_id: Option<String>,
    pub team_id: Option<String>,
    pub topic: Option<String>,
    pub sandbox: Option<String>,
}

/// The APNs sender `config` sets up: none without a key, an error for a key
/// without its ids or one that doesn't read.
pub fn parse(config: Config) -> Result<Option<Apns>, String> {
    let Some(path) = config.key else {
        return Ok(None);
    };
    let need = |v: Option<String>, what: &str| {
        v.map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .ok_or_else(|| format!("--apns-key needs {what} too"))
    };
    let key_id = need(config.key_id, "--apns-key-id (OBSERVATORY_APNS_KEY_ID)")?;
    let team_id = need(config.team_id, "--apns-team-id (OBSERVATORY_APNS_TEAM_ID)")?;
    let pem = std::fs::read_to_string(&path)
        .map_err(|e| format!("Couldn't read the APNs key {path}: {e}"))?;
    let topic = config
        .topic
        .filter(|t| !t.trim().is_empty())
        .unwrap_or_else(|| DEFAULT_TOPIC.into());
    let host = if config.sandbox.as_deref().is_some_and(truthy) {
        SANDBOX
    } else {
        PRODUCTION
    };
    Apns::new(&pem, &key_id, &team_id, topic.trim(), host).map(Some)
}

impl Apns {
    pub fn new(
        pem: &str,
        key_id: &str,
        team_id: &str,
        topic: &str,
        host: &str,
    ) -> Result<Apns, String> {
        let der = pem_to_der(pem)?;
        let pair =
            EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &der, &SystemRandom::new())
                .map_err(|e| format!("The APNs key isn't a P-256 .p8 key: {e}"))?;
        Ok(Apns {
            pair,
            key_id: key_id.into(),
            team_id: team_id.into(),
            topic: topic.into(),
            host: host.trim_end_matches('/').into(),
            cached: Mutex::new(None),
        })
    }

    /// A provider token made at `iat`: `{alg: ES256, kid}.{iss: team, iat}`.
    fn sign(&self, iat: u64) -> Result<String, String> {
        let header = B64URL.encode(json!({ "alg": "ES256", "kid": self.key_id }).to_string());
        let claims = B64URL.encode(json!({ "iss": self.team_id, "iat": iat }).to_string());
        let input = format!("{header}.{claims}");
        let sig = self
            .pair
            .sign(&SystemRandom::new(), input.as_bytes())
            .map_err(|_| "Couldn't sign the APNs token".to_string())?;
        Ok(format!("{input}.{}", B64URL.encode(sig.as_ref())))
    }

    /// The provider token to send at `now`: the kept one, or a new one when
    /// it's 50 minutes old.
    pub fn token(&self, now: u64) -> Result<String, String> {
        let mut cached = self.cached.lock().map_err(|e| e.to_string())?;
        if let Some((made, token)) = cached.as_ref() {
            if now >= *made && now < made + TOKEN_LIFE {
                return Ok(token.clone());
            }
        }
        let token = self.sign(now)?;
        *cached = Some((now, token.clone()));
        Ok(token)
    }

    fn forget_token(&self) {
        if let Ok(mut cached) = self.cached.lock() {
            *cached = None;
        }
    }

    /// Where a device's pushes go: the sandbox for a development build that
    /// said so when it registered, production for one that said not.
    fn host_for(&self, sandbox: Option<bool>) -> &str {
        match sandbox {
            Some(true) => SANDBOX,
            Some(false) => PRODUCTION,
            None => &self.host,
        }
    }

    /// Push to one device token.
    pub fn send_one(
        &self,
        device_token: &str,
        sandbox: Option<bool>,
        push: &Push,
        now: u64,
    ) -> Sent {
        let Some(device_token) = device_token_ok(device_token) else {
            return Sent::Gone;
        };
        let jwt = match self.token(now) {
            Ok(t) => t,
            Err(e) => return Sent::Failed(e),
        };
        let host = self.host_for(sandbox);
        let config = self.curl_config(host, &device_token, &jwt, push, now);
        let (code, body) = match run_curl(&config) {
            Ok(out) => out,
            Err(e) => return Sent::Failed(e),
        };
        let sent = classify(&code, &body);
        if body.contains("ExpiredProviderToken") || body.contains("InvalidProviderToken") {
            self.forget_token();
        }
        sent
    }

    /// curl's config for one push, read from its stdin.
    fn curl_config(&self, host: &str, device: &str, jwt: &str, push: &Push, now: u64) -> String {
        let mut lines = vec![
            format!("url = {}", quote(&format!("{host}/3/device/{device}"))),
            "http2".into(),
            "silent".into(),
            "show-error".into(),
            "max-time = 20".into(),
            "proto = \"=https,http\"".into(),
            "request = \"POST\"".into(),
            format!("write-out = {}", quote("\n%{http_code}")),
        ];
        let mut headers = vec![
            format!("authorization: bearer {jwt}"),
            format!("apns-topic: {}", self.topic),
            "apns-push-type: alert".into(),
            format!("apns-priority: {}", push.priority),
            format!("apns-expiration: {}", now + 86_400),
            "content-type: application/json".into(),
        ];
        // A later one with the same id replaces one still on screen or on its way.
        if let Some(collapse) = &push.collapse {
            let id: String = collapse
                .chars()
                .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
                .take(64)
                .collect();
            headers.push(format!("apns-collapse-id: {id}"));
        }
        lines.extend(headers.iter().map(|h| format!("header = {}", quote(h))));
        lines.push(format!("data-binary = {}", quote(&push.body.to_string())));
        lines.join("\n") + "\n"
    }
}

/// A curl config value: quoted, with `\` and `"` escaped.
fn quote(s: &str) -> String {
    let escaped = s
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('\n', "\\n");
    format!("\"{escaped}\"")
}

/// An APNs device token as the app reports it: hex, lowercased.
pub fn device_token_ok(token: &str) -> Option<String> {
    let token = token.trim().to_ascii_lowercase();
    (token.len() >= 32 && token.len() <= 200 && token.bytes().all(|b| b.is_ascii_hexdigit()))
        .then_some(token)
}

/// One push, ready to go.
pub struct Push {
    pub body: Value,
    /// Its `apns-collapse-id`.
    collapse: Option<String>,
    priority: u8,
}

impl Push {
    pub fn note(note: &Note, here: &str, badge: Option<usize>) -> Push {
        Push {
            body: payload(note, here, badge),
            collapse: note.thread.clone(),
            priority: 10,
        }
    }

    /// Only the number on the icon: no words and no sound, so iOS shows
    /// nothing else.
    pub fn number(n: usize, here: &str) -> Push {
        Push {
            body: json!({ "aps": { "badge": n }, "machine": here }),
            collapse: Some("icon".into()),
            priority: 5,
        }
    }
}

/// What the app gets: the banner, grouped by project, the "waiting on you"
/// category for its buttons, the number for the icon (icon/; left as it is
/// without one), and the thread (or the tab) a tap opens.
fn payload(note: &Note, here: &str, badge: Option<usize>) -> Value {
    let mut alert = json!({ "title": note.title });
    if !note.body.is_empty() {
        alert["body"] = json!(note.body);
    }
    let mut aps = json!({
        "alert": alert,
        "sound": "default",
        "thread-id": note.project.as_deref().unwrap_or("observatory"),
    });
    if let Some(n) = badge {
        aps["badge"] = json!(n);
    }
    if note.needs_you {
        aps["category"] = json!(NEEDS_YOU);
    }
    let mut body = json!({ "aps": aps, "machine": here });
    if let Some(thread) = &note.thread {
        body["thread"] = json!(thread);
        body["link"] = json!(format!("/?thread={thread}"));
    }
    // A check-in opens Tasks, the morning brief Chat (S98).
    if let Some(open) = &note.open {
        body["open"] = json!(open);
    }
    body
}

/// How APNs answered: 410, or 400 BadDeviceToken, means the token is gone.
pub fn classify(code: &str, body: &str) -> Sent {
    let reason = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|v| v.get("reason")?.as_str().map(String::from))
        .unwrap_or_default();
    match (code, reason.as_str()) {
        ("200", _) => Sent::Delivered,
        ("410", _) | ("400", "BadDeviceToken") => Sent::Gone,
        _ => Sent::Failed(format!("APNs answered {code} {reason}").trim().to_string()),
    }
}

/// Run curl with `config` on stdin: the status code and the body.
fn run_curl(config: &str) -> Result<(String, String), String> {
    use std::io::Write;
    use std::process::{Command, Stdio};
    let mut child = Command::new("curl")
        .args(["-K", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Couldn't run curl: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(config.as_bytes())
            .map_err(|e| e.to_string())?;
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&out.stdout).to_string();
    let (body, code) = text.rsplit_once('\n').unwrap_or(("", text.as_str()));
    if code.trim() == "000" || code.trim().is_empty() {
        return Err(format!(
            "Couldn't reach APNs: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    Ok((code.trim().to_string(), body.to_string()))
}

/// Send `note` to every paired device with an APNs token, dropping the
/// tokens Apple says are gone.
pub async fn send_all(to: Phones, note: Note, here: String) {
    let Phones {
        apns,
        devices,
        icon,
    } = to;
    for device in devices.list() {
        let Some(token) = device.apns.clone() else {
            continue;
        };
        let now = chrono::Utc::now().timestamp_millis();
        let n = icon.number(&device.id, note.waiting, now);
        let push = Push::note(&note, &here, Some(n));
        let (a, t) = (apns.clone(), token.clone());
        let (now, sandbox) = (super::pairing::now(), device.apns_sandbox);
        let sent = tokio::task::spawn_blocking(move || a.send_one(&t, sandbox, &push, now))
            .await
            .unwrap_or_else(|e| Sent::Failed(e.to_string()));
        match sent {
            Sent::Delivered => icon.sent(&device.id, n),
            Sent::Gone => {
                let _ = devices.drop_apns(&token);
            }
            Sent::Failed(e) => eprintln!("observatory serve: APNs to {}: {e}", device.name),
        }
    }
    // The number may have moved while this was on its way.
    icon.settle(apns, devices, here).await;
}

fn reply(status: StatusCode, body: Value) -> Response {
    (
        status,
        [("content-type", "application/json")],
        body.to_string(),
    )
        .into_response()
}

/// `POST /push/apns` `{deviceToken, sandbox?}` keeps the device's APNs token (even while APNs
/// is off here, so it works once it's on), `DELETE /push/apns` forgets it, and
/// `POST /push/apns/test` buzzes it. `POST /push/apns/badge` `{shown,
/// elsewhere}` says what its icon shows and what the other machines have
/// (icon/). Only for a paired device.
pub async fn route(
    req: Request,
    (devices, icon): (Arc<Devices>, Arc<Icon>),
    device: Device,
    apns: Option<Arc<Apns>>,
    here: String,
) -> Response {
    let path = req.uri().path().to_string();
    let method = req.method().clone();
    match (method, path.as_str()) {
        (Method::POST, "/push/apns") => {
            let bytes = axum::body::to_bytes(req.into_body(), 4 << 10)
                .await
                .unwrap_or_default();
            let body: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
            let token = ["deviceToken", "token"]
                .iter()
                .find_map(|k| body.get(*k).and_then(Value::as_str))
                .unwrap_or("");
            let sandbox = body.get("sandbox").and_then(Value::as_bool);
            let Some(token) = device_token_ok(token) else {
                return reply(
                    StatusCode::BAD_REQUEST,
                    json!("An APNs device token is the hex string iOS gives the app."),
                );
            };
            match devices.set_apns(&device.id, Some(token), sandbox) {
                Ok(_) => reply(StatusCode::OK, json!({ "apns": apns.is_some() })),
                Err(e) => reply(StatusCode::INTERNAL_SERVER_ERROR, json!(e)),
            }
        }
        (Method::DELETE, "/push/apns") => match devices.set_apns(&device.id, None, None) {
            Ok(_) => reply(StatusCode::OK, json!(true)),
            Err(e) => reply(StatusCode::INTERNAL_SERVER_ERROR, json!(e)),
        },
        (Method::POST, "/push/apns/badge") => {
            #[derive(serde::Deserialize)]
            struct Says {
                shown: usize,
                elsewhere: Vec<i64>,
            }
            let bytes = axum::body::to_bytes(req.into_body(), 64 << 10)
                .await
                .unwrap_or_default();
            match serde_json::from_slice::<Says>(&bytes) {
                Ok(s) => {
                    icon.heard(&device.id, s.shown, s.elsewhere);
                    reply(StatusCode::OK, json!(true))
                }
                Err(e) => reply(StatusCode::BAD_REQUEST, json!(e.to_string())),
            }
        }
        (Method::POST, "/push/apns/test") => {
            let Some(apns) = apns else {
                return reply(
                    StatusCode::SERVICE_UNAVAILABLE,
                    json!("Apple notifications aren't set up on this machine."),
                );
            };
            let Some(token) = device.apns.clone() else {
                return reply(
                    StatusCode::BAD_REQUEST,
                    json!("This device hasn't registered for notifications."),
                );
            };
            let note = Note {
                title: format!("Observatory on {here}"),
                body: "Notifications work on this phone.".into(),
                thread: None,
                waiting: 0,
                project: None,
                needs_you: false,
                open: None,
            };
            let now = super::pairing::now();
            let (t, sandbox) = (token.clone(), device.apns_sandbox);
            // It isn't about anything that waits: the icon stays as it is.
            let push = Push::note(&note, &here, None);
            let sent = tokio::task::spawn_blocking(move || apns.send_one(&t, sandbox, &push, now))
                .await
                .unwrap_or_else(|e| Sent::Failed(e.to_string()));
            match sent {
                Sent::Delivered => reply(StatusCode::OK, json!(true)),
                Sent::Gone => {
                    let _ = devices.drop_apns(&token);
                    reply(
                        StatusCode::GONE,
                        json!("APNs says this device token is gone. Register again."),
                    )
                }
                Sent::Failed(e) => reply(StatusCode::BAD_GATEWAY, json!(e)),
            }
        }
        _ => reply(StatusCode::NOT_FOUND, json!("Not found")),
    }
}

#[cfg(test)]
#[path = "apns_tests.rs"]
pub mod tests;
