//! The watcher (S85): a daemon connection of its own, as the serve's push
//! watcher has, that follows the threads, reads each one's log every tick
//! for its context, and, while this process holds the machine's lease,
//! compacts idle Claude threads and continues threads stopped at a usage
//! limit by typing into their terminals. `observatory serve` runs it, and so
//! does the desktop app; the lease keeps the sending to one of them.

use super::context::{self, Scan, Stop};
use super::lease::{Lease, Role};
use super::limit_menu::{limit_menu, Menu};
use super::limit_open::Opened;
use super::limit_stop::{self, Left, LimitStop};
use super::plan::{self, Thread};
use super::rules::{self, Verdict, CONTINUE_TEXT};
use super::terminal::Terminals;
use super::{global, screen, Health, Stopped};
use crate::daemon;
use crate::limits::{self, full};
use nebula_core::{ClientRequest, SessionRef};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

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

/// One daemon connection's worth of watching.
struct Watcher {
    term: Arc<Terminals>,
    scans: HashMap<String, Scan>,
    /// When a thread's log was last looked for and not found.
    missing: HashMap<String, i64>,
    /// When each provider's plan was last looked at.
    looked: HashMap<String, i64>,
    /// Why each thread's continue last didn't go.
    unsent: HashMap<String, String>,
}

