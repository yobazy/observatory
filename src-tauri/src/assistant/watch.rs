//! Keeping the assistant (S97) in `observatory serve`: a daemon connection
//! of its own, as the scheduler's (schedules/watch.rs), that knows the
//! projects, worktrees and threads, and each tick, while this machine's
//! prefs have the assistant on and this process holds the `assistant`
//! lease, takes run.rs's step and refreshes `context.md`.

use super::asking::{Asking, Finished};
use super::context::{self, Machine};
use super::desk::{Desks, Lead};
use super::plan::{Proj, Thread, Tree, World};
use super::run::{self, Did, Nebula, Runner};
use super::{Status, LEASE};
use crate::claude_models::ClaudeModel;
use crate::daemon::{self, DaemonState, Sink};
use crate::health::lease::{self, Lease, Role};
use nebula_core::{AgentRole, Entity, EntityId, ServerEvent};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{mpsc, oneshot};

const TICK: Duration = Duration::from_secs(10);
const RECONNECT: Duration = Duration::from_secs(5);

type Reply = Result<Option<EntityId>, String>;
type Acks = Arc<Mutex<HashMap<u64, oneshot::Sender<Reply>>>>;

#[derive(Default)]
struct Seen {
    projects: HashMap<String, nebula_core::Project>,
    worktrees: HashMap<String, nebula_core::Worktree>,
    agents: HashMap<String, nebula_core::Agent>,
}

/// A serde enum's word: `running`, `claude`.
fn word<T: serde::Serialize>(v: &T) -> String {
    serde_json::to_value(v)
        .ok()
        .and_then(|v| v.as_str().map(String::from))
        .unwrap_or_default()
}

impl Seen {
    fn world(&self) -> World {
        World {
            projects: self
                .projects
                .values()
                .map(|p| Proj {
                    id: p.id.0.clone(),
                    name: p.name.clone(),
                    repo_path: p.repo_path.to_string_lossy().into_owned(),
                })
                .collect(),
            worktrees: self
                .worktrees
                .values()
                .map(|t| Tree {
                    id: t.id.0.clone(),
                    project_id: t.project_id.0.clone(),
                    path: t.path.to_string_lossy().into_owned(),
                    branch: t.branch.clone(),
                    is_main: t.is_main,
                })
                .collect(),
            threads: self
                .agents
                .values()
                .map(|a| Thread {
                    id: a.id.0.clone(),
                    worktree_id: a.worktree_id.0.clone(),
                    name: a.name.clone(),
                    status: word(&a.status),
                    archived: a.archived,
                    unseen: a.unseen,
                    alive: a.alive,
                    kind: word(&a.kind),
                    orchestrator: a.role == AgentRole::Orchestrator,
                    status_changed_at: a.status_changed_at,
                })
                .collect(),
        }
    }
}

/// The daemon's world as the keeper sees it now, for drive/.
static SEEN: Mutex<Option<Arc<Mutex<Seen>>>> = Mutex::new(None);

/// The conversation the thread `agent` is in; none while the daemon is away.
pub(super) fn session_of(agent: &str) -> Option<String> {
    let seen = SEEN.lock().ok()?.clone()?;
    let s = seen.lock().ok()?;
    s.agents.get(agent).and_then(|a| a.session_id.clone())
}

/// The projects, worktrees and threads now; none while the daemon is away.
pub(super) fn world_now() -> Option<World> {
    let seen = SEEN.lock().ok()?.clone()?;
    let w = seen.lock().ok()?.world();
    Some(w)
}

fn set_seen(seen: Option<Arc<Mutex<Seen>>>) {
    if let Ok(mut s) = SEEN.lock() {
        *s = seen;
    }
}

struct Events {
    seen: Arc<Mutex<Seen>>,
    acks: Acks,
    gone: mpsc::UnboundedSender<()>,
}

