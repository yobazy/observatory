//! Another machine starting a thread here (S138), for one of its threads'
//! `observatory spawn` (spawn_on/):
//!
//! - `GET /agent/projects`: this machine's projects' names, in the daemon's
//!   order.
//! - `POST /agent/spawn` `{project, worktree?, base?, kind, task, model?,
//!   effort?}`: a new thread in that project, on its main checkout or on the
//!   worktree for `worktree` (made from `base` when there's none), with the
//!   task as its first prompt, as the app's + starts one. Its model and
//!   effort are the ask's, else Settings' launch ones for the kind (S139).
//!   Answers `{id, name, project, branch}`.
//!
//! Any paired device may, a phone included (a device has no kind yet, and a
//! paired phone already drives threads over `/ws`): its device token, past
//! the owner check, is what lets it in. Each request gets a daemon
//! connection of its own for as long as it takes.

use super::devices::Device;
use crate::daemon::{self, DaemonState, Sink};
use axum::extract::Request;
use axum::http::{header, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use nebula_core::{Entity, EntityId, ServerEvent};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{oneshot, Notify};

pub const PROJECTS: &str = "/agent/projects";
pub const SPAWN: &str = "/agent/spawn";

pub fn is_route(path: &str) -> bool {
    path == PROJECTS || path == SPAWN
}

#[derive(Debug, Deserialize)]
pub struct Ask {
    pub project: String,
    #[serde(default)]
    pub worktree: Option<String>,
    #[serde(default)]
    pub base: Option<String>,
    pub kind: String,
    pub task: String,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub effort: Option<String>,
}

/// The efforts each kind `--kind` takes starts with, as `launch.ts` lists them.
pub(crate) fn efforts(kind: &str) -> &'static [&'static str] {
    match kind {
        "claude" => &["low", "medium", "high", "xhigh", "max"],
        "codex" => &["minimal", "low", "medium", "high", "xhigh"],
        _ => &[],
    }
}

/// Whether a thread of `kind` can start on this model and effort, or a
/// one-line reason it can't: an effort it doesn't list, or a model that
/// isn't one id. Either may be left out, for Settings'.
pub(crate) fn check_launch(
    kind: &str,
    model: Option<&str>,
    effort: Option<&str>,
) -> Result<(), String> {
    if let Some(m) = model.map(str::trim).filter(|m| !m.is_empty()) {
        if m.starts_with('-') || m.contains(char::is_whitespace) {
            return Err(format!(
                "--model takes one model id, like claude-sonnet-5-5 or sonnet, not {m}."
            ));
        }
    }
    let Some(e) = effort.map(str::trim).filter(|e| !e.is_empty()) else {
        return Ok(());
    };
    let levels = efforts(kind);
    if levels.contains(&e) {
        return Ok(());
    }
    let (last, rest) = levels.split_last().unwrap_or((&"", &[]));
    Err(format!(
        "--effort for {kind} is {} or {last}, not {e}.",
        rest.join(", ")
    ))
}

/// The CreateAgent the daemon gets for `ask`: its model and effort over
/// Settings' launch ones for the kind.
pub(crate) fn agent_body(ask: &Ask, worktree: &str, name: &str, settings: &Value) -> Value {
    let launch = |given: &Option<String>, which: &str| match given.as_deref().map(str::trim) {
        Some(v) if !v.is_empty() => json!(v),
        _ => crate::schedules::watch::launch_setting(settings, &ask.kind, which),
    };
    json!({
        "worktree": worktree,
        "name": name,
        "kind": ask.kind,
        "custom_harness": null,
        "model": launch(&ask.model, "model"),
        "effort": launch(&ask.effort, "effort"),
        "auto_title": true,
        "cloud_prompt": null,
        "starting_prompt": crate::close_line::with_close_line(ask.task.trim(), &ask.kind),
        "issue_url": null,
    })
}

/// A refusal: its status and its words.
type Refusal = (StatusCode, String);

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

