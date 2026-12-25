//! The push watcher (S45, S98): a daemon connection of the serve's own that
//! sees each thread's change (push.rs's `Threads`), words its push answer
//! first (answer.rs, from the thread's latest turn), and sends, holds or
//! gathers it by this machine's prefs (schedule.rs). Every TICK it asks the
//! schedule what's due: held pushes when the quiet hours end, and on the
//! assistant's home (S97) the morning brief and the check-ins. The home
//! sends those under a lease (health/lease.rs, `brief-<daemon>`), so two
//! serves on one daemon never both do. Each read of this machine's n8n
//! comes here too, and a pipeline that fails pushes (pipelines.rs, S148).
//! The number on the phones' icons is counted again whenever what it goes by
//! moves, and sent on its own when no push took it along (icon/).

use super::answer::{self, Kind};
use super::given;
use super::icon::{self, count::Counter};
use super::push::{Change, Events, Note, Targets, Threads};
use super::schedule::{self, Held, Item, Now, Out, PushPrefs, Role, Route, Schedule};
use crate::daemon::{self, DaemonState};
use crate::health::lease::{self, Lease};
use crate::origins::{Asked, Origins};
use chrono::NaiveDateTime;
use nebula_core::{AgentStatus, ServerEvent};
use serde_json::Value;
use std::sync::Arc;
use tokio::sync::mpsc;

const RECONNECT: std::time::Duration = std::time::Duration::from_secs(5);
/// How often the schedule is asked what's due.
pub const TICK: std::time::Duration = std::time::Duration::from_secs(30);
/// How long what the icon's number goes by is left to settle: an answer given
/// in the app takes a moment to set its thread going.
const SETTLE: std::time::Duration = std::time::Duration::from_millis(1500);
/// The lease's name: one brief and one set of check-ins per daemon.
pub const LEASE: &str = "brief";

/// What the watcher reads the world through; the tests hand in their own.
pub struct Ctx {
    pub prefs: fn() -> Value,
    pub clock: fn() -> NaiveDateTime,
    /// The brief's lease; none in the tests, where it's held.
    pub lease: Option<Lease>,
    /// How often the schedule is asked what's due (TICK).
    pub tick: std::time::Duration,
    /// This machine's n8n reads (S148); none in the tests that don't ask.
    pub n8n: Option<mpsc::UnboundedReceiver<crate::n8n::Snapshot>>,
    /// An app's errors jumped (S180); none in the tests that don't ask.
    pub alerts: Option<mpsc::UnboundedReceiver<crate::metrics::alerts::Alert>>,
    /// Works out the icon's number; without it, it's the prompts.
    pub icon: Option<Counter>,
    pub settle: std::time::Duration,
    /// Who started which thread (origins.rs).
    pub origins: fn(&[Asked]) -> Origins,
}

impl Ctx {
    fn holds(&mut self) -> bool {
        let now = chrono::Utc::now().timestamp_millis();
        self.lease.as_mut().is_none_or(|l| l.tick(now))
    }
}

/// Which machine this is: the home when its prefs turn the assistant on
/// and this process holds the lease; else another machine, which knows a
/// home exists when its prefs name one, or turn it on here for another
/// process.
pub fn role_of(prefs: &Value, holds: bool) -> Role {
    let on = crate::assistant::on_in(prefs);
    if on && holds {
        Role::Home
    } else {
        Role::Away {
            home_known: on || crate::assistant::home_in(prefs).is_some(),
        }
    }
}

/// A change's push, answer first: "garden · Fix login" over the first
/// sentence of what it said, or what it asks.
pub fn note_of(c: &Change, body: String) -> Note {
    Note {
        title: if c.texted {
            crate::assistant::NAME.to_string()
        } else {
            answer::title(&c.project, &c.thread)
        },
        body,
        thread: Some(c.agent.clone()),
        waiting: c.waiting,
        project: c.project_id.clone(),
        needs_you: c.kind == Kind::Waiting,
        open: None,
    }
}

