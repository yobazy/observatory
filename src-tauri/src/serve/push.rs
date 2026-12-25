//! Notifications on the phone (S45): `observatory serve` keeps a daemon
//! connection of its own that watches threads change status, whether or not a
//! page is open, and sends a Web Push to every subscribed device on the Mac
//! app's rules (src/nebula/notify.ts): waiting on you, finished after running,
//! stopped with an error; never for an archived thread. When they go, and
//! how they read, is pusher.rs's (S98: quiet hours, check-ins, the brief,
//! the answer first).
//!
//! The server's VAPID key and the subscriptions are kept beside its
//! desktop.json. A subscription the push service says is gone (404 or 410) is
//! dropped. The page subscribes with `POST /push/subscribe` (same-origin and
//! the owner only, like the socket; mod.rs checks that first).

use super::answer::Kind;
use super::webpush::{self, Vapid};
use crate::daemon::Sink;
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
pub(crate) fn write_private(path: &Path, bytes: &[u8]) -> Result<(), String> {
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
    /// Threads stopped on a prompt, for the web app's badge. The iPhone
    /// app's icon has its own count (icon/).
    pub waiting: usize,
    /// The thread's project id, which groups Apple notifications (apns.rs).
    /// Web Push's payload stays as it was.
    #[serde(skip)]
    pub project: Option<String>,
    /// Waiting on you, which gives an Apple notification its category.
    #[serde(skip)]
    pub needs_you: bool,
    /// Where a tap goes when it's about no one thread: "tasks" for a
    /// check-in, "chat" for the morning brief (S98).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub open: Option<String>,
}

/// The threads as the daemon last said, enough to word a push.
#[derive(Default)]
pub struct Threads {
    projects: HashMap<String, Project>,
    worktrees: HashMap<String, Worktree>,
    agents: HashMap<String, Agent>,
    /// The daemon's snapshot is in.
    loaded: bool,
    /// Something changed since `take_moved` last asked.
    moved: bool,
    pub(super) turns: super::given::Turns,
}

impl Threads {
    pub(super) fn waiting(&self) -> usize {
        self.agents
            .values()
            .filter(|a| !a.archived && a.status == AgentStatus::NeedsFeedback)
            .count()
    }

    /// The thread's project, by id and name.
    fn project_of(&self, agent: &Agent) -> Option<&Project> {
        let wt = self.worktrees.get(agent.worktree_id.as_str())?;
        self.projects.get(wt.project_id.as_str())
    }

    /// Whether it's a lead's thread, as the assistant's file tells them.
    fn is_lead(&self, a: &Agent) -> bool {
        let wt = self.worktrees.get(a.worktree_id.as_str());
        let (Some(wt), Some(p)) = (wt, self.project_of(a)) else {
            return false;
        };
        crate::assistant::context::leads_name(&a.name, wt.is_main, &p.name)
    }

    /// The threads on a prompt, as a brief lists them.
    pub fn waiting_items(&self) -> Vec<super::schedule::Item> {
        let mut out: Vec<&Agent> = self
            .agents
            .values()
            .filter(|a| !a.archived && a.status == AgentStatus::NeedsFeedback)
            .collect();
        out.sort_by_key(|a| a.status_changed_at);
        out.into_iter()
            .map(|a| super::schedule::Item {
                project: self
                    .project_of(a)
                    .map(|p| p.name.clone())
                    .unwrap_or_default(),
                thread: a.name.clone(),
                agent: Some(a.id.0.clone()),
                machine: None,
                said: None,
            })
            .collect()
    }

    /// Whether the daemon's snapshot is in, so a thread not here is gone.
    pub fn loaded(&self) -> bool {
        self.loaded
    }

    /// Whether anything the icon's count goes by changed since last asked.
    pub fn take_moved(&mut self) -> bool {
        std::mem::take(&mut self.moved)
    }

    /// The threads that aren't archived and where they are, as iconCount.ts
    /// reads them, in one order so two alike are equal.
    pub fn world(&self) -> Value {
        fn rows<'a, T: Serialize + 'a>(all: impl Iterator<Item = (&'a String, &'a T)>) -> Value {
            let sorted: std::collections::BTreeMap<_, _> = all.collect();
            json!(sorted.into_values().collect::<Vec<_>>())
        }
        json!({
            "projects": rows(self.projects.iter()),
            "worktrees": rows(self.worktrees.iter()),
            "agents": rows(self.agents.iter().filter(|(_, a)| !a.archived)),
            "asked": self.turns.asked,
        })
    }

    /// The threads that aren't archived.
    pub(super) fn open(&self) -> impl Iterator<Item = &Agent> {
        self.agents.values().filter(|a| !a.archived)
    }

    /// The thread `id` as it stands now.
    pub fn agent(&self, id: &str) -> Option<&Agent> {
        self.agents.get(id)
    }

