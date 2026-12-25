//! The watcher: while this process holds the machine's `team` lease, each
//! tick tells idle threads they have mail, and threads waiting on one that
//! went quiet (plan.rs). It has a daemon connection of its own, as session
//! health's watcher has. `observatory serve` runs it, and so does the app;
//! the lease keeps the typing to one of them.

use super::plan::{self, Act, Mark, Now};
use super::store::{Kind, Store};
use super::{brief, skill, Person};
use crate::daemon::{self, DaemonState, Sink};
use crate::health::lease::{daemon_key, Lease, Role};
use crate::health::rules::Screen;
use crate::health::screen;
use nebula_core::{
    Agent, AgentId, ClientRequest, Entity, EntityId, Project, ServerEvent, SessionRef, Worktree,
};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{mpsc, oneshot};

const TICK: Duration = Duration::from_secs(2);
const RECONNECT: Duration = Duration::from_secs(5);
/// How long a thread asleep gets to come up.
const WAKE: Duration = Duration::from_secs(20);
/// A question unanswered for this long is let go.
const OLD: i64 = 24 * 60 * 60_000;
/// Mail is kept this long, and looked over for older once an hour.
const KEPT: i64 = 30 * OLD;
const PRUNE_EVERY: u64 = 1800;

#[derive(Default)]
struct World {
    /// The daemon has said what there is: before that, no thread is gone.
    heard: bool,
    projects: HashMap<String, Project>,
    worktrees: HashMap<String, Worktree>,
    agents: HashMap<String, Agent>,
}

type Tails = Arc<Mutex<HashMap<u64, oneshot::Sender<Option<screen::Tail>>>>>;

struct Events {
    world: Arc<Mutex<World>>,
    tails: Tails,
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
        if let Some(t) = payload.get("OutputTail") {
            let id = t.get("req_id").and_then(Value::as_u64).unwrap_or(0);
            if let Some(tx) = self.tails.lock().ok().and_then(|mut m| m.remove(&id)) {
                let _ = tx.send(screen::Tail::of(t));
            }
            return;
        }
        let Ok(ev) = serde_json::from_value::<ServerEvent>(payload) else {
            return;
        };
        let Ok(mut w) = self.world.lock() else {
            return;
        };
        match ev {
            ServerEvent::Snapshot {
                projects,
                worktrees,
                agents,
                ..
            } => {
                w.heard = true;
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
            ServerEvent::StatusChanged { agent, status, .. } => {
                if let Some(a) = w.agents.get_mut(&agent.0) {
                    if a.status != status {
                        a.status_changed_at = super::now();
                    }
                    a.status = status;
                }
            }
            _ => {}
        }
    }
}

struct Watcher {
    state: DaemonState,
    world: Arc<Mutex<World>>,
    tails: Tails,
    req: AtomicU64,
    /// Idle threads with mail that couldn't be told, and since when.
    held: Mutex<HashMap<String, i64>>,
}

fn session(id: &str) -> SessionRef {
    SessionRef::Agent(AgentId(id.to_string()))
}

impl Watcher {
    /// Everyone, once the daemon has said.
    fn people(&self) -> Option<HashMap<String, Person>> {
        let w = self.world.lock().ok()?;
        if !w.heard {
            return None;
        }
        let projects: Vec<Project> = w.projects.values().cloned().collect();
        let worktrees: Vec<Worktree> = w.worktrees.values().cloned().collect();
        let agents: Vec<Agent> = w.agents.values().cloned().collect();
        let all = super::people(&projects, &worktrees, &agents);
        Some(all.into_iter().map(|p| (p.id.clone(), p)).collect())
    }

    fn person(&self, id: &str) -> Option<Person> {
        self.people()?.remove(id)
    }

    async fn ask(&self, req: ClientRequest) -> Result<(), String> {
        let v = serde_json::to_value(req).map_err(|e| e.to_string())?;
        daemon::send_to(&self.state, v).await
    }

    /// What's at a thread's prompt.
    async fn screen(&self, p: &Person) -> Screen {
        let req_id = self.req.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        if let Ok(mut t) = self.tails.lock() {
            t.insert(req_id, tx);
        }
        let req = ClientRequest::TailOutput {
            req_id,
            session: session(&p.id),
            max_bytes: screen::TAIL_BYTES,
            after_seq: None,
        };
        let got = match self.ask(req).await {
            Ok(()) => tokio::time::timeout(Duration::from_secs(5), rx).await.ok(),
            Err(_) => None,
        };
        if let Ok(mut t) = self.tails.lock() {
            t.remove(&req_id);
        }
        match got.and_then(Result::ok).flatten() {
            Some(tail) => screen::prompt_now(&tail),
            None => Screen::Unknown,
        }
    }

