//! Notifications on the phone (S45): `observatory serve` keeps a daemon
//! connection of its own that watches threads change status, whether or not a
//! page is open, and sends a Web Push to every subscribed device on the Mac
//! app's rules (src/nebula/notify.ts): waiting on you, finished after running,
//! stopped with an error; never for an archived thread, nor in the quiet
//! hours set in Settings.
//!
//! The server's VAPID key and the subscriptions are kept beside its
//! desktop.json. A subscription the push service says is gone (404 or 410) is
//! dropped. The page subscribes with `POST /push/subscribe` (same-origin and
//! the owner only, like the socket; mod.rs checks that first).

use super::webpush::{self, Vapid};
use crate::daemon::{self, DaemonState, Sink};
use axum::body::Body;
use axum::extract::Request;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64URL;
use base64::Engine;
use nebula_core::{Agent, AgentStatus, Entity, EntityId, Project, ServerEvent, Worktree};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tokio::sync::mpsc;

const KEY_FILE: &str = "push-vapid.json";
const SUBS_FILE: &str = "push-subscriptions.json";
/// Who runs this server, for the push services (RFC 8292's `sub`).
const CONTACT: &str = "https://github.com/yobazy/observatory";
const RECONNECT: std::time::Duration = std::time::Duration::from_secs(5);

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Keys {
    pub p256dh: String,
    pub auth: String,
}

/// One device, as the page's `PushSubscription.toJSON()` gives it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Subscription {
    pub endpoint: String,
    pub keys: Keys,
}

/// The VAPID key and the subscriptions, in `dir`.
pub struct Store {
    dir: PathBuf,
    vapid: Vapid,
    subs: Mutex<Vec<Subscription>>,
}

/// Write `bytes` readable by this user only: the key signs our pushes, and an
/// endpoint lets anyone who has it buzz the phone.
pub(super) fn write_private(path: &Path, bytes: &[u8]) -> Result<(), String> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let tmp = path.with_extension("tmp");
    let mut f = std::fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .mode(0o600)
        .open(&tmp)
        .map_err(|e| format!("Couldn't write {}: {e}", tmp.display()))?;
    f.write_all(bytes).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

impl Store {
    /// The one beside desktop.json.
    pub fn open_default() -> Result<Store, String> {
        Store::open(&crate::app_dirs::config_dir()?)
    }

    /// Read what `dir` keeps, making the VAPID key the first time.
    pub fn open(dir: &Path) -> Result<Store, String> {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        let key_path = dir.join(KEY_FILE);
        let kept = std::fs::read_to_string(&key_path)
            .ok()
            .and_then(|s| serde_json::from_str::<Value>(&s).ok())
            .and_then(|v| v.get("private")?.as_str().map(String::from))
            .and_then(|p| B64URL.decode(p).ok());
        let vapid = match kept.map(|k| Vapid::from_pkcs8(&k)) {
            Some(Ok(v)) => v,
            _ => {
                let v = Vapid::generate()?;
                let file = json!({ "private": B64URL.encode(v.pkcs8()), "public": v.public_key() });
                write_private(&key_path, file.to_string().as_bytes())?;
                v
            }
        };
        let subs = std::fs::read_to_string(dir.join(SUBS_FILE))
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        Ok(Store {
            dir: dir.to_path_buf(),
            vapid,
            subs: Mutex::new(subs),
        })
    }

    pub fn public_key(&self) -> String {
        self.vapid.public_key()
    }

    pub fn list(&self) -> Vec<Subscription> {
        self.subs.lock().map(|s| s.clone()).unwrap_or_default()
    }

    fn change(&self, f: impl FnOnce(&mut Vec<Subscription>) -> bool) -> Result<bool, String> {
        let mut subs = self.subs.lock().map_err(|e| e.to_string())?;
        if !f(&mut subs) {
            return Ok(false);
        }
        let text = serde_json::to_string_pretty(&*subs).map_err(|e| e.to_string())?;
        write_private(&self.dir.join(SUBS_FILE), text.as_bytes())?;
        Ok(true)
    }

    /// Keep `sub`, in place of any with its endpoint. Only an https endpoint
    /// with keys that encrypt.
    pub fn add(&self, sub: Subscription) -> Result<(), String> {
        if !sub.endpoint.starts_with("https://") || webpush::origin(&sub.endpoint).is_none() {
            return Err("A push endpoint is an https address.".into());
        }
        webpush::encrypt(&sub.keys.p256dh, &sub.keys.auth, b"")?;
        self.change(|subs| {
            subs.retain(|s| s.endpoint != sub.endpoint);
            subs.push(sub);
            true
        })?;
        Ok(())
    }

