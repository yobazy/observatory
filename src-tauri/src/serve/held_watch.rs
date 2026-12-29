//! Types the messages held here (held.rs) into their threads once their
//! files have come up, with nobody's phone awake. It has a daemon connection
//! of its own, as the team's watcher has (team/watch.rs), and only while
//! there's something to type.

use super::held::{self, Held, Message};
use crate::daemon::{self, DaemonState, Sink};
use crate::health::rules::Screen;
use crate::health::screen;
use nebula_core::{Agent, AgentId, ClientRequest, Entity, EntityId, ServerEvent, SessionRef};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{mpsc, oneshot};

const TICK: Duration = Duration::from_secs(1);
/// How often it looks with nothing stirring: for files that never came.
const IDLE: Duration = Duration::from_secs(60);
const RECONNECT: Duration = Duration::from_secs(5);
/// How long a thread asleep gets to come up.
const WAKE: Duration = Duration::from_secs(20);
/// A fresh thread this young is still starting (queuegate.ts BOOTING_MS).
const BOOTING: i64 = 20_000;

#[derive(Default)]
struct World {
    /// The daemon has said what there is: before that, no thread is gone.
    heard: bool,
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
            ServerEvent::Snapshot { agents, .. } => {
                w.heard = true;
                w.agents = agents.into_iter().map(|a| (a.id.0.clone(), a)).collect();
            }
            ServerEvent::EntityUpserted {
                entity: Entity::Agent(a),
            } => drop(w.agents.insert(a.id.0.clone(), a)),
            ServerEvent::EntityRemoved {
                id: EntityId::Agent(a),
            } => drop(w.agents.remove(&a.0)),
            ServerEvent::StatusChanged { agent, status, .. } => {
                if let Some(a) = w.agents.get_mut(&agent.0) {
                    if a.status != status {
                        a.status_changed_at = held::now();
                    }
                    a.status = status;
                }
            }
            _ => {}
        }
    }
}

/// What a thread's state says about typing into it now.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Moment {
    /// Once its input box is seen to be empty.
    AtRest,
    /// Mid-turn: its CLI queues what's typed.
    Working,
    /// It's asking you something, starting up, or on a turn this waits for.
    NotNow,
}

/// `status` for `for_ms`, and whether the message waits for the turn's end.
pub fn moment(status: &str, for_ms: i64, turn: bool) -> Moment {
    match status {
        "fresh" if for_ms < BOOTING => Moment::NotNow,
        "fresh" | "finished" | "terminated" | "disconnected" => Moment::AtRest,
        "running" if !turn => Moment::Working,
        _ => Moment::NotNow,
    }
}

/// `text` as the keys that put it in an input box (typed.ts promptKeys):
/// Codex, and more than one line, get a bracketed paste, and a last line with
/// an `@` in it ends in a space, or Enter would pick from the CLI's file list.
pub fn keys(kind: &str, text: &str) -> String {
    let last = text.rsplit('\n').next().unwrap_or_default();
    let space = last.contains('@') && !last.ends_with(char::is_whitespace);
    let text = &format!("{text}{}", if space { " " } else { "" });
    if kind == "codex" || text.contains('\n') {
        format!("\x1b[200~{text}\x1b[201~")
    } else {
        text.clone()
    }
}

/// How one try went.
#[derive(Debug, PartialEq)]
enum Try {
    Sent,
    /// Nothing was typed, for its thread's sake: tried again.
    Later,
    /// Nothing was typed: its input box isn't empty, or can't be read.
    Box,
    Failed(String),
}

struct Watcher {
    state: DaemonState,
    world: Arc<Mutex<World>>,
    tails: Tails,
    req: AtomicU64,
}

fn session(id: &str) -> SessionRef {
    SessionRef::Agent(AgentId(id.to_string()))
}

fn status_of(a: &Agent) -> String {
    a.status.as_str().to_string()
}

impl Watcher {
    fn agent(&self, id: &str) -> Option<Agent> {
        self.world.lock().ok()?.agents.get(id).cloned()
    }

    fn heard(&self) -> bool {
        self.world.lock().is_ok_and(|w| w.heard)
    }

    async fn ask(&self, req: ClientRequest) -> Result<(), String> {
        let v = serde_json::to_value(req).map_err(|e| e.to_string())?;
        daemon::send_to(&self.state, v).await
    }

    async fn at_limit_menu(&self, id: &str) -> bool {
        use crate::health::limit_open::Opened;
        let got = crate::health::open_limit_menu(id.to_string(), Some(true)).await;
        got != Ok(Opened::None)
    }