pub async fn route(req: Request, device: Option<&Device>) -> Response {
    if device.is_none() {
        return reply(
            StatusCode::FORBIDDEN,
            json!("Only a paired device starts threads here: pair it in its Settings › Machines."),
        );
    }
    let path = req.uri().path().to_string();
    let done = match (req.method().clone(), path.as_str()) {
        (Method::GET, PROJECTS) => projects().await,
        (Method::POST, SPAWN) => match axum::body::to_bytes(req.into_body(), 64 << 10).await {
            Ok(bytes) => match serde_json::from_slice::<Ask>(&bytes) {
                Ok(ask) => spawn(ask).await,
                Err(e) => Err((StatusCode::BAD_REQUEST, format!("Bad request: {e}"))),
            },
            Err(e) => Err((StatusCode::BAD_REQUEST, e.to_string())),
        },
        _ => Err((StatusCode::METHOD_NOT_ALLOWED, "Not here".into())),
    };
    match done {
        Ok(v) => reply(StatusCode::OK, v),
        Err((status, why)) => reply(status, json!(why)),
    }
}

// ---- choosing ----

/// The project `wanted` names (its name, any case), or a one-line reason
/// with the names there are, in the daemon's order.
pub fn pick_project<'a>(
    projects: &'a [nebula_core::Project],
    wanted: &str,
    here: &str,
) -> Result<&'a nebula_core::Project, String> {
    let wanted = wanted.trim();
    if let Some(p) = projects
        .iter()
        .find(|p| p.name.eq_ignore_ascii_case(wanted))
    {
        return Ok(p);
    }
    let names = names(projects);
    if names.is_empty() {
        return Err(format!("{here} has no projects yet."));
    }
    Err(format!(
        "No project called {wanted} on {here}. Projects there: {}.",
        names.join(", ")
    ))
}

fn names(projects: &[nebula_core::Project]) -> Vec<String> {
    let mut sorted: Vec<&nebula_core::Project> = projects.iter().collect();
    sorted.sort_by_key(|p| p.sort_order);
    sorted.iter().map(|p| p.name.clone()).collect()
}

/// The first `agent-N` no thread in the worktree has, as New task names one.
pub fn next_name(taken: &[&str]) -> String {
    (1..)
        .map(|n| format!("agent-{n}"))
        .find(|n| !taken.contains(&n.as_str()))
        .unwrap_or_default()
}

// ---- one daemon connection ----

type Reply = Result<Option<EntityId>, String>;

#[derive(Default)]
struct World {
    projects: Vec<nebula_core::Project>,
    worktrees: Vec<nebula_core::Worktree>,
    agents: Vec<nebula_core::Agent>,
}

#[derive(Default)]
struct Heard {
    world: Mutex<Option<World>>,
    snapshot: Notify,
    acks: Mutex<HashMap<u64, oneshot::Sender<Reply>>>,
}

impl Sink for Heard {
    fn emit(&self, event: &str, payload: Value) {
        if event != daemon::EVENT {
            return;
        }
        let Ok(ev) = serde_json::from_value::<ServerEvent>(payload) else {
            return;
        };
        let answer = |id: u64, r: Reply| {
            if let Some(tx) = self.acks.lock().ok().and_then(|mut m| m.remove(&id)) {
                let _ = tx.send(r);
            }
        };
        match ev {
            ServerEvent::Snapshot {
                projects,
                worktrees,
                agents,
                ..
            } => {
                if let Ok(mut w) = self.world.lock() {
                    *w = Some(World {
                        projects,
                        worktrees,
                        agents,
                    });
                }
                self.snapshot.notify_one();
            }
            ServerEvent::EntityUpserted {
                entity: Entity::Worktree(t),
            } => {
                if let Ok(mut w) = self.world.lock() {
                    if let Some(w) = w.as_mut() {
                        w.worktrees.retain(|x| x.id != t.id);
                        w.worktrees.push(t);
                    }
                }
            }
            ServerEvent::Ack { req_id, created } => answer(req_id, Ok(created)),
            ServerEvent::Error {
                req_id: Some(req_id),
                message,
            } => answer(req_id, Err(message)),
            _ => {}
        }
    }
}