    pub fn remove(&self, endpoint: &str) -> Result<bool, String> {
        self.change(|subs| {
            let before = subs.len();
            subs.retain(|s| s.endpoint != endpoint);
            subs.len() != before
        })
    }
}

/// What a push says: the banner, and the thread a tap opens.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Note {
    pub title: String,
    pub body: String,
    pub thread: Option<String>,
    /// Threads waiting on you, for the app's badge.
    pub waiting: usize,
    /// The thread's project id, which groups Apple notifications (apns.rs).
    /// Web Push's payload stays as it was.
    #[serde(skip)]
    pub project: Option<String>,
    /// Waiting on you, which gives an Apple notification its category.
    #[serde(skip)]
    pub needs_you: bool,
}

/// Minutes since midnight for "HH:MM".
fn minutes(t: Option<&str>) -> Option<u32> {
    let (h, m) = t?.split_once(':')?;
    let digits = |s: &str| s.bytes().all(|b| b.is_ascii_digit());
    if !(1..=2).contains(&h.len()) || m.len() != 2 || !digits(h) || !digits(m) {
        return None;
    }
    Some(h.parse::<u32>().ok()? * 60 + m.parse::<u32>().ok()?)
}

/// Whether `now` (minutes since local midnight) is in the quiet hours the
/// prefs set, which may run past midnight (src/nebula/quiet.ts).
pub fn quiet(prefs: &Value, now: u32) -> bool {
    let at = |k: &str| minutes(prefs.get(k).and_then(Value::as_str));
    let (Some(from), Some(to)) = (at("quietFrom"), at("quietTo")) else {
        return false;
    };
    if from == to {
        false
    } else if from < to {
        now >= from && now < to
    } else {
        now >= from || now < to
    }
}

fn local_minutes() -> u32 {
    use chrono::Timelike;
    let now = chrono::Local::now();
    now.hour() * 60 + now.minute()
}

/// The threads as the daemon last said, enough to word a push.
#[derive(Default)]
pub struct Threads {
    projects: HashMap<String, Project>,
    worktrees: HashMap<String, Worktree>,
    agents: HashMap<String, Agent>,
}

impl Threads {
    fn waiting(&self) -> usize {
        self.agents
            .values()
            .filter(|a| !a.archived && a.status == AgentStatus::NeedsFeedback)
            .count()
    }

    fn project_id(&self, agent: &Agent) -> Option<String> {
        let wt = self.worktrees.get(agent.worktree_id.as_str())?;
        Some(wt.project_id.0.clone())
    }

    /// The project, and the branch when it isn't the main checkout.
    fn place(&self, agent: &Agent) -> String {
        let wt = self.worktrees.get(agent.worktree_id.as_str());
        let project = wt.and_then(|w| self.projects.get(w.project_id.as_str()));
        match (project, wt) {
            (Some(p), Some(w)) if !w.is_main => format!("{} on {}", p.name, w.branch),
            (Some(p), _) => p.name.clone(),
            _ => String::new(),
        }
    }

    /// Take in one event, and say what to push for it, if anything.
    pub fn apply(&mut self, event: ServerEvent, quiet: bool) -> Option<Note> {
        match event {
            ServerEvent::Snapshot {
                projects,
                worktrees,
                agents,
                ..
            } => {
                self.projects = projects.into_iter().map(|p| (p.id.0.clone(), p)).collect();
                self.worktrees = worktrees.into_iter().map(|w| (w.id.0.clone(), w)).collect();
                self.agents = agents.into_iter().map(|a| (a.id.0.clone(), a)).collect();
                None
            }
            ServerEvent::EntityUpserted { entity } => {
                match entity {
                    Entity::Project(p) => drop(self.projects.insert(p.id.0.clone(), p)),
                    Entity::Worktree(w) => drop(self.worktrees.insert(w.id.0.clone(), w)),
                    Entity::Agent(a) => drop(self.agents.insert(a.id.0.clone(), a)),
                    _ => {}
                }
                None
            }
            ServerEvent::EntityRemoved { id } => {
                match id {
                    EntityId::Project(p) => drop(self.projects.remove(&p.0)),
                    EntityId::Worktree(w) => drop(self.worktrees.remove(&w.0)),
                    EntityId::Agent(a) => drop(self.agents.remove(&a.0)),
                    _ => {}
                }
                None
            }
            ServerEvent::StatusChanged { agent, status, .. } => {
                let a = self.agents.get_mut(&agent.0)?;
                let from = std::mem::replace(&mut a.status, status);
                if from == status || a.archived || quiet {
                    return None;
                }
                let title = match status {
                    AgentStatus::NeedsFeedback => format!("{} is waiting on you", a.name),
                    AgentStatus::Finished if from == AgentStatus::Running => {
                        format!("{} finished", a.name)
                    }
                    AgentStatus::Terminated => format!("{} stopped with an error", a.name),
                    _ => return None,
                };
                let a = a.clone();
                Some(Note {
                    title,
                    body: self.place(&a),
                    project: self.project_id(&a),
                    thread: Some(a.id.0),
                    waiting: self.waiting(),
                    needs_you: status == AgentStatus::NeedsFeedback,
                })
            }
            _ => None,
        }
    }
}