    /// Whether a line may be typed into `p` now: at an empty prompt. The
    /// others' prompts aren't ones screen.rs reads, so idle is enough there.
    async fn ready(&self, p: &Person) -> bool {
        match p.kind.as_str() {
            "claude" | "codex" => self.screen(p).await == Screen::Idle,
            _ => true,
        }
    }

    /// Type `line` into `to` and press Enter, waking it first if it's asleep.
    /// False when it isn't the moment: you have a draft there, or a dialog is
    /// up, or its turn began.
    async fn tell(&self, to: &str, line: &str) -> Result<bool, String> {
        let Some(p) = self.person(to) else {
            return Ok(false);
        };
        let woke = !p.alive;
        if woke {
            self.ask(ClientRequest::Attach {
                session: session(to),
                from_seq: None,
                cols: 120,
                rows: 40,
            })
            .await?;
            let until = tokio::time::Instant::now() + WAKE;
            while !self.person(to).is_some_and(|p| p.alive) {
                if tokio::time::Instant::now() > until {
                    return Err(format!("{} didn't wake", p.label()));
                }
                tokio::time::sleep(Duration::from_millis(300)).await;
            }
            tokio::time::sleep(Duration::from_millis(2_500)).await;
        }
        let typed = self.type_line(&p, line).await;
        if woke {
            let _ = self
                .ask(ClientRequest::Detach {
                    session: session(to),
                })
                .await;
        }
        typed
    }

    async fn type_line(&self, p: &Person, line: &str) -> Result<bool, String> {
        let still = || self.person(&p.id).is_some_and(|p| p.idle());
        if !self.ready(p).await || !still() {
            return Ok(false);
        }
        daemon::input_to(&self.state, session(&p.id), line.to_string()).await?;
        // Codex reads a fast burst as a paste, and an Enter inside it as a
        // new line: it gets the moment Orca gives it.
        tokio::time::sleep(Duration::from_millis(500)).await;
        // A turn or a permission prompt came up meanwhile: an Enter could
        // answer it. The line stays in the box for you to see.
        if !still() {
            return Ok(false);
        }
        daemon::input_to(&self.state, session(&p.id), "\r".into()).await?;
        Ok(true)
    }

    /// Since when `to` couldn't be told, counted from now the first time.
    fn held_since(&self, to: &str, at: i64) -> i64 {
        let mut held = self.held.lock().unwrap_or_else(|e| e.into_inner());
        *held.entry(to.to_string()).or_insert(at)
    }

    fn unheld(&self, to: &str) {
        self.held
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(to);
    }

    async fn tick(&self, store: &Store) -> Result<(), String> {
        let Some(people) = self.people() else {
            return Ok(());
        };
        let at = super::now();
        let (unread, unanswered, links) =
            (store.unread()?, store.unanswered(at - OLD)?, store.links()?);
        let cmd = super::command();
        let acts = plan::acts(&Now {
            at,
            people: &people,
            unread: &unread,
            unanswered: &unanswered,
            links: &links,
            cmd: &cmd,
        });
        for act in acts {
            match act {
                Act::Point { to, count } => {
                    match self.tell(&to, &brief::pointer(count, &cmd)).await {
                        Ok(true) => {
                            self.unheld(&to);
                            store.mark_pointed(&to, super::now())?
                        }
                        // Not the moment: a draft in its box, a screen that
                        // can't be read. Past ten minutes its senders hear.
                        Ok(false) => {
                            for m in plan::held(&unread, &to, self.held_since(&to, at), at) {
                                let body = format!(
                                    "It's idle, but for ten minutes it couldn't be told it has mail: something is typed in its input box, or its screen can't be read. Your message {} waits there. The user can open that thread and clear its box.",
                                    m.id
                                );
                                store.add(&to, &m.from, Kind::Notice, &body, None, at)?;
                                store.mark_noticed(m.id)?;
                            }
                        }
                        Err(e) => {
                            eprintln!("team: {e}");
                            // Counted, so it isn't woken every tick.
                            store.mark_pointed(&to, super::now())?;
                        }
                    }
                }
                Act::Notice {
                    to,
                    about,
                    body,
                    mark,
                } => {
                    // The notice first: cut off between the two, it's said
                    // twice, not never.
                    store.add(&about, &to, Kind::Notice, &body, None, at)?;
                    match mark {
                        Mark::Message(id) => store.mark_noticed(id)?,
                        Mark::Stopped(worker) => store.set_stopped(&worker, Some(at))?,
                        Mark::Closed(worker) => store.set_done(&worker, Some(at))?,
                    }
                }
                Act::Back { worker } => store.set_stopped(&worker, None)?,
            }
        }
        Ok(())
    }
}