struct Daemon {
    state: DaemonState,
    heard: Arc<Heard>,
    req: AtomicU64,
}

fn failed(why: impl Into<String>) -> Refusal {
    (StatusCode::BAD_GATEWAY, why.into())
}

impl Daemon {
    /// Connected, with the daemon's Snapshot in.
    async fn open() -> Result<Daemon, Refusal> {
        let heard = Arc::new(Heard::default());
        let state = DaemonState::default();
        let ready = heard.snapshot.notified();
        daemon::open(heard.clone(), &state, false)
            .await
            .map_err(failed)?;
        if tokio::time::timeout(Duration::from_secs(10), ready)
            .await
            .is_err()
        {
            state.close().await;
            return Err(failed("This machine's daemon didn't send its threads."));
        }
        Ok(Daemon {
            state,
            heard,
            req: AtomicU64::new(1 << 42),
        })
    }

    fn with<T>(&self, f: impl FnOnce(&World) -> T) -> Result<T, Refusal> {
        let w = self.heard.world.lock().map_err(|e| failed(e.to_string()))?;
        w.as_ref()
            .map(f)
            .ok_or_else(|| failed("No threads heard yet."))
    }

    async fn request(&self, variant: &str, mut body: Value, wait: Duration) -> Reply {
        let req_id = self.req.fetch_add(1, Ordering::Relaxed);
        body["req_id"] = json!(req_id);
        let (tx, rx) = oneshot::channel();
        if let Ok(mut acks) = self.heard.acks.lock() {
            acks.insert(req_id, tx);
        }
        daemon::send_to(&self.state, json!({ variant: body })).await?;
        match tokio::time::timeout(wait, rx).await {
            Ok(Ok(r)) => r,
            _ => Err("the daemon didn't answer in time".into()),
        }
    }
}

async fn projects() -> Result<Value, Refusal> {
    let d = Daemon::open().await?;
    let names = d.with(|w| names(&w.projects));
    d.state.close().await;
    Ok(json!({ "machine": super::machines::here(), "projects": names? }))
}

async fn spawn(ask: Ask) -> Result<Value, Refusal> {
    if ask.kind != "claude" && ask.kind != "codex" {
        return Err((
            StatusCode::BAD_REQUEST,
            format!("--kind is claude or codex, not {}.", ask.kind),
        ));
    }
    let started = open_and_start(ask).await?;
    println!(
        "observatory: started {} in {} for another machine",
        started["name"].as_str().unwrap_or("a thread"),
        started["project"].as_str().unwrap_or("a project")
    );
    Ok(started)
}

/// A thread one on this machine asked for (team/): `{id, name, project,
/// branch}`, as another machine's gets.
pub(crate) async fn start_here(ask: Ask) -> Result<Value, String> {
    open_and_start(ask).await.map_err(|(_, why)| why)
}

type Tree = (
    Vec<nebula_core::Project>,
    Vec<nebula_core::Worktree>,
    Vec<nebula_core::Agent>,
);

/// This machine's projects, worktrees and threads, from its daemon.
pub(crate) async fn world() -> Result<Tree, String> {
    let d = Daemon::open().await.map_err(|(_, why)| why)?;
    let tree = d.with(|w| (w.projects.clone(), w.worktrees.clone(), w.agents.clone()));
    d.state.close().await;
    tree.map_err(|(_, why)| why)
}

async fn open_and_start(ask: Ask) -> Result<Value, Refusal> {
    if ask.task.trim().is_empty() {
        return Err((StatusCode::BAD_REQUEST, "A thread needs a task.".into()));
    }
    check_launch(&ask.kind, ask.model.as_deref(), ask.effort.as_deref())
        .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    let d = Daemon::open().await?;
    let started = start(&d, &ask).await;
    d.state.close().await;
    started
}