/// How the push service answered one push.
#[derive(Debug, PartialEq)]
pub enum Sent {
    Delivered,
    /// 404 or 410: the subscription is no more.
    Gone,
    Failed(String),
}

/// POST one encrypted push, with curl (as machines.rs asks a peer), so the
/// server needs no HTTP client of its own.
pub fn send_one(vapid: &Vapid, sub: &Subscription, note: &Note) -> Sent {
    let payload = serde_json::to_vec(note).unwrap_or_default();
    let body = match webpush::encrypt(&sub.keys.p256dh, &sub.keys.auth, &payload) {
        Ok(b) => b,
        Err(e) => return Sent::Failed(e),
    };
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let auth = match vapid.authorization(&sub.endpoint, now, CONTACT) {
        Ok(a) => a,
        Err(e) => return Sent::Failed(e),
    };
    // A later push about the same thread replaces one not yet delivered.
    let topic = note.thread.as_deref().unwrap_or("observatory");
    let topic: String = topic
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(32)
        .collect();
    send_with_curl(&sub.endpoint, &auth, &topic, &body)
}

fn send_with_curl(endpoint: &str, auth: &str, topic: &str, body: &[u8]) -> Sent {
    use std::io::Write;
    use std::process::{Command, Stdio};
    let child = Command::new("curl")
        .args(["-sS", "-o", "/dev/null", "-w", "%{http_code}", "-m", "20"])
        .args(["--proto", "=https,http", "-X", "POST"])
        .args(["-H", &format!("Authorization: {auth}")])
        .args(["-H", "Content-Encoding: aes128gcm"])
        .args(["-H", "Content-Type: application/octet-stream"])
        .args(["-H", "TTL: 86400", "-H", "Urgency: high"])
        .args(["-H", &format!("Topic: {topic}")])
        .args(["--data-binary", "@-", "--url", endpoint])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn();
    let mut child = match child {
        Ok(c) => c,
        Err(e) => return Sent::Failed(format!("Couldn't run curl: {e}")),
    };
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(body);
    }
    let out = match child.wait_with_output() {
        Ok(o) => o,
        Err(e) => return Sent::Failed(e.to_string()),
    };
    let code = String::from_utf8_lossy(&out.stdout).trim().to_string();
    match code.as_str() {
        "200" | "201" | "202" => Sent::Delivered,
        "404" | "410" => Sent::Gone,
        _ => Sent::Failed(format!(
            "The push service answered {code}: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        )),
    }
}

/// Send `note` to every subscription, dropping the ones that are gone.
pub async fn send_all(store: Arc<Store>, note: Note) {
    for sub in store.list() {
        let (st, n, s) = (store.clone(), note.clone(), sub.clone());
        let sent = tokio::task::spawn_blocking(move || send_one(&st.vapid, &s, &n))
            .await
            .unwrap_or_else(|e| Sent::Failed(e.to_string()));
        match sent {
            Sent::Delivered => {}
            Sent::Gone => {
                let _ = store.remove(&sub.endpoint);
            }
            Sent::Failed(e) => {
                eprintln!("observatory serve: push to {}: {e}", host_of(&sub.endpoint))
            }
        }
    }
}

fn host_of(endpoint: &str) -> String {
    webpush::origin(endpoint).unwrap_or_default()
}

/// The watcher's daemon events, from the same connection code a page uses.
struct Events(mpsc::UnboundedSender<(String, Value)>);

impl Sink for Events {
    fn emit(&self, event: &str, payload: Value) {
        let _ = self.0.send((event.to_string(), payload));
    }
}

/// Where a note goes: Web Push's subscriptions, and paired devices with an
/// APNs token (apns.rs) when APNs is set up.
#[derive(Clone)]
pub struct Targets {
    pub web: Option<Arc<Store>>,
    pub apns: Option<(Arc<super::apns::Apns>, Arc<super::devices::Devices>)>,
    /// This machine's name, which an Apple notification carries.
    pub here: String,
}

impl Targets {
    fn send(&self, note: Note) {
        if let Some(store) = &self.web {
            tokio::spawn(send_all(store.clone(), note.clone()));
        }
        if let Some((apns, devices)) = &self.apns {
            let (a, d) = (apns.clone(), devices.clone());
            tokio::spawn(super::apns::send_all(a, d, note, self.here.clone()));
        }
    }
}

/// Watch the daemon for as long as the server runs, reconnecting when it
/// goes, and push what the rules say to.
pub async fn watch(targets: Targets) {
    watch_with(targets, crate::settings::read_desktop_prefs).await
}

/// `watch`, with the prefs (for quiet hours) from `prefs`.
async fn watch_with(targets: Targets, prefs: fn() -> Value) {
    loop {
        let (tx, mut rx) = mpsc::unbounded_channel();
        let state = DaemonState::default();
        if daemon::open(Arc::new(Events(tx)), &state, false)
            .await
            .is_ok()
        {
            let mut threads = Threads::default();
            while let Some((event, payload)) = rx.recv().await {
                if event == daemon::LINK
                    && payload.get("state").and_then(Value::as_str) == Some("disconnected")
                {
                    break;
                }
                if event != daemon::EVENT {
                    continue;
                }
                let Ok(ev) = serde_json::from_value::<ServerEvent>(payload) else {
                    continue;
                };
                let hushed = matches!(ev, ServerEvent::StatusChanged { .. })
                    && quiet(&prefs(), local_minutes());
                if let Some(note) = threads.apply(ev, hushed) {
                    targets.send(note);
                }
            }
            state.close().await;
        }
        tokio::time::sleep(RECONNECT).await;
    }
}

fn reply(status: StatusCode, body: Value) -> Response {
    (
        status,
        [("content-type", "application/json")],
        body.to_string(),
    )
        .into_response()
}

/// `POST /push/key`, `/push/subscribe`, `/push/unsubscribe` and `/push/test`,
/// once mod.rs has let the request in.
pub async fn route(req: Request, store: Arc<Store>, here: String) -> Response {
    if req.method() != axum::http::Method::POST {
        return reply(StatusCode::METHOD_NOT_ALLOWED, json!("Only POST"));
    }
    let path = req.uri().path().to_string();
    let bytes = match axum::body::to_bytes(req.into_body(), 16 << 10).await {
        Ok(b) => b,
        Err(e) => return reply(StatusCode::BAD_REQUEST, json!(e.to_string())),
    };
    let body: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    let endpoint = body
        .get("endpoint")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let bad = |e: String| reply(StatusCode::BAD_REQUEST, json!(e));
    match path.as_str() {
        "/push/key" => reply(StatusCode::OK, json!({ "key": store.public_key() })),
        "/push/subscribe" => match serde_json::from_value::<Subscription>(body) {
            Ok(sub) => match store.add(sub) {
                Ok(()) => reply(StatusCode::OK, json!(true)),
                Err(e) => bad(e),
            },
            Err(e) => bad(format!("Not a push subscription: {e}")),
        },
        "/push/unsubscribe" => match store.remove(&endpoint) {
            Ok(had) => reply(StatusCode::OK, json!(had)),
            Err(e) => reply(StatusCode::INTERNAL_SERVER_ERROR, json!(e)),
        },
        "/push/test" => {
            let Some(sub) = store.list().into_iter().find(|s| s.endpoint == endpoint) else {
                return bad("This phone isn't subscribed.".into());
            };
            let note = Note {
                title: format!("Observatory on {here}"),
                body: "Notifications work on this phone.".into(),
                thread: None,
                waiting: 0,
                project: None,
                needs_you: false,
            };
            let st = store.clone();
            let sent = tokio::task::spawn_blocking(move || send_one(&st.vapid, &sub, &note))
                .await
                .unwrap_or_else(|e| Sent::Failed(e.to_string()));
            match sent {
                Sent::Delivered => reply(StatusCode::OK, json!(true)),
                Sent::Gone => {
                    let _ = store.remove(&endpoint);
                    reply(StatusCode::GONE, json!("The push service says this phone's subscription is gone. Turn notifications off and on."))
                }
                Sent::Failed(e) => reply(StatusCode::BAD_GATEWAY, json!(e)),
            }
        }
        _ => Response::builder()
            .status(StatusCode::NOT_FOUND)
            .body(Body::from("Not found"))
            .unwrap_or_default(),
    }
}

#[cfg(test)]
#[path = "push_tests.rs"]
mod tests;
