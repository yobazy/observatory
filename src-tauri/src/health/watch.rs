//! The watcher (S85): a daemon connection of its own, as the serve's push
//! watcher has, that follows the threads, reads each one's log every tick
//! for its context, and, while this process holds the machine's lease,
//! compacts idle Claude threads and continues threads stopped at a usage
//! limit by typing into their terminals. `observatory serve` runs it, and so
//! does the desktop app; the lease keeps the sending to one of them.

use super::context::{self, Scan, Stop};
use super::lease::{Lease, Role};
use super::plan::{self, Thread};
use super::rules::{self, Verdict, CONTINUE_TEXT};
use super::{global, screen, Health};
use crate::daemon::{self, DaemonState, Sink};
use crate::limits::{self, full};
use nebula_core::{Agent, ClientRequest, Entity, EntityId, ServerEvent, SessionRef};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{mpsc, oneshot};

const TICK: Duration = Duration::from_secs(15);
const RECONNECT: Duration = Duration::from_secs(5);
/// How long a thread asleep gets to come up before "Continue…" is typed.
const WAKE: Duration = Duration::from_secs(20);
/// The least time between two looks at a plan for a stop with no reset time,
/// ms. The limits cache decides whether a look reads anything (limits/).
const LOOK: i64 = 60_000;

/// How far ahead idle compaction's clock runs, ms: `OBSERVATORY_HEALTH_SKEW_S`,
/// for the sandbox to show a reply just logged as an hour-old cache without
/// waiting an hour. Only the compaction's due and quiet checks see it; what's
/// recorded and auto-continue keep the real time. Never set otherwise.
fn skew() -> i64 {
    std::env::var("OBSERVATORY_HEALTH_SKEW_S")
        .ok()
        .and_then(|s| s.parse::<i64>().ok())
        .unwrap_or(0)
        * 1000
}

type Tails = Arc<Mutex<HashMap<u64, oneshot::Sender<Option<screen::Tail>>>>>;

/// The daemon's events, as the threads they describe and the tails asked for.
struct Events {
    threads: Arc<Mutex<HashMap<String, Agent>>>,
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
        let Ok(mut threads) = self.threads.lock() else {
            return;
        };
        match ev {
            ServerEvent::Snapshot { agents, .. } => {
                *threads = agents.into_iter().map(|a| (a.id.0.clone(), a)).collect();
            }
            ServerEvent::EntityUpserted {
                entity: Entity::Agent(a),
            } => drop(threads.insert(a.id.0.clone(), a)),
            ServerEvent::EntityRemoved {
                id: EntityId::Agent(a),
            } => drop(threads.remove(&a.0)),
            ServerEvent::StatusChanged { agent, status, .. } => {
                if let Some(a) = threads.get_mut(&agent.0) {
                    a.status = status;
                }
            }
            _ => {}
        }
    }
}

fn thread_of(a: &Agent) -> Thread {
    let kind = serde_json::to_value(a.kind)
        .ok()
        .and_then(|v| v.as_str().map(String::from))
        .unwrap_or_default();
    Thread {
        id: a.id.0.clone(),
        name: a.name.clone(),
        kind,
        session: a.session_id.clone(),
        model: a.model.clone(),
        archived: a.archived,
        alive: a.alive,
        status: a.status.as_str().to_string(),
        status_changed_at: a.status_changed_at,
        last_prompt_at: a
            .recent_prompts
            .iter()
            .map(|p| p.submitted_at)
            .max()
            .unwrap_or(0),
    }
}

/// One daemon connection's worth of watching.
struct Watcher {
    state: DaemonState,
    threads: Arc<Mutex<HashMap<String, Agent>>>,
    tails: Tails,
    req: AtomicU64,
    scans: HashMap<String, Scan>,
    /// When a thread's log was last looked for and not found.
    missing: HashMap<String, i64>,
    /// Codex threads' limit lines, from their screens.
    codex_stops: HashMap<String, Stop>,
    /// When each provider's plan was last looked at.
    looked: HashMap<String, i64>,
}