async fn start(d: &Daemon, ask: &Ask) -> Result<Value, Refusal> {
    let here = super::machines::here();
    let project = d.with(|w| {
        pick_project(&w.projects, &ask.project, &here)
            .cloned()
            .map_err(|e| (StatusCode::NOT_FOUND, e))
    })??;
    let branch = ask
        .worktree
        .as_deref()
        .map(str::trim)
        .filter(|b| !b.is_empty());
    let found = d.with(|w| {
        w.worktrees
            .iter()
            .find(|t| {
                t.project_id == project.id
                    && match branch {
                        Some(b) => t.branch == b,
                        None => t.is_main,
                    }
            })
            .map(|t| (t.id.0.clone(), t.branch.clone()))
    })?;
    let (worktree, branch) = match (found, branch) {
        (Some(found), _) => found,
        (None, None) => {
            return Err(failed(format!(
                "{} has no main checkout here.",
                project.name
            )))
        }
        (None, Some(b)) => {
            let settings = daemon::read_settings();
            let base = match ask.base.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                Some(b) => json!(b),
                None => match settings.get("worktree_base_branch").and_then(Value::as_str) {
                    Some(b) if !b.trim().is_empty() => json!(b.trim()),
                    _ => Value::Null,
                },
            };
            let body = json!({ "project": project.id.0, "branch": b, "base": base });
            match d
                .request("CreateWorktree", body, Duration::from_secs(120))
                .await
                .map_err(failed)?
            {
                Some(EntityId::Worktree(w)) => {
                    trust(d, &project, &w.0, &ask.kind).await;
                    (w.0, b.to_string())
                }
                _ => return Err(failed("The daemon didn't name the new worktree.")),
            }
        }
    };
    let name = d.with(|w| {
        let taken: Vec<&str> = w
            .agents
            .iter()
            .filter(|a| a.worktree_id.0 == worktree)
            .map(|a| a.name.as_str())
            .collect();
        next_name(&taken)
    })?;
    let body = agent_body(ask, &worktree, &name, &daemon::read_settings());
    match d
        .request("CreateAgent", body, Duration::from_secs(60))
        .await
        .map_err(failed)?
    {
        Some(EntityId::Agent(a)) => {
            Ok(json!({ "id": a.0, "name": name, "project": project.name, "branch": branch }))
        }
        _ => Err(failed("The daemon didn't name the new thread.")),
    }
}

/// A new worktree's folder-trust prompt, pre-accepted as New task does when
/// Settings has it on: no one is at that machine to answer it.
async fn trust(d: &Daemon, project: &nebula_core::Project, worktree: &str, kind: &str) {
    let on = crate::settings::read_desktop_prefs()
        .get("trustPreflight")
        .and_then(Value::as_bool)
        == Some(true);
    let Some(step) = crate::schedules::watch::trust_step(kind).filter(|_| on) else {
        return;
    };
    let mut path = None;
    for _ in 0..30 {
        path = d
            .with(|w| {
                w.worktrees
                    .iter()
                    .find(|t| t.id.0 == worktree)
                    .map(|t| t.path.clone())
            })
            .ok()
            .flatten();
        if path.is_some() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let Some(path) = path else { return };
    let mut roots = vec![project.repo_path.to_string_lossy().into_owned()];
    if let Some(parent) = path.parent() {
        roots.push(parent.to_string_lossy().into_owned());
    }
    let folder = path.to_string_lossy().into_owned();
    if let Err(e) = crate::trust::trust_folder(step.into(), folder, roots).await {
        eprintln!(
            "observatory: couldn't pre-accept trust for {}: {e}",
            path.display()
        );
    }
}

#[cfg(test)]
#[path = "spawn_tests.rs"]
mod tests;