/// Push `note` now, or hold or gather it, as the prefs say for `role` at
/// `at`. The note to send now, if any.
pub fn decide(
    s: &mut Schedule,
    c: &Change,
    note: Note,
    p: &PushPrefs,
    at: NaiveDateTime,
    role: Role,
) -> Option<Note> {
    match schedule::route(p, at, c.kind, role, c.texted) {
        Route::Now => Some(note),
        Route::Hold => {
            s.hold(Held {
                agent: c.agent.clone(),
                kind: c.kind,
                title: note.title,
                body: note.body,
                project: c.project_id.clone(),
            });
            None
        }
        // What a lead says in its chat isn't a piece of work that finished.
        Route::Gather if c.lead => None,
        Route::Gather => {
            s.gather(Item {
                project: c.project.clone(),
                thread: c.thread.clone(),
                agent: Some(c.agent.clone()),
                machine: None,
                said: Some(note.body),
            });
            None
        }
        Route::Drop => None,
    }
}

/// Whether a held push's thread is still that way, and not archived.
pub fn still(threads: &Threads, h: &Held) -> bool {
    let Some(a) = threads.agent(&h.agent) else {
        return false;
    };
    !a.archived
        && match h.kind {
            Kind::Waiting => a.status == AgentStatus::NeedsFeedback,
            Kind::Stopped => a.status == AgentStatus::Terminated,
            Kind::Finished => a.status == AgentStatus::Finished,
        }
}

/// The pushes for what a tick sends.
pub fn notes_of(outs: Vec<Out>, waiting: usize) -> Vec<Note> {
    outs.into_iter()
        .map(|o| match o {
            Out::Held(h) => Note {
                title: h.title,
                body: h.body,
                needs_you: h.kind == Kind::Waiting,
                thread: Some(h.agent),
                waiting,
                project: h.project,
                open: None,
            },
            Out::CheckIn(items) => Note {
                title: schedule::check_in_title(&items),
                body: schedule::check_in_body(&items),
                thread: None,
                waiting,
                project: None,
                needs_you: false,
                open: Some("tasks".into()),
            },
            Out::Brief(b) => {
                let (title, body) = schedule::brief_words(&b);
                Note {
                    title,
                    body,
                    thread: None,
                    waiting,
                    project: None,
                    needs_you: false,
                    open: Some("chat".into()),
                }
            }
        })
        .collect()
}

/// What waits on you here and on the machines a phone noted, and the
/// Matrix's top idea, for the brief.
fn brief_parts(
    threads: &Threads,
    prefs: &Value,
    at: NaiveDateTime,
) -> (Vec<Item>, Option<schedule::Top>) {
    let others = crate::assistant::others::others();
    // What the assistant's file says waits here: prompts, questions asked in
    // a reply and the leads'. Without it, the prompts.
    let waiting = match crate::assistant::here_now() {
        Some(here) => {
            let all: Vec<_> = std::iter::once(here)
                .chain(others.iter().cloned())
                .collect();
            super::brief::waiting_on(&all)
        }
        None => {
            let mut prompts = threads.waiting_items();
            prompts.extend(super::brief::waiting_on(&others));
            prompts
        }
    };
    let today = at.date().format("%Y-%m-%d").to_string();
    let top = super::brief::best_top(super::brief::top_idea(prefs, &today), &others);
    (waiting, top)
}

/// The thread's latest turn, to word its push; none when it has no log here.
async fn turn_of(c: &Change, turns: &crate::turns::TurnsState) -> Option<crate::turns::Turn> {
    let session = c.session.clone()?;
    crate::turns::thread_turn(session, c.agent_kind.clone(), turns)
        .await
        .ok()
        .flatten()
}