impl Watcher {
    fn threads(&self) -> Vec<Thread> {
        self.threads
            .lock()
            .map(|t| t.values().map(thread_of).collect())
            .unwrap_or_default()
    }

    fn alive(&self, id: &str) -> bool {
        self.threads
            .lock()
            .ok()
            .and_then(|t| t.get(id).map(|a| a.alive))
            .unwrap_or(false)
    }

    /// The end of a thread's terminal, or None.
    async fn tail(&self, id: &str, max_bytes: u32) -> Option<screen::Tail> {
        let req_id = self.req.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        self.tails.lock().ok()?.insert(req_id, tx);
        let req = ClientRequest::TailOutput {
            req_id,
            session: SessionRef::Agent(nebula_core::AgentId(id.to_string())),
            max_bytes,
            after_seq: None,
        };
        let sent = daemon::send_to(&self.state, serde_json::to_value(req).ok()?).await;
        if sent.is_err() {
            self.tails.lock().ok()?.remove(&req_id);
            return None;
        }
        let got = tokio::time::timeout(Duration::from_secs(5), rx).await;
        if got.is_err() {
            self.tails.lock().ok()?.remove(&req_id);
        }
        got.ok()?.ok()?
    }

    /// Type `text` and then Enter, a moment apart, as the apps' replies do.
    async fn type_line(&self, id: &str, text: &str) -> Result<(), String> {
        let session = SessionRef::Agent(nebula_core::AgentId(id.to_string()));
        daemon::input_to(&self.state, session.clone(), text.to_string()).await?;
        tokio::time::sleep(Duration::from_millis(150)).await;
        daemon::input_to(&self.state, session, "\r".into()).await
    }

    /// "Continue…", waking a thread nebula put to sleep first: it stopped
    /// at a limit, often hours ago, and you asked for it to go on.
    async fn continue_thread(&self, id: &str) -> Result<(), String> {
        let session = SessionRef::Agent(nebula_core::AgentId(id.to_string()));
        let woke = !self.alive(id);
        if woke {
            let attach = ClientRequest::Attach {
                session: session.clone(),
                from_seq: None,
                cols: 120,
                rows: 40,
            };
            daemon::send_to(
                &self.state,
                serde_json::to_value(attach).unwrap_or_default(),
            )
            .await?;
            let until = tokio::time::Instant::now() + WAKE;
            while !self.alive(id) {
                if tokio::time::Instant::now() > until {
                    return Err("it didn't start".into());
                }
                tokio::time::sleep(Duration::from_millis(300)).await;
            }
            tokio::time::sleep(Duration::from_millis(2_500)).await;
        }
        let typed = self.type_line(id, CONTINUE_TEXT).await;
        if woke {
            let detach = ClientRequest::Detach { session };
            let _ = daemon::send_to(
                &self.state,
                serde_json::to_value(detach).unwrap_or_default(),
            )
            .await;
        }
        typed
    }

    fn scan(&mut self, t: &Thread, now: i64) -> Option<&mut Scan> {
        let session = t.session.as_deref()?;
        let codex = t.kind == "codex";
        if !self.scans.contains_key(&t.id) {
            if self.missing.get(&t.id).is_some_and(|at| now - at < 60_000) {
                return None;
            }
            let path =
                crate::thread_edits::thread_log_path(session.to_string(), Some(t.kind.clone()));
            let Some(path) = path else {
                self.missing.insert(t.id.clone(), now);
                return None;
            };
            self.missing.remove(&t.id);
            self.scans
                .insert(t.id.clone(), Scan::new(path.into(), codex));
        }
        // Another session (a `/clear`) has another log.
        if !self.scans[&t.id].path.to_string_lossy().contains(session) {
            self.scans.remove(&t.id);
            return self.scan(t, now);
        }
        let scan = self.scans.get_mut(&t.id)?;
        scan.catch_up();
        Some(scan)
    }

