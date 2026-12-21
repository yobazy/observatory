//! The watcher: a daemon connection of its own, as the scheduler's
//! (schedules/watch.rs), and once a minute, while this process holds the
//! machine's `autoclean` lease, one look over its worktrees (run.rs).

use super::reply::{last_word, Word};
use super::rules::{Thread, Tree};
use super::run::{tick, Landed, Machine};
use super::store::{Hold, Script};
use super::{checks, dir, file, key, LEASE};
use crate::daemon::{self, DaemonState, Sink};
use crate::health::lease::{Lease, Role};
use nebula_core::{
    Agent, AgentRole, Entity, EntityId, Project, ServerEvent, TerminalTab, Worktree,
};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::{mpsc, oneshot};

const TICK: Duration = Duration::from_secs(60);
const RECONNECT: Duration = Duration::from_secs(5);
/// How long a "no" from git or GitHub is gone by before they're asked again.
/// A "yes" is always asked for afresh.
const ASK_AGAIN: Duration = Duration::from_secs(10 * 60);
/// How long git may take over a big checkout.
const REMOVE: Duration = Duration::from_secs(180);

type Reply = Result<(), String>;
type Acks = Arc<Mutex<HashMap<u64, oneshot::Sender<Reply>>>>;

#[derive(Default)]
struct World {
    /// The daemon has said what there is: before that, nothing is gone.
    heard: bool,
    projects: HashMap<String, Project>,
    worktrees: HashMap<String, Worktree>,
    agents: HashMap<String, Agent>,
    terminals: HashMap<String, TerminalTab>,
}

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
                agents,
                terminals,
                ..
            } => {
                w.heard = true;
                w.projects = projects.into_iter().map(|p| (p.id.0.clone(), p)).collect();
                w.worktrees = worktrees.into_iter().map(|t| (t.id.0.clone(), t)).collect();
                w.agents = agents.into_iter().map(|a| (a.id.0.clone(), a)).collect();
                w.terminals = terminals.into_iter().map(|t| (t.id.0.clone(), t)).collect();
            }
            ServerEvent::EntityUpserted { entity } => match entity {
                Entity::Project(p) => drop(w.projects.insert(p.id.0.clone(), p)),
                Entity::Worktree(t) => drop(w.worktrees.insert(t.id.0.clone(), t)),
                Entity::Agent(a) => drop(w.agents.insert(a.id.0.clone(), a)),
                Entity::Terminal(t) => drop(w.terminals.insert(t.id.0.clone(), t)),
                _ => {}
            },
            ServerEvent::EntityRemoved { id } => match id {
                EntityId::Project(p) => drop(w.projects.remove(&p.0)),
                EntityId::Worktree(t) => drop(w.worktrees.remove(&t.0)),
                EntityId::Agent(a) => drop(w.agents.remove(&a.0)),
                EntityId::Terminal(t) => drop(w.terminals.remove(&t.0)),
                _ => {}
            },
            ServerEvent::StatusChanged { agent, status, .. } => {
                if let Some(a) = w.agents.get_mut(&agent.0) {
                    if a.status != status {
                        a.status_changed_at = now();
                    }
                    a.status = status;
                }
            }
            ServerEvent::Ack { req_id, .. } => answer(req_id, Ok(())),
            ServerEvent::Error {
                req_id: Some(req_id),
                message,
            } => answer(req_id, Err(message)),
            _ => {}
        }
    }
}

fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

/// When a nebula id was made: the time a ULID starts with. 0 when it's none.
fn made_at(id: &str) -> i64 {
    const DIGITS: &str = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    if id.len() != 26 || !id.is_ascii() {
        return 0;
    }
    id[..10]
        .chars()
        .try_fold(0i64, |n, c| {
            Some(n * 32 + DIGITS.find(c.to_ascii_uppercase())? as i64)
        })
        .unwrap_or(0)
}