/// What came of typing one line into a thread (`tell_once`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Told {
    /// Its turn began.
    Taken,
    /// Typed and entered, but its turn didn't begin while watched.
    Unsure,
    /// It wasn't at an empty prompt for as long as was waited: it works, asks
    /// you something, or has a draft in its box.
    NotNow,
}

/// Type `line` into the thread `to` once it's at an empty prompt, waiting up
/// to `wait` for that, over a connection of its own. The mail being off
/// doesn't matter to it.
pub(crate) async fn tell_once(to: &str, line: &str, wait: Duration) -> Result<Told, String> {
    let (gone, _gone) = mpsc::unbounded_channel();
    let world = Arc::new(Mutex::new(World::default()));
    let tails = Tails::default();
    let sink = Arc::new(Events {
        world: world.clone(),
        tails: tails.clone(),
        gone,
    });
    let state = DaemonState::default();
    daemon::open(sink, &state, false).await?;
    let w = Watcher {
        state,
        world,
        tails,
        req: AtomicU64::new(1 << 44),
        held: Mutex::default(),
    };
    let told = w.tell_waiting(to, line, wait).await;
    w.state.close().await;
    told
}

impl Watcher {
    async fn tell_waiting(&self, to: &str, line: &str, wait: Duration) -> Result<Told, String> {
        let pause = || tokio::time::sleep(Duration::from_millis(500));
        let until = tokio::time::Instant::now() + wait;
        let was = loop {
            let was = self.person(to);
            if let Some(p) = was.as_ref().filter(|p| p.idle()) {
                if self.tell(to, line).await? {
                    break p.changed_at;
                }
            }
            if tokio::time::Instant::now() > until {
                return Ok(Told::NotNow);
            }
            pause().await;
        };
        for _ in 0..20 {
            if self
                .person(to)
                .is_some_and(|p| !p.idle() || p.changed_at != was)
            {
                return Ok(Told::Taken);
            }
            pause().await;
        }
        Ok(Told::Unsure)
    }
}

/// Watch for as long as the process runs, reconnecting when the daemon goes.
pub async fn run(role: Role) {
    let dir = super::dir();
    let key = daemon_key(&nebula_core::paths::socket_path());
    let mut lease = Lease::named(&dir, "team", &key, role);
    loop {
        let (gone_tx, mut gone) = mpsc::unbounded_channel();
        let world = Arc::new(Mutex::new(World::default()));
        let tails = Tails::default();
        let sink = Arc::new(Events {
            world: world.clone(),
            tails: tails.clone(),
            gone: gone_tx,
        });
        let state = DaemonState::default();
        if daemon::open(sink, &state, false).await.is_ok() {
            let w = Watcher {
                state,
                world,
                tails,
                req: AtomicU64::new(1 << 43),
                held: Mutex::default(),
            };
            let mut tick = tokio::time::interval(TICK);
            tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
            let mut ticks: u64 = 0;
            loop {
                tokio::select! {
                    _ = tick.tick() => {
                        let on = super::on();
                        if !lease.tick(super::now()) {
                            continue;
                        }
                        skill::sync(on);
                        if !on {
                            continue;
                        }
                        let done = match Store::open(&dir) {
                            Ok(store) => {
                                if ticks.is_multiple_of(PRUNE_EVERY) {
                                    let _ = store.prune(super::now() - KEPT);
                                }
                                ticks += 1;
                                w.tick(&store).await
                            }
                            Err(e) => Err(e),
                        };
                        if let Err(e) = done {
                            eprintln!("team: {e}");
                        }
                    }
                    _ = gone.recv() => break,
                }
            }
            w.state.close().await;
        }
        lease.release();
        tokio::time::sleep(RECONNECT).await;
    }
}
