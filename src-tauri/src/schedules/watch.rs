//! The scheduler (S93): a daemon connection of its own, as session health's
//! watcher has, that knows the projects and worktrees, and each tick, while
//! this process holds the machine's `schedules` lease, starts what's due
//! (run.rs). `observatory serve` runs it, and so does the desktop app; the
//! lease keeps the starting to one of them. Either way it tells the apps
//! when the tasks' file changes.

use super::run::{self, Launcher, Project};
use super::{global, LEASE};
use crate::daemon::{self, DaemonState, Sink};
use crate::health::lease::{Lease, Role};
use nebula_core::{Entity, EntityId, ServerEvent};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{mpsc, oneshot};

const TICK: Duration = Duration::from_secs(10);
const RECONNECT: Duration = Duration::from_secs(5);

type Reply = Result<Option<EntityId>, String>;
type Acks = Arc<Mutex<HashMap<u64, oneshot::Sender<Reply>>>>;

#[derive(Default)]
struct World {
    projects: HashMap<String, nebula_core::Project>,
    worktrees: HashMap<String, nebula_core::Worktree>,
}

/// The daemon's events, as the projects and worktrees they describe and the
/// answers to this connection's requests.
struct Events {
    world: Arc<Mutex<World>>,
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
        let Ok(mut w) = self.world.lock() else {
            return;
        };
        match ev {
            ServerEvent::Snapshot {
                projects,
                worktrees,
                ..
            } => {
                w.projects = projects.into_iter().map(|p| (p.id.0.clone(), p)).collect();
                w.worktrees = worktrees.into_iter().map(|t| (t.id.0.clone(), t)).collect();
            }
            ServerEvent::EntityUpserted { entity } => match entity {
                Entity::Project(p) => drop(w.projects.insert(p.id.0.clone(), p)),
                Entity::Worktree(t) => drop(w.worktrees.insert(t.id.0.clone(), t)),
                _ => {}
            },
            ServerEvent::EntityRemoved { id } => match id {
                EntityId::Project(p) => drop(w.projects.remove(&p.0)),
                EntityId::Worktree(t) => drop(w.worktrees.remove(&t.0)),
                _ => {}
            },
            ServerEvent::Ack { req_id, created } => answer(req_id, Ok(created)),
            ServerEvent::Error {
                req_id: Some(req_id),
                message,
            } => answer(req_id, Err(message)),
            _ => {}
        }
    }
}

/// The daemon, as a run needs it.
struct Daemon {
    state: DaemonState,
    world: Arc<Mutex<World>>,
    acks: Acks,
    req: AtomicU64,
}

/// nebula's `CreateAgent` for a run.
fn agent_body(settings: &Value, worktree: &str, name: &str, kind: &str, prompt: &str) -> Value {
    json!({
        "worktree": worktree,
        "name": name,
        "kind": kind,
        "custom_harness": null,
        "model": launch_setting(settings, kind, "model"),
        "effort": launch_setting(settings, kind, "effort"),
        "auto_title": false,
        "cloud_prompt": null,
        "starting_prompt": crate::close_line::with_close_line(prompt, kind),
        "issue_url": null,
    })
}

/// The CLI's model or effort as Settings › Agents has it, as New task sends.
pub(crate) fn launch_setting(settings: &Value, kind: &str, which: &str) -> Value {
    let stem = if kind == "open_code" {
        "opencode"
    } else {
        kind
    };
    match settings
        .get(format!("{stem}_{which}"))
        .and_then(Value::as_str)
    {
        Some(v) if !v.is_empty() && v != "default" => json!(v),
        _ => Value::Null,
    }
}

/// The trust step for a CLI, as `launch.ts` has it.
pub(crate) fn trust_step(kind: &str) -> Option<&'static str> {
    match kind {
        "claude" => Some("claude-json"),
        "codex" => Some("codex-toml"),
        "cursor" => Some("cursor-file"),
        _ => None,
    }
}