/// Every worktree as the rules read it.
fn trees_of(w: &World) -> Vec<Tree> {
    let mut out: Vec<Tree> = w
        .worktrees
        .values()
        .filter_map(|t| {
            let project = w.projects.get(&t.project_id.0)?;
            let mut threads: Vec<Thread> = w
                .agents
                .values()
                .filter(|a| a.worktree_id == t.id)
                .map(|a| Thread {
                    id: a.id.0.clone(),
                    name: a.name.clone(),
                    kind: a.kind.as_str().into(),
                    status: a.status.as_str().into(),
                    changed_at: a.status_changed_at,
                    archived: a.archived,
                    archived_at: a.archived_at,
                    created_at: made_at(&a.id.0),
                    session: a.session_id.clone(),
                    special: a.cloud_session_id.is_some() || a.role != AgentRole::Worker,
                })
                .collect();
            threads.sort_by(|a, b| a.id.cmp(&b.id));
            Some(Tree {
                id: t.id.0.clone(),
                path: t.path.to_string_lossy().into_owned(),
                branch: t.branch.clone(),
                is_main: t.is_main,
                repo: project.repo_path.to_string_lossy().into_owned(),
                project: project.name.clone(),
                threads,
                terminal: w
                    .terminals
                    .values()
                    .any(|x| x.worktree_id == t.id && x.alive),
            })
        })
        .collect();
    out.sort_by(|a, b| a.id.cmp(&b.id));
    out
}

/// What this machine's own prefs hold: a page it serves keeps its pins here.
fn own_prefs(prefs: &Value) -> Vec<Hold> {
    let hold = |agent: &str, why: &str| Hold {
        agent: Some(agent.into()),
        why: why.into(),
        ..Hold::default()
    };
    let map = |k: &str| prefs.get(k).and_then(Value::as_object);
    let pins = map("pinnedTasks")
        .into_iter()
        .flat_map(|m| m.values())
        .filter_map(Value::as_array)
        .flatten()
        .filter_map(Value::as_str)
        .map(|a| hold(a, "pinned"));
    let own_flag = |a: &str| map("autoFollowUps").is_none_or(|m| !m.contains_key(a));
    let flags = map("followUps")
        .into_iter()
        .flat_map(|m| m.keys())
        .filter(|a| own_flag(a))
        .map(|a| hold(a, "flagged"));
    pins.chain(flags).collect()
}

/// This machine, as run.rs acts on it.
struct Here {
    state: DaemonState,
    world: Arc<Mutex<World>>,
    acks: Acks,
    req: AtomicU64,
    /// The last "no" on each worktree, by what was asked.
    refused: Mutex<HashMap<String, (Instant, String)>>,
}

async fn off<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())
}

impl Here {
    async fn request(&self, variant: &str, mut body: Value, wait: Duration) -> Reply {
        let req_id = self.req.fetch_add(1, Ordering::Relaxed);
        body["req_id"] = json!(req_id);
        let (tx, rx) = oneshot::channel();
        let forget = || self.acks.lock().ok().and_then(|mut m| m.remove(&req_id));
        self.acks
            .lock()
            .map_err(|e| e.to_string())?
            .insert(req_id, tx);
        if let Err(e) = daemon::send_to(&self.state, json!({ variant: body })).await {
            forget();
            return Err(e);
        }
        match tokio::time::timeout(wait, rx).await {
            Ok(Ok(r)) => r,
            _ => {
                forget();
                Err("nebula didn't answer in time".into())
            }
        }
    }

    /// `ask`'s answer, or its last "no" while that's fresh.
    async fn unless_refused<T>(
        &self,
        what: String,
        ask: impl std::future::Future<Output = Result<T, String>>,
    ) -> Result<T, String> {
        let last = self.refused.lock().ok().and_then(|m| m.get(&what).cloned());
        if let Some((_, why)) = last.filter(|(at, _)| at.elapsed() < ASK_AGAIN) {
            return Err(why);
        }
        let got = ask.await;
        if let Ok(mut m) = self.refused.lock() {
            m.retain(|_, (at, _)| at.elapsed() < ASK_AGAIN);
            if let Err(why) = &got {
                m.insert(what, (Instant::now(), why.clone()));
            }
        }
        got
    }