    /// Take in one event, and say what changed that a push may be about:
    /// waiting on you, finished after running, stopped with an error, on a
    /// thread that isn't archived.
    pub fn apply(&mut self, event: ServerEvent) -> Option<Change> {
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
                self.loaded = true;
                self.moved = true;
                None
            }
            ServerEvent::EntityUpserted { entity } => {
                self.moved = true;
                match entity {
                    Entity::Project(p) => drop(self.projects.insert(p.id.0.clone(), p)),
                    Entity::Worktree(w) => drop(self.worktrees.insert(w.id.0.clone(), w)),
                    Entity::Agent(a) => drop(self.agents.insert(a.id.0.clone(), a)),
                    _ => {}
                }
                None
            }
            ServerEvent::EntityRemoved { id } => {
                self.moved = true;
                match id {
                    // What's in it goes with it, as in the apps (world.ts).
                    EntityId::Project(p) => {
                        self.projects.remove(&p.0);
                        self.worktrees.retain(|_, w| w.project_id != p);
                        let left = &self.worktrees;
                        self.agents
                            .retain(|_, a| left.contains_key(a.worktree_id.as_str()));
                    }
                    EntityId::Worktree(w) => {
                        self.worktrees.remove(&w.0);
                        self.agents.retain(|_, a| a.worktree_id != w);
                    }
                    EntityId::Agent(a) => drop(self.agents.remove(&a.0)),
                    _ => {}
                }
                None
            }
            ServerEvent::StatusChanged {
                agent,
                status,
                changed_at,
                unseen,
            } => {
                let a = self.agents.get_mut(&agent.0)?;
                if a.status == AgentStatus::Finished {
                    self.turns.left(a, changed_at);
                }
                a.unseen = unseen;
                a.status_changed_at = changed_at;
                self.moved = true;
                let from = std::mem::replace(&mut a.status, status);
                if from == status || a.archived {
                    return None;
                }
                let kind = match status {
                    AgentStatus::NeedsFeedback => Kind::Waiting,
                    AgentStatus::Finished if from == AgentStatus::Running => Kind::Finished,
                    AgentStatus::Terminated => Kind::Stopped,
                    _ => return None,
                };
                let a = a.clone();
                let project = self.project_of(&a);
                Some(Change {
                    kind,
                    agent: a.id.0.clone(),
                    thread: a.name.clone(),
                    project: project.map(|p| p.name.clone()).unwrap_or_default(),
                    project_id: project.map(|p| p.id.0.clone()),
                    texted: project.is_some_and(|p| {
                        crate::assistant::is_its_folder(&p.repo_path.to_string_lossy())
                    }),
                    lead: self.is_lead(&a),
                    session: a.session_id.clone(),
                    agent_kind: serde_json::to_value(a.kind)
                        .ok()
                        .and_then(|v| v.as_str().map(String::from)),
                    waiting: self.waiting(),
                    at: changed_at,
                })
            }
            _ => None,
        }
    }
}

/// A thread's change a push may be about (Threads::apply).
#[derive(Clone, Debug, PartialEq, Serialize, serde::Deserialize)]
pub struct Change {
    pub kind: Kind,
    pub agent: String,
    pub thread: String,
    /// Its project's name ("" when the daemon hasn't said), and id.
    pub project: String,
    pub project_id: Option<String>,
    /// The assistant's own thread (S97): its replies come like texts.
    pub texted: bool,
    /// A project's lead, or the top lead: its replies are chat, not work.
    pub lead: bool,
    /// Its session and agent kind, to read its latest turn.
    pub session: Option<String>,
    pub agent_kind: Option<String>,
    /// Threads waiting on you after it, for the badge.
    pub waiting: usize,
    /// When, by nebula.
    pub at: i64,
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
pub(super) struct Events(pub(super) mpsc::UnboundedSender<(String, Value)>);

impl Sink for Events {
    fn emit(&self, event: &str, payload: Value) {
        let _ = self.0.send((event.to_string(), payload));
    }
}

/// The paired phones, and what's needed to reach them.
#[derive(Clone)]
pub struct Phones {
    pub apns: Arc<super::apns::Apns>,
    pub devices: Arc<super::devices::Devices>,
    pub icon: Arc<super::icon::Icon>,
}

/// Where a note goes: Web Push's subscriptions, and paired devices with an
/// APNs token (apns.rs) when APNs is set up.
#[derive(Clone)]
pub struct Targets {
    pub web: Option<Arc<Store>>,
    pub apns: Option<Phones>,
    /// This machine's name, which an Apple notification carries.
    pub here: String,
}

impl Targets {
    pub(super) fn send(&self, note: Note) {
        if let Some(store) = &self.web {
            tokio::spawn(send_all(store.clone(), note.clone()));
        }
        if let Some(to) = &self.apns {
            tokio::spawn(super::apns::send_all(to.clone(), note, self.here.clone()));
        }
    }

    /// Give each phone's icon its number, where it shows another.
    pub(super) fn settle(&self) {
        if let Some(Phones {
            apns,
            devices,
            icon,
        }) = self.apns.clone()
        {
            tokio::spawn(icon.settle(apns, devices, self.here.clone()));
        }
    }
}

/// Watch the daemon for as long as the server runs, reconnecting when it
/// goes, and push what the rules say to, when they say (pusher.rs).
pub async fn watch(targets: Targets) {
    super::pusher::watch(targets).await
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
                open: None,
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