impl Daemon {
    /// A request and its Ack's created id, or the daemon's error.
    async fn request(&self, variant: &str, mut body: Value, wait: Duration) -> Reply {
        let req_id = self.req.fetch_add(1, Ordering::Relaxed);
        body["req_id"] = json!(req_id);
        let (tx, rx) = oneshot::channel();
        self.acks
            .lock()
            .map_err(|e| e.to_string())?
            .insert(req_id, tx);
        let sent = daemon::send_to(&self.state, json!({ variant: body })).await;
        if let Err(e) = sent {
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

    fn worktree_path(&self, id: &str) -> Option<PathBuf> {
        let w = self.world.lock().ok()?;
        w.worktrees.get(id).map(|t| t.path.clone())
    }
}

impl Launcher for Daemon {
    fn project(&self, repo: &str) -> Option<Project> {
        let w = self.world.lock().ok()?;
        let p = w
            .projects
            .values()
            .find(|p| p.repo_path == Path::new(repo))?;
        let main = w
            .worktrees
            .values()
            .find(|t| t.project_id == p.id && t.is_main)
            .map(|t| t.id.0.clone());
        Some(Project {
            id: p.id.0.clone(),
            path: p.repo_path.clone(),
            main,
        })
    }

    fn worktree_exists(&self, id: &str) -> bool {
        self.worktree_path(id).is_some()
    }

    async fn create_worktree(
        &self,
        project: &Project,
        branch: &str,
        kind: &str,
    ) -> Result<String, String> {
        let settings = daemon::read_settings();
        let base = match settings.get("worktree_base_branch").and_then(Value::as_str) {
            Some(b) if !b.trim().is_empty() => json!(b.trim()),
            _ => Value::Null,
        };
        let body = json!({ "project": project.id, "branch": branch, "base": base });
        let id = match self
            .request("CreateWorktree", body, Duration::from_secs(120))
            .await?
        {
            Some(EntityId::Worktree(w)) => w.0,
            _ => return Err("the daemon didn't name the new worktree".into()),
        };
        // Its folder's trust prompt, pre-accepted as New task does when
        // Settings has it on: no one is there to answer it.
        let on = crate::settings::read_desktop_prefs()
            .get("trustPreflight")
            .and_then(Value::as_bool)
            == Some(true);
        if let (true, Some(step)) = (on, trust_step(kind)) {
            let mut path = None;
            for _ in 0..30 {
                path = self.worktree_path(&id);
                if path.is_some() {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
            if let Some(path) = path {
                let mut roots = vec![project.path.to_string_lossy().into_owned()];
                if let Some(parent) = path.parent() {
                    roots.push(parent.to_string_lossy().into_owned());
                }
                let folder = path.to_string_lossy().into_owned();
                if let Err(e) = crate::trust::trust_folder(step.into(), folder, roots).await {
                    eprintln!(
                        "schedules: couldn't pre-accept trust for {}: {e}",
                        path.display()
                    );
                }
            }
        }
        Ok(id)
    }

    async fn create_agent(
        &self,
        worktree: &str,
        name: &str,
        kind: &str,
        prompt: &str,
    ) -> Result<String, String> {
        let settings = daemon::read_settings();
        let body = agent_body(&settings, worktree, name, kind, prompt);
        match self
            .request("CreateAgent", body, Duration::from_secs(60))
            .await?
        {
            Some(EntityId::Agent(a)) => Ok(a.0),
            _ => Err("the daemon didn't name the new thread".into()),
        }
    }

    async fn check(&self, dir: &Path, command: &str) -> Result<bool, String> {
        let (dir, command) = (dir.to_path_buf(), command.to_string());
        tokio::task::spawn_blocking(move || {
            run::only_if(
                &dir,
                &command,
                crate::router::login_path(),
                run::CHECK_TIMEOUT,
            )
        })
        .await
        .map_err(|e| e.to_string())?
    }
}

/// Schedule for as long as the process runs, reconnecting when the daemon goes.
pub async fn run(role: Role) {
    let g = global();
    let mut lease = Lease::named(&g.dir, LEASE, &g.key, role);
    loop {
        let (gone_tx, mut gone) = mpsc::unbounded_channel();
        let world = Arc::new(Mutex::new(World::default()));
        let acks: Acks = Arc::new(Mutex::new(HashMap::new()));
        let sink = Arc::new(Events {
            world: world.clone(),
            acks: acks.clone(),
            gone: gone_tx,
        });
        let state = DaemonState::default();
        if daemon::open(sink, &state, false).await.is_ok() {
            let d = Daemon {
                state,
                world,
                acks,
                req: AtomicU64::new(1 << 41),
            };
            // A moment for the Snapshot, then every tick.
            tokio::time::sleep(Duration::from_secs(2)).await;
            let mut tick = tokio::time::interval(TICK);
            loop {
                tokio::select! {
                    _ = tick.tick() => {
                        let now = chrono::Utc::now().timestamp_millis();
                        let ran = run::tick(&g.path(), &mut lease, &d, &chrono::Local, now).await;
                        match ran {
                            Ok(outs) => {
                                for o in outs {
                                    println!(
                                        "schedules: {} {}{}",
                                        o.outcome,
                                        o.thread.as_deref().unwrap_or("a run"),
                                        o.why.map(|w| format!(": {w}")).unwrap_or_default()
                                    );
                                }
                            }
                            Err(e) => eprintln!("schedules: {e}"),
                        }
                        g.say_if_changed();
                    }
                    _ = gone.recv() => break,
                }
            }
            d.state.close().await;
        }
        lease.release();
        tokio::time::sleep(RECONNECT).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_codex_run_is_asked_for_its_close_verdict() {
        let prompt = |kind| {
            let body = agent_body(&json!({}), "w1", "Nightly", kind, "Check the links.");
            body["starting_prompt"].as_str().unwrap().to_string()
        };
        assert!(prompt("codex").starts_with("Check the links.\n\nEnd every reply with"));
        assert_eq!(prompt("claude"), "Check the links.");
    }
}