    /// The session a thread is in: nebula's word, or for Codex the one noted
    /// for sure (codex_find.rs).
    async fn session(&self, tree: &Tree, t: &Thread) -> Option<String> {
        if t.kind != "codex" {
            return t.session.clone();
        }
        let taken = self.world.lock().ok().map(|w| {
            let others = w.agents.values().filter(|a| a.id.0 != t.id);
            others.filter_map(|a| a.session_id.clone()).collect()
        })?;
        let (cwd, id) = (tree.path.clone(), t.id.clone());
        let _ = crate::codex_find::codex_session_for(
            cwd,
            t.created_at,
            taken,
            Some(id),
            t.session.clone(),
        )
        .await;
        let config = crate::permission_hooks::config_path().ok()?;
        crate::codex_launch::noted(&crate::codex_launch::found_dir(&config), &t.id)
    }
}

impl Machine for Here {
    fn trees(&self) -> Vec<Tree> {
        self.world.lock().map(|w| trees_of(&w)).unwrap_or_default()
    }

    fn holds(&self) -> Result<Vec<Hold>, String> {
        let mut out = own_prefs(&crate::settings::read_desktop_prefs());
        let agent = |id: &str, why: &str| Hold {
            agent: Some(id.into()),
            why: why.into(),
            ..Hold::default()
        };
        let roster = crate::serve::leads::lead_roster();
        let leads = roster["leads"].as_array().into_iter().flatten();
        out.extend(leads.filter_map(|l| Some(agent(l["id"].as_str()?, "lead"))));
        out.extend(crate::team::unread_for()?.iter().map(|a| agent(a, "mail")));
        let tasks = crate::schedules::schedules_list().tasks;
        out.extend(tasks.into_iter().filter_map(|t| {
            Some(Hold {
                worktree: Some(t.worktree?),
                why: "schedule".into(),
                ..Hold::default()
            })
        }));
        Ok(out)
    }

    async fn local(&self, tree: &Tree, head: Option<&str>) -> Result<String, String> {
        let (path, repo) = (PathBuf::from(&tree.path), PathBuf::from(&tree.repo));
        let expect = head.map(String::from);
        let ask = async {
            let home = crate::scope_guard::home();
            off(move || checks::local(&path, &repo, &home, expect.as_deref())).await?
        };
        match head {
            Some(_) => ask.await,
            None => self.unless_refused(format!("git {}", tree.id), ask).await,
        }
    }

    async fn landed(&self, tree: &Tree, head: &str) -> Result<Landed, String> {
        let (path, at) = (PathBuf::from(&tree.path), head.to_string());
        let ask = async { off(move || crate::gh::landed::landed(&path, &at)).await? };
        self.unless_refused(format!("github {} {head}", tree.id), ask)
            .await
    }

    async fn last_word(&self, tree: &Tree, t: &Thread) -> Result<Word, String> {
        if t.kind != "claude" && t.kind != "codex" {
            return Err(format!("runs on {}, whose replies can't be read", t.kind));
        }
        let session = self.session(tree, t).await;
        let session = session.ok_or("has no conversation that can be found")?;
        let kind = t.kind.clone();
        off(move || {
            let log = crate::thread_edits::thread_log_path(session, Some(kind.clone()))
                .ok_or("has no conversation that can be found")?;
            last_word(Path::new(&log), kind == "codex")
        })
        .await?
    }

    async fn archive(&self, thread: &str) -> Result<(), String> {
        self.request("ArchiveAgent", json!({ "id": thread }), REMOVE)
            .await
    }

    async fn unarchive(&self, thread: &str) -> Result<(), String> {
        self.request("UnarchiveAgent", json!({ "id": thread }), REMOVE)
            .await
    }