    /// Read `kind`'s plan where the limits cache allows, beside the tick, which
    /// doesn't wait for it: a later one finds the answer in the cache.
    fn look(&mut self, kind: &str, now: i64) {
        if self.looked.get(kind).is_some_and(|at| now - at < LOOK) {
            return;
        }
        self.looked.insert(kind.to_string(), now);
        let kind = kind.to_string();
        tokio::spawn(async move { limits::look(&kind, limits::shared()).await });
    }

    async fn tick(&mut self, g: &Health, lease: &mut Lease) {
        let now = chrono::Utc::now().timestamp_millis();
        let cache_now = now + skew();
        let acting = lease.tick(now);
        let threads = self.threads();
        let settings_model = context::claude_settings_model();
        let auto_compact_on = context::claude_auto_compact_on();
        let mut store = g.store();
        let mut changed = false;
        for t in &threads {
            if !matches!(t.kind.as_str(), "claude" | "codex") {
                continue;
            }
            let Some(scan) = self.scan(t, now) else {
                g.set_context(&t.id, None);
                continue;
            };
            let setting = t.model.as_deref().or(settings_model.as_deref());
            g.set_context(&t.id, context::context_of(scan, setting));
            if !acting || t.archived || !scan.whole {
                continue;
            }
            let before = store.clone();
            plan::settle(&mut store, &t.id, scan, now);
            // Idle compaction.
            let mut verdict = plan::compaction(&store, t, scan, auto_compact_on, None, cache_now);
            if verdict == Verdict::Look {
                let shown = self
                    .tail(&t.id, screen::TAIL_BYTES)
                    .await
                    .map(|t| screen::prompt_now(&t));
                let scan = &self.scans[&t.id];
                verdict = match shown {
                    Some(s) => {
                        plan::compaction(&store, t, scan, auto_compact_on, Some(s), cache_now)
                    }
                    None => Verdict::Wait,
                };
            }
            if verdict == Verdict::Send {
                match self.type_line(&t.id, "/compact").await {
                    Ok(()) => {
                        println!("session health: compacting {} while idle", t.name);
                        plan::compacted(&mut store, &t.id, &self.scans[&t.id], now);
                    }
                    Err(e) => eprintln!("session health: couldn't compact {}: {e}", t.name),
                }
            }
            // Auto-continue after a usage limit.
            let (stop, log_prompt_at) = if t.kind == "codex" {
                // Its screen couldn't be read: its record stays as it is.
                let Ok(stop) = self.codex_stop(t, &store, now).await else {
                    changed |= store != before;
                    continue;
                };
                (stop, self.scans[&t.id].last_prompt_at)
            } else {
                let s = &self.scans[&t.id];
                (s.stop.clone(), s.last_prompt_at)
            };
            // For a line with no time: the plan's, on this machine's login.
            let used = self.scans[&t.id].usage.as_ref();
            let model = used.and_then(|u| u.model.as_deref()).or(setting);
            let plan_says = |stop: &Stop| {
                limits::known(&t.kind, limits::shared()).map_or(full::Says::Unknown, |plan| {
                    full::says(&plan, stop.at, full::on_fable(&stop.text, model))
                })
            };
            let (record, send) = plan::continuation(
                &store,
                t,
                stop.as_ref(),
                log_prompt_at,
                now,
                &rules::system_offset,
                &plan_says,
            );
            if record.as_ref().is_some_and(|r| plan::look_again(r, now)) {
                self.look(&t.kind, now);
            }
            let record = match (send, record) {
                (true, sent) => match self.continue_thread(&t.id).await {
                    Ok(()) => {
                        println!("session health: continued {} after its usage limit", t.name);
                        sent
                    }
                    // Not sent: as it was, to try again next tick.
                    Err(e) => {
                        eprintln!("session health: couldn't continue {}: {e}", t.name);
                        store.continues.get(&t.id).cloned()
                    }
                },
                (false, r) => r,
            };
            match record {
                Some(r) => drop(store.continues.insert(t.id.clone(), r)),
                None => drop(store.continues.remove(&t.id)),
            }
            changed |= store != before;
        }
        if acting && !threads.is_empty() {
            let ids: std::collections::HashSet<&str> =
                threads.iter().map(|t| t.id.as_str()).collect();
            let before = store.clone();
            store.keep_only(&|a| ids.contains(a));
            changed |= store != before;
        }
        if changed {
            let next = store.clone();
            match g.change(move |s| {
                // The switches are the user's: keep whatever they are now.
                let (ic, ac, opts) = (s.idle_compaction, s.auto_continue, s.threads.clone());
                *s = next;
                (s.idle_compaction, s.auto_continue, s.threads) = (ic, ac, opts);
            }) {
                Ok(s) => store = s,
                Err(e) => eprintln!("session health: {e}"),
            }
        } else {
            store = g.store();
        }
        for t in &threads {
            g.say(&t.id, &store);
        }
    }