/// The next read of n8n, or alert, or never without them.
async fn next_read<T>(reads: &mut Option<mpsc::UnboundedReceiver<T>>) -> Option<T> {
    if let Some(r) = reads {
        if let Some(snap) = r.recv().await {
            return Some(snap);
        }
    }
    *reads = None;
    std::future::pending().await
}

fn local_now() -> NaiveDateTime {
    chrono::Local::now().naive_local()
}

/// Watch the daemon for as long as the server runs.
pub async fn watch(targets: Targets) {
    let dir = crate::app_dirs::config_dir().unwrap_or_else(|_| std::env::temp_dir());
    super::brief::load(dir.join(super::brief::FILE));
    let key = lease::daemon_key(&nebula_core::paths::socket_path());
    let ctx = Ctx {
        prefs: crate::settings::read_desktop_prefs,
        clock: local_now,
        lease: Some(Lease::named(&dir, LEASE, &key, lease::Role::Serve)),
        tick: TICK,
        n8n: Some(crate::n8n::global().listen()),
        alerts: Some(super::alerts::listen()),
        icon: Some(Counter::new(&dir, &super::shared().transcript)),
        settle: SETTLE,
        origins: crate::origins::of,
    };
    run(targets, ctx).await
}

/// Count the open decisions here again, for the phones that have an icon, and
/// see whose news went to another agent. Without an answer it's all yours.
async fn recount(
    counter: &mut Option<Counter>,
    targets: &Targets,
    threads: &mut Threads,
    prefs: &Value,
    origins: fn(&[Asked]) -> Origins,
) {
    let (Some(counter), true) = (counter, threads.loaded()) else {
        return;
    };
    let gone: Vec<_> = (threads.turns.asked.keys())
        .filter(|id| threads.agent(id).is_none())
        .cloned()
        .collect();
    for id in gone {
        threads.turns.asked.remove(&id);
    }
    super::brief::with(|s| s.asked.clone_from(&threads.turns.asked));
    let mut phones = targets.apns.iter();
    let icons = phones.any(|to| to.devices.list().iter().any(|d| d.apns.is_some()));
    if !icons && targets.web.as_ref().is_none_or(|w| w.list().is_empty()) {
        return;
    }
    let mut world = threads.world();
    let asked = given::asks(threads);
    let from = tokio::task::spawn_blocking(move || origins(&asked)).await;
    world["origins"] = serde_json::json!(from.unwrap_or_default());
    world["roster"] = super::leads::lead_roster();
    world["topLead"] = prefs.get("topLead").cloned().unwrap_or(Value::Null);
    world["away"] = crate::decisions_away::list().into();
    let now = chrono::Utc::now().timestamp_millis();
    let got = counter.count(world, now).await;
    if let (Some(to), true) = (&targets.apns, icons) {
        to.icon.set(got.as_ref().map(|c| c.n));
    }
    threads.turns.given = got.map(|c| c.given).unwrap_or_default();
}

/// Send, hold or gather the pushes that waited and are yours after all.
fn release(threads: &Threads, targets: &Targets, prefs: &Value, at: NaiveDateTime, role: Role) {
    let p = PushPrefs::read(prefs);
    if !threads.loaded() {
        return;
    }
    let now = chrono::Utc::now().timestamp_millis();
    for (c, body) in super::brief::with(|s| s.back.yours(threads, now)) {
        let note = note_of(&c, body);
        if let Some(n) = super::brief::with(|s| decide(s, &c, note, &p, at, role)) {
            targets.send(n);
        }
    }
}