impl Sink for Events {
    fn emit(&self, event: &str, payload: Value) {
        if event == daemon::LINK {
            if payload.get("state").and_then(Value::as_str) == Some("disconnected") {
                let _ = self.gone.send(());
            }
            return;
        }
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
        let Ok(mut w) = self.seen.lock() else {
            return;
        };
        match ev {
            ServerEvent::Snapshot {
                projects,
                worktrees,
                agents,
                ..
            } => {
                w.projects = projects.into_iter().map(|p| (p.id.0.clone(), p)).collect();
                w.worktrees = worktrees.into_iter().map(|t| (t.id.0.clone(), t)).collect();
                w.agents = agents.into_iter().map(|a| (a.id.0.clone(), a)).collect();
            }
            ServerEvent::EntityUpserted { entity } => match entity {
                Entity::Project(p) => drop(w.projects.insert(p.id.0.clone(), p)),
                Entity::Worktree(t) => drop(w.worktrees.insert(t.id.0.clone(), t)),
                Entity::Agent(a) => drop(w.agents.insert(a.id.0.clone(), a)),
                _ => {}
            },
            ServerEvent::EntityRemoved { id } => match id {
                EntityId::Project(p) => drop(w.projects.remove(&p.0)),
                EntityId::Worktree(t) => drop(w.worktrees.remove(&t.0)),
                EntityId::Agent(a) => drop(w.agents.remove(&a.0)),
                _ => {}
            },
            ServerEvent::StatusChanged {
                agent,
                status,
                changed_at,
                unseen,
            } => {
                if let Some(a) = w.agents.get_mut(&agent.0) {
                    // A session that ended is terminated; one that moves on
                    // otherwise is alive (a restart's comes this way).
                    a.alive = word(&status) != "terminated";
                    a.status = status;
                    a.status_changed_at = changed_at;
                    a.unseen = unseen;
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
    seen: Arc<Mutex<Seen>>,
    acks: Acks,
    req: AtomicU64,
}

impl Daemon {
    async fn request(&self, variant: &str, mut body: Value, wait: Duration) -> Reply {
        let req_id = self.req.fetch_add(1, Ordering::Relaxed);
        body["req_id"] = json!(req_id);
        let (tx, rx) = oneshot::channel();
        self.acks
            .lock()
            .map_err(|e| e.to_string())?
            .insert(req_id, tx);
        if let Err(e) = daemon::send_to(&self.state, json!({ variant: body })).await {
            self.acks.lock().map_err(|e| e.to_string())?.remove(&req_id);
            return Err(e);
        }
        match tokio::time::timeout(wait, rx).await {
            Ok(Ok(r)) => r,
            _ => {
                self.acks.lock().map_err(|e| e.to_string())?.remove(&req_id);
                Err("the daemon didn't answer in time".into())
            }
        }
    }
}

/// Settings › Agents' Claude model, as New task sends it.
fn claude_model(settings: &Value) -> Option<String> {
    let m = settings.get("claude_model")?.as_str()?;
    (!m.is_empty() && m != "default").then(|| m.to_string())
}

/// The light model it starts on when Settings names none: a text needs no
/// more. Sonnet as this machine's Claude Code offers it, since one it
/// doesn't (an organisation's list) is refused at startup; none then, which
/// is Claude Code's own default.
fn light_model(offered: &[ClaudeModel]) -> Option<String> {
    let sonnet = |m: &&ClaudeModel| m.id.contains("sonnet") && !m.older;
    let exact = offered.iter().find(|m| m.id == "sonnet");
    exact
        .or_else(|| offered.iter().find(sonnet))
        .map(|m| m.id.clone())
}

impl Nebula for Daemon {
    fn world(&self) -> World {
        self.seen.lock().map(|s| s.world()).unwrap_or_default()
    }

    async fn add_project(&self, folder: &Path) -> Result<(), String> {
        let body = json!({
            "path": folder,
            "name": super::NAME,
            "create_missing": true,
        });
        self.request("AddProject", body, Duration::from_secs(60))
            .await
            .map(|_| ())
    }

    async fn create_agent(&self, worktree: &str, folder: &Path) -> Result<String, String> {
        // Its folder's trust prompt, pre-accepted: it's the serve's own
        // folder, and no one is there to answer.
        let f = folder.to_string_lossy().into_owned();
        if let Err(e) = crate::trust::trust_folder("claude-json".into(), f.clone(), vec![f]).await {
            eprintln!("assistant: couldn't pre-accept its folder's trust: {e}");
        }
        let model = match claude_model(&daemon::read_settings()) {
            Some(m) => Some(m),
            None => light_model(&crate::claude_models::claude_models().await),
        };
        let body = json!({
            "worktree": worktree,
            "name": super::NAME,
            "kind": "claude",
            "custom_harness": null,
            "model": model,
            "effort": null,
            "auto_title": false,
            "cloud_prompt": null,
            "starting_prompt": null,
            "issue_url": null,
            "role": "orchestrator",
        });
        match self
            .request("CreateAgent", body, Duration::from_secs(60))
            .await?
        {
            Some(EntityId::Agent(a)) => Ok(a.0),
            _ => Err("the daemon didn't name the new thread".into()),
        }
    }

    async fn hold(&self, agent: &str) -> Result<(), String> {
        let attach = json!({ "Attach": {
            "session": { "Agent": agent },
            "from_seq": null,
            "cols": 120,
            "rows": 40,
        } });
        daemon::send_to(&self.state, attach).await
    }

    async fn restart(&self, agent: &str) -> Result<(), String> {
        self.request(
            "RestartAgent",
            json!({ "id": agent }),
            Duration::from_secs(60),
        )
        .await
        .map(|_| ())
    }
}

fn status_of(did: &Did, on: bool, folder: &Path) -> Status {
    let (kept, agent_id, why) = match did {
        Did::Off => (false, None, Some("It's off on this machine.".to_string())),
        Did::NotHeld => (
            false,
            None,
            Some("Another process here keeps it.".to_string()),
        ),
        Did::Running(a) => (true, Some(a.clone()), None),
        Did::Created(a) | Did::Restarted(a) => {
            (true, Some(a.clone()), Some("Starting.".to_string()))
        }
        Did::AddedProject => (true, None, Some("Starting.".to_string())),
        Did::Waiting(w) => (true, None, Some(w.clone())),
        Did::Failed(e) => (true, None, Some(e.clone())),
    };
    Status {
        on,
        kept,
        agent_id,
        folder: Some(folder.display().to_string()),
        why,
        home: None,
    }
}

impl Daemon {
    /// The finished threads the context file tells of, and the top lead, with the conversation
    /// each is in.
    fn finished(&self, w: &World, folder: &Path) -> Vec<Finished> {
        let Ok(seen) = self.seen.lock() else {
            return Vec::new();
        };
        let top = context::leads(w, folder).into_iter();
        let top = top.filter(|(_, _, a)| context::is_top(a));
        context::listed(w, folder)
            .into_iter()
            .chain(top)
            .filter(|(_, _, a)| a.status == "finished")
            .filter_map(|(_, _, a)| {
                Some(Finished {
                    agent: a.id.clone(),
                    session: seen.agents.get(&a.id)?.session_id.clone()?,
                    kind: a.kind.clone(),
                    at: a.status_changed_at,
                })
            })
            .collect()
    }

    /// The projects' leads that are running, each with its conversation.
    fn leads(&self, w: &World, folder: &Path) -> Vec<Lead> {
        let Ok(seen) = self.seen.lock() else {
            return Vec::new();
        };
        context::leads(w, folder)
            .into_iter()
            .filter(|(_, _, a)| !context::is_top(a))
            .filter_map(|(_, _, a)| {
                Some(Lead {
                    agent: a.id.clone(),
                    session: seen.agents.get(&a.id)?.session_id.clone()?,
                    kind: a.kind.clone(),
                })
            })
            .collect()
    }
}

/// This machine for the context file: its threads, what its leads need from
/// you, and its Matrix's top idea.
async fn this_machine(
    d: &Daemon,
    (asking, desks): &mut (Asking, Desks),
    folder: &Path,
    now: i64,
) -> Machine {
    let w = d.world();
    asking.catch_up(d.finished(&w, folder), now).await;
    let open = desks.catch_up(d.leads(&w, folder)).await;
    let name = crate::serve::machines::here();
    let mut m = context::here(&w, &name, folder, &asking.now(), &asking.headlines(), &open);
    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    m.top = crate::serve::brief::top_idea(&crate::settings::read_desktop_prefs(), &today);
    m
}

/// The context file's words for now and for when a machine was heard from.
fn local_time(ms: i64) -> String {
    chrono::DateTime::from_timestamp_millis(ms)
        .map(|t| {
            t.with_timezone(&chrono::Local)
                .format("at %H:%M on %Y-%m-%d")
                .to_string()
        })
        .unwrap_or_default()
}

/// Keep the assistant for as long as the process runs, reconnecting when
/// the daemon goes.
pub async fn run() {
    let Some(folder) = super::folder() else {
        super::set_status(Status {
            why: Some("No home folder to keep it in.".into()),
            ..Status::default()
        });
        return;
    };
    let dir = crate::app_dirs::config_dir().unwrap_or_else(|_| std::env::temp_dir());
    let key = lease::daemon_key(&nebula_core::paths::socket_path());
    let mut lease = Lease::named(&dir, LEASE, &key, Role::Serve);
    let mut runner = Runner::new(folder.clone());
    let mut last: Option<Did> = None;
    let mut read = (Asking::default(), Desks::default());
    loop {
        let (gone_tx, mut gone) = mpsc::unbounded_channel();
        let seen = Arc::new(Mutex::new(Seen::default()));
        let acks: Acks = Arc::new(Mutex::new(HashMap::new()));
        let sink = Arc::new(Events {
            seen: seen.clone(),
            acks: acks.clone(),
            gone: gone_tx,
        });
        let state = DaemonState::default();
        if daemon::open(sink, &state, false).await.is_ok() {
            set_seen(Some(seen.clone()));
            let d = Daemon {
                state,
                seen,
                acks,
                req: AtomicU64::new(1 << 42),
            };
            tokio::time::sleep(Duration::from_secs(2)).await;
            let mut tick = tokio::time::interval(TICK);
            loop {
                tokio::select! {
                    _ = tick.tick() => {
                        let now = chrono::Utc::now().timestamp_millis();
                        let on = super::on_in(&crate::settings::read_desktop_prefs());
                        let did = run::tick(&mut runner, &mut lease, &d, on, now).await;
                        if last.as_ref() != Some(&did) {
                            println!("assistant: {did:?}");
                        }
                        super::set_status(status_of(&did, on, &folder));
                        if !matches!(did, Did::Off | Did::NotHeld) {
                            let here = this_machine(&d, &mut read, &folder, now).await;
                            super::set_here(&here);
                            let mut machines = vec![here];
                            machines.extend(super::others::others());
                            let text = context::render(&machines, now, &local_time);
                            if let Err(e) = super::refresh_context(&folder, &text) {
                                eprintln!("assistant: {e}");
                            }
                        }
                        last = Some(did);
                    }
                    _ = gone.recv() => break,
                }
            }
            set_seen(None);
            d.state.close().await;
        }
        runner.forget_hold();
        lease.release();
        tokio::time::sleep(RECONNECT).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn offered(id: &str, older: bool) -> ClaudeModel {
        ClaudeModel {
            id: id.into(),
            resolved: None,
            name: id.into(),
            line: String::new(),
            efforts: vec![],
            older,
        }
    }

    #[test]
    fn it_starts_on_sonnet_unless_settings_name_a_model_or_this_machine_has_none() {
        let set = |m: &str| claude_model(&json!({ "claude_model": m }));
        assert_eq!(set("opus"), Some("opus".into()));
        assert_eq!((set("default"), set("")), (None, None));
        assert_eq!(claude_model(&json!({})), None);

        let all = [
            offered("opus", false),
            offered("claude-sonnet-4-5", true),
            offered("sonnet", false),
        ];
        assert_eq!(light_model(&all), Some("sonnet".into()));
        // A list of full ids: the one it offers, not an older version.
        let ids = [
            offered("claude-sonnet-4-5", true),
            offered("claude-sonnet-5", false),
        ];
        assert_eq!(light_model(&ids), Some("claude-sonnet-5".into()));
        assert_eq!(light_model(&all[..1]), None);
    }
}