impl Watcher {
    /// "Continue…", waking a thread nebula put to sleep first: it stopped
    /// at a limit, often hours ago, and you asked for it to go on.
    /// One at its limit menu has that closed first (limit_open.rs).
    async fn continue_thread(&self, g: &Health, id: &str, kind: &str) -> Result<(), String> {
        let session = SessionRef::Agent(nebula_core::AgentId(id.to_string()));
        let woke = !self.term.alive(id);
        if woke {
            let attach = ClientRequest::Attach {
                session: session.clone(),
                from_seq: None,
                cols: 120,
                rows: 40,
            };
            daemon::send_to(
                &self.term.state,
                serde_json::to_value(attach).unwrap_or_default(),
            )
            .await?;
            let until = tokio::time::Instant::now() + WAKE;
            while !self.term.alive(id) {
                if tokio::time::Instant::now() > until {
                    return Err("it didn't start".into());
                }
                tokio::time::sleep(Duration::from_millis(300)).await;
            }
            tokio::time::sleep(Duration::from_millis(2_500)).await;
        }
        let typed = match g.open_menu(&self.term, id, Left::Room).await {
            Opened::None | Opened::Open => self.term.type_line(id, kind, CONTINUE_TEXT).await,
            Opened::Odd { why } => Err(why),
            Opened::Full { .. } | Opened::Busy => Err("something else is at it".into()),
        };
        if woke {
            let detach = ClientRequest::Detach { session };
            let _ = daemon::send_to(
                &self.term.state,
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
    fn look(&mut self, kind: &str, now: i64, every: i64) {
        if self.looked.get(kind).is_some_and(|at| now - at < every) {
            return;
        }
        self.looked.insert(kind.to_string(), now);
        let kind = kind.to_string();
        tokio::spawn(async move { limits::look(&kind, limits::shared()).await });
    }

    /// `t` as it's stopped at a usage limit, if its log ends on one: what its
    /// plan has left, and whether its menu is up.
    async fn stopped(&mut self, t: &Thread, setting: Option<&str>, now: i64) -> Option<Stopped> {
        let scan = self.scans.get(&t.id).filter(|s| s.whole && !t.archived)?;
        let stop = scan.stop.clone()?;
        let model = scan.usage.as_ref().and_then(|u| u.model.as_deref());
        let on_fable = full::on_fable(&stop.text, model.or(setting));
        let mut it = Stopped {
            kind: t.kind.clone(),
            printed: rules::parse_reset(&stop.text, stop.at, &rules::system_offset),
            on_fable,
            full_at: None,
            shown: LimitStop {
                at: stop.at,
                text: stop.text,
                ..LimitStop::default()
            },
        };
        if limit_stop::may_have_menu(t) {
            let tail = self.term.tail(&t.id, screen::TAIL_BYTES).await;
            let menu = tail.map_or(Menu::Gone, |t| limit_menu(&t));
            it.shown.menu = menu != Menu::Gone;
            if let Menu::Odd(why) = menu {
                it.shown.odd = Some(why.into());
            }
        }
        if now - stop.at <= full::LONGEST {
            self.look(&t.kind, now, limit_stop::LOOK_EVERY);
        }
        Some(it)
    }

    async fn tick(&mut self, g: &Health, lease: &mut Lease) {
        let now = chrono::Utc::now().timestamp_millis();
        let cache_now = now + skew();
        let acting = lease.tick(now);
        let threads = self.term.threads();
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
            let whole = scan.whole;
            let stopped = self.stopped(t, setting, now).await;
            g.set_stopped(&t.id, stopped, &store, now);
            if !acting || t.archived || !whole {
                continue;
            }
            let scan = &self.scans[&t.id];
            let before = store.clone();
            plan::settle(&mut store, &t.id, scan, now);
            // Idle compaction.
            let mut verdict = plan::compaction(&store, t, scan, auto_compact_on, None, cache_now);
            if verdict == Verdict::Look {
                let shown = self
                    .term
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
                match self.term.type_line(&t.id, &t.kind, "/compact").await {
                    Ok(()) => {
                        println!("session health: compacting {} while idle", t.name);
                        plan::compacted(&mut store, &t.id, &self.scans[&t.id], now);
                    }
                    Err(e) => eprintln!("session health: couldn't compact {}: {e}", t.name),
                }
            }
            // Auto-continue after a usage limit.
            let s = &self.scans[&t.id];
            let (stop, log_prompt_at) = (s.stop.clone(), s.last_prompt_at);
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
                self.look(&t.kind, now, LOOK);
            }
            // As the plan reads now: not while it's full, and sooner when it
            // reset sooner than the message said.
            let (record, send) = match record {
                Some(r) => {
                    let room = g.room(&t.id);
                    let prev = store.continues.get(&t.id);
                    let (r, send) = limit_stop::by_plan(prev, r, send, room, now);
                    (Some(r), send)
                }
                None => (None, false),
            };
            let record = match (send, record) {
                (true, sent) => match self.continue_thread(g, &t.id, &t.kind).await {
                    Ok(()) => {
                        println!("session health: continued {} after its usage limit", t.name);
                        sent
                    }
                    // Not sent: as it was, to try again next tick.
                    Err(e) => {
                        // Once for each reason: it's tried at every tick.
                        if self.unsent.insert(t.id.clone(), e.clone()).as_ref() != Some(&e) {
                            eprintln!("session health: couldn't continue {}: {e}", t.name);
                        }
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
}

/// Watch for as long as the process runs, reconnecting when the daemon goes.
pub async fn run(role: Role) {
    let g = global();
    let mut lease = Lease::new(&g.dir, &g.key, role);
    loop {
        if let Some((term, mut gone)) = Terminals::open().await {
            let term = Arc::new(term);
            let mut w = Watcher {
                term: term.clone(),
                scans: HashMap::new(),
                missing: HashMap::new(),
                looked: HashMap::new(),
                unsent: HashMap::new(),
            };
            g.lend(Some(term));
            // A moment for the Snapshot, then every tick.
            tokio::time::sleep(Duration::from_secs(2)).await;
            let mut tick = tokio::time::interval(TICK);
            loop {
                tokio::select! {
                    _ = tick.tick() => w.tick(g, &mut lease).await,
                    _ = gone.recv() => break,
                }
            }
            g.lend(None);
            w.term.state.close().await;
        }
        lease.release();
        tokio::time::sleep(RECONNECT).await;
    }
}