/// `watch`, with the prefs, the clock and the lease from `ctx`.
pub async fn run(targets: Targets, mut ctx: Ctx) {
    let turns = crate::turns::TurnsState::default();
    let mut reads = ctx.n8n.take();
    let mut alerts = ctx.alerts.take();
    let mut counter = ctx.icon.take();
    let mut away = crate::decisions_away::changes();
    let mut pipelines = super::pipelines::Seen::default();
    loop {
        let (tx, mut rx) = mpsc::unbounded_channel();
        let state = DaemonState::default();
        if daemon::open(Arc::new(Events(tx)), &state, false)
            .await
            .is_ok()
        {
            let mut threads = Threads::default();
            threads.turns.asked = super::brief::with(|s| s.asked.clone());
            let mut tick = tokio::time::interval(ctx.tick);
            // When the icon's number is next worked out.
            let mut due = None;
            loop {
                tokio::select! {
                    got = rx.recv() => {
                        let Some((event, payload)) = got else { break };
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
                        let change = threads.apply(ev);
                        if threads.take_moved() {
                            due.get_or_insert(tokio::time::Instant::now() + ctx.settle);
                        }
                        let Some(change) = change else { continue };
                        let turn = turn_of(&change, &turns).await;
                        let note = note_of(&change, answer::body(change.kind, turn.as_ref()));
                        let prefs = (ctx.prefs)();
                        let role = role_of(&prefs, ctx.holds());
                        let (p, at) = (PushPrefs::read(&prefs), (ctx.clock)());
                        if schedule::route(&p, at, change.kind, role, change.texted) == Route::Drop {
                            continue;
                        }
                        recount(&mut counter, &targets, &mut threads, &prefs, ctx.origins).await;
                        // What it finished with may be another agent's to read.
                        if change.kind != Kind::Waiting && !change.texted && threads.turns.given.contains(&change.agent) {
                            super::brief::with(|s| s.back.hold(change, note.body));
                            continue;
                        }
                        if let Some(n) = super::brief::with(|s| decide(s, &change, note, &p, at, role)) {
                            targets.send(n);
                        }
                    }
                    Some(snap) = next_read(&mut reads) => {
                        let prefs = (ctx.prefs)();
                        let (p, at) = (PushPrefs::read(&prefs), (ctx.clock)());
                        let ms = chrono::Utc::now().timestamp_millis();
                        let waiting = threads.waiting();
                        let notes = super::brief::with(|s| pipelines.heard(snap, &p, at, ms, waiting, s));
                        for n in notes {
                            targets.send(n);
                        }
                    }
                    Some(a) = next_read(&mut alerts), if threads.loaded() => {
                        targets.send(super::alerts::note_of(&a, threads.waiting()));
                    }
                    () = icon::MOVED.notified() => {
                        due.get_or_insert(tokio::time::Instant::now() + ctx.settle);
                    }
                    Ok(()) = away.changed() => {
                        due.get_or_insert(tokio::time::Instant::now() + ctx.settle);
                    }
                    () = tokio::time::sleep_until(due.unwrap_or_else(tokio::time::Instant::now)), if due.is_some() => {
                        due = None;
                        let prefs = (ctx.prefs)();
                        recount(&mut counter, &targets, &mut threads, &prefs, ctx.origins).await;
                        targets.settle();
                        let role = role_of(&prefs, ctx.holds());
                        release(&threads, &targets, &prefs, (ctx.clock)(), role);
                    }
                    _ = tick.tick(), if threads.loaded() => {
                        let prefs = (ctx.prefs)();
                        // A card may have gone under Older, or a reply landed
                        // without its thread's status moving.
                        recount(&mut counter, &targets, &mut threads, &prefs, ctx.origins).await;
                        targets.settle();
                        let role = role_of(&prefs, ctx.holds());
                        let (p, at) = (PushPrefs::read(&prefs), (ctx.clock)());
                        release(&threads, &targets, &prefs, at, role);
                        let now = Now {
                            at,
                            ms: chrono::Utc::now().timestamp_millis(),
                            role,
                            still: &|h| still(&threads, h),
                            brief_parts: &|| brief_parts(&threads, &prefs, at),
                        };
                        let outs = super::brief::with(|s| s.tick(&p, &now));
                        for n in notes_of(outs, threads.waiting()) {
                            targets.send(n);
                        }
                    }
                }
            }
            state.close().await;
        }
        tokio::time::sleep(RECONNECT).await;
    }
}