    async fn script(&self, tree: &Tree, s: &Script) -> Option<String> {
        let name = Path::new(&tree.path).file_name()?.to_string_lossy().into();
        let run = crate::workspace_hooks::workspace_hook(
            "archive".into(),
            tree.repo.clone(),
            tree.path.clone(),
            name,
            s.command.clone(),
            s.orca,
        );
        match run.await {
            Ok(Some(r)) if !r.ok => Some(format!(
                "its archive script failed, see {}",
                r.log.display()
            )),
            Err(e) => Some(format!("its archive script didn't run: {e}")),
            _ => None,
        }
    }

    async fn remove(&self, tree: &Tree) -> Result<(), String> {
        let body = json!({ "id": tree.id, "force": false });
        self.request("DeleteWorktree", body, REMOVE).await
    }

    async fn drop_branch(&self, tree: &Tree, head: &str) -> Result<(), String> {
        let (repo, branch) = (PathBuf::from(&tree.repo), tree.branch.clone());
        let head = head.to_string();
        off(move || checks::drop_branch(&repo, &branch, &head)).await?
    }

    async fn sweep(&self, tree: &Tree) {
        use crate::load::sweep::{daemon_pid, sweep, Sweep};
        let others = self.trees().into_iter().filter(|t| t.id != tree.id);
        let ask = Sweep {
            worktree: PathBuf::from(&tree.path),
            repo: PathBuf::from(&tree.repo),
            roots: Vec::new(),
            head: None,
            agents: tree.threads.iter().map(|t| t.id.clone()).collect(),
            others: others.map(|t| PathBuf::from(t.path)).collect(),
            gone: true,
        };
        let home = crate::scope_guard::home();
        let _ = off(move || sweep(&ask, &home, daemon_pid(), Duration::from_secs(3))).await;
    }
}

/// Clean for as long as the process runs, reconnecting when the daemon goes.
pub async fn run(role: Role) {
    let mut lease = Lease::named(&dir(), LEASE, &key(), role);
    loop {
        let (gone_tx, mut gone) = mpsc::unbounded_channel();
        let world = Arc::new(Mutex::new(World::default()));
        let acks: Acks = Arc::default();
        let sink = Arc::new(Events {
            world: world.clone(),
            acks: acks.clone(),
            gone: gone_tx,
        });
        let state = DaemonState::default();
        if daemon::open(sink, &state, false).await.is_ok() {
            let here = Here {
                state,
                world,
                acks,
                req: AtomicU64::new(1 << 43),
                refused: Mutex::default(),
            };
            let mut every = tokio::time::interval(TICK);
            loop {
                tokio::select! {
                    _ = every.tick() => {
                        if !here.world.lock().is_ok_and(|w| w.heard) {
                            every.reset_after(Duration::from_secs(2));
                            continue;
                        }
                        match tick(&file(), &mut lease, &here, now()).await {
                            Ok(Some(r)) => println!(
                                "autoclean: removed {} ({}): {}",
                                r.path, r.why, r.note.as_deref().unwrap_or("its branch too")
                            ),
                            Ok(None) => {}
                            Err(e) => eprintln!("autoclean: {e}"),
                        }
                    }
                    _ = gone.recv() => break,
                }
            }
            here.state.close().await;
        }
        lease.release();
        tokio::time::sleep(RECONNECT).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_nebula_id_says_when_it_was_made() {
        assert_eq!(made_at("01ARZ3NDEKTSV4RRFFQ69G5FAV"), 1_469_922_850_259);
        assert_eq!(made_at("w1"), 0);
    }

    #[test]
    fn this_machines_own_pins_and_flags_are_held() {
        let prefs = json!({
            "pinnedTasks": { "w1": ["a1"] },
            "followUps": { "a2": 5, "a3": 6 },
            "autoFollowUps": { "a3": true },
        });
        let held: Vec<_> = own_prefs(&prefs)
            .into_iter()
            .map(|h| (h.agent.unwrap(), h.why))
            .collect();
        assert_eq!(
            held,
            [
                ("a1".to_string(), "pinned".to_string()),
                ("a2".to_string(), "flagged".to_string())
            ]
        );
    }
}