    async fn screen(&self, id: &str) -> Screen {
        let req_id = self.req.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        if let Ok(mut t) = self.tails.lock() {
            t.insert(req_id, tx);
        }
        let req = ClientRequest::TailOutput {
            req_id,
            session: session(id),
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

    fn moment(&self, m: &Message) -> Moment {
        self.agent(&m.agent).map_or(Moment::NotNow, |a| {
            // Stopped at a usage limit its turn is over, though nebula isn't told.
            let turn = m.turn && !crate::health::global().at_limit(&m.agent);
            moment(&status_of(&a), held::now() - a.status_changed_at, turn)
        })
    }

    async fn deliver(&self, held: &Held, m: &Message) -> Try {
        let Some(a) = self.agent(&m.agent).filter(|a| !a.archived) else {
            return Try::Failed("That thread isn't there any more.".into());
        };
        if self.moment(m) == Moment::NotNow {
            return Try::Later;
        }
        let woke = !a.alive;
        if woke {
            if let Err(e) = self.wake(m).await {
                return e;
            }
        }
        let went = self.type_in(held, m, a.kind.as_str()).await;
        if woke {
            let session = session(&m.agent);
            let _ = self.ask(ClientRequest::Detach { session }).await;
        }
        went
    }

    /// Attach a thread asleep, which starts it, and give its CLI a moment.
    async fn wake(&self, m: &Message) -> Result<(), Try> {
        let attach = ClientRequest::Attach {
            session: session(&m.agent),
            from_seq: None,
            cols: 120,
            rows: 40,
        };
        self.ask(attach).await.map_err(|_| Try::Later)?;
        let until = tokio::time::Instant::now() + WAKE;
        while !self.agent(&m.agent).is_some_and(|a| a.alive) {
            if tokio::time::Instant::now() > until {
                return Err(Try::Failed("Its thread didn't start. Try again.".into()));
            }
            tokio::time::sleep(Duration::from_millis(300)).await;
        }
        tokio::time::sleep(Duration::from_millis(2_500)).await;
        Ok(())
    }

    async fn type_in(&self, held: &Held, m: &Message, kind: &str) -> Try {
        // What's typed there already would go with it. Only Claude Code's and
        // Codex's boxes can be read; mid-turn only a draft seen holds it.
        // One stopped at a usage limit has a menu over its box: closed once its
        // plan has room, and till then the message waits (health/limit_open.rs).
        if kind == "claude" {
            use crate::health::limit_open::Opened;
            match crate::health::open_limit_menu(m.agent.clone(), None).await {
                Ok(Opened::None | Opened::Open) => {}
                Ok(Opened::Full { .. } | Opened::Busy) => return Try::Later,
                Ok(Opened::Odd { .. }) | Err(_) => return Try::Box,
            }
        }
        if matches!(kind, "claude" | "codex") {
            match (self.screen(&m.agent).await, self.moment(m)) {
                (_, Moment::NotNow) => return Try::Later,
                (Screen::Idle, _) | (Screen::Unknown, Moment::Working) => {}
                _ => return Try::Box,
            }
        } else if self.moment(m) == Moment::NotNow {
            return Try::Later;
        }
        // Written down first: a restart from here on never types it again.
        match held.change(|b| b.begin(&m.id)) {
            Ok(true) => {}
            Ok(false) => return Try::Later,
            Err(e) => {
                eprintln!("held messages: {e}");
                return Try::Later;
            }
        }
        let unsure = |e: String| {
            Try::Failed(format!("The connection to nebula dropped as it was typed ({e}), so it may be in its terminal's input. Check, then Retry or Edit."))
        };
        let typed = keys(kind, &m.text);
        if let Err(e) = daemon::input_to(&self.state, session(&m.agent), typed).await {
            return unsure(e);
        }
        // Codex reads a fast burst as a paste, and an Enter inside it as a
        // new line (team/watch.rs).
        tokio::time::sleep(Duration::from_millis(500)).await;
        // A permission prompt came up meanwhile: Enter would answer it.
        if self
            .agent(&m.agent)
            .is_none_or(|a| status_of(&a) == "needs_feedback")
            || (kind == "claude" && self.at_limit_menu(&m.agent).await)
        {
            return Try::Failed("Its thread stopped to ask something as it was typed, so it's in its terminal's input. Answer that first.".into());
        }
        match daemon::input_to(&self.state, session(&m.agent), "\r".into()).await {
            Ok(()) => Try::Sent,
            Err(e) => unsure(e),
        }
    }

    async fn tick(&self, held: &Held) {
        if !self.heard() {
            return;
        }
        for m in held.read(|b| b.ready()) {
            let went = self.deliver(held, &m).await;
            let kept = held.change(|b| match went {
                Try::Sent => b.finish(&m.id, Ok(())),
                Try::Later => b.unblock(&m.id),
                Try::Box => b.box_taken(&m.id, held::now()),
                Try::Failed(why) => b.finish(&m.id, Err(why)),
            });
            if let Err(e) = kept {
                eprintln!("held messages: {e}");
            }
        }
    }
}

/// Watch for as long as the server runs.
pub async fn run() {
    let held = held::global();
    loop {
        if let Err(e) = held.change(|b| b.tidy(held::now())) {
            eprintln!("held messages: {e}");
        }
        if held.read(|b| b.ready().is_empty()) {
            let _ = tokio::time::timeout(IDLE, held.stir.notified()).await;
            continue;
        }
        let (gone_tx, mut gone) = mpsc::unbounded_channel();
        let world = Arc::new(Mutex::new(World::default()));
        let tails = Tails::default();
        let sink = Arc::new(Events {
            world: world.clone(),
            tails: tails.clone(),
            gone: gone_tx,
        });
        let state = DaemonState::default();
        if daemon::open(sink, &state, false).await.is_err() {
            tokio::time::sleep(RECONNECT).await;
            continue;
        }
        let w = Watcher {
            state,
            world,
            tails,
            req: AtomicU64::new(1 << 44),
        };
        while !held.read(|b| b.ready().is_empty()) && gone.try_recv().is_err() {
            w.tick(held).await;
            tokio::time::sleep(TICK).await;
        }
        w.state.close().await;
    }
}