    /// A Codex thread's limit line, read off its screen: Codex logs none.
    /// An error when the screen couldn't be read.
    async fn codex_stop(
        &mut self,
        t: &Thread,
        store: &super::store::Store,
        now: i64,
    ) -> Result<Option<Stop>, ()> {
        if !t.alive {
            return Ok(plan::asleep_codex_stop(
                self.codex_stops.get(&t.id),
                store.continues.get(&t.id),
            ));
        }
        let shown = self.tail(&t.id, 6_000).await.ok_or(())?;
        // A time in the line makes it a limit's; without one it has to be
        // Codex's own words, as the plan would give any mention a time.
        let timed = |l: &str| rules::parse_reset(l, now, &rules::system_offset).is_some();
        let line = screen::limit_line(&shown.data)
            .filter(|l| l.own || timed(&l.text))
            .map(|l| l.text);
        let Some(text) = line else {
            self.codex_stops.remove(&t.id);
            return Ok(None);
        };
        // Seen before (here, or by the process that held the lease): since then.
        let at = match (self.codex_stops.get(&t.id), store.continues.get(&t.id)) {
            (Some(s), _) if s.text == text => s.at,
            (_, Some(c)) if c.text == text => c.stop_at,
            _ if timed(&text) => now,
            _ => {
                let logged = self.scans.get(&t.id);
                let last = logged.map_or(0, |s| s.last_at.max(s.last_prompt_at));
                plan::first_seen(last.max(t.last_prompt_at), now)
            }
        };
        let stop = Stop { at, text };
        self.codex_stops.insert(t.id.clone(), stop.clone());
        Ok(Some(stop))
    }
}

/// Watch for as long as the process runs, reconnecting when the daemon goes.
pub async fn run(role: Role) {
    let g = global();
    let mut lease = Lease::new(&g.dir, &g.key, role);
    loop {
        let (gone_tx, mut gone) = mpsc::unbounded_channel();
        let threads = Arc::new(Mutex::new(HashMap::new()));
        let tails: Tails = Arc::new(Mutex::new(HashMap::new()));
        let sink = Arc::new(Events {
            threads: threads.clone(),
            tails: tails.clone(),
            gone: gone_tx,
        });
        let state = DaemonState::default();
        if daemon::open(sink, &state, false).await.is_ok() {
            let mut w = Watcher {
                state,
                threads,
                tails,
                req: AtomicU64::new(1 << 40),
                scans: HashMap::new(),
                missing: HashMap::new(),
                codex_stops: HashMap::new(),
                looked: HashMap::new(),
            };
            // A moment for the Snapshot, then every tick.
            tokio::time::sleep(Duration::from_secs(2)).await;
            let mut tick = tokio::time::interval(TICK);
            loop {
                tokio::select! {
                    _ = tick.tick() => w.tick(g, &mut lease).await,
                    _ = gone.recv() => break,
                }
            }
            w.state.close().await;
        }
        lease.release();
        tokio::time::sleep(RECONNECT).await;
    }
}
