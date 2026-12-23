//! What the lease holder does about one thread on a tick (S85): settle a
//! `/compact` it typed against the log, decide whether to compact now, and
//! keep the thread's auto-continue record. Pure over the store, the log's
//! scan and the time, so the tests drive it with fixed clocks; watch.rs does
//! the reading and the typing.

use super::context::{Scan, Stop};
use super::rules::{self, ContinueFacts, IdleFacts, Screen, Verdict, ZoneOffset, MINUTE};
use super::store::{Compaction, Continue, Pending, Store};
use crate::limits::full::{Says, LONGEST};

/// A `/compact` that Claude Code never logged is let go after this long.
const PENDING_FOR: i64 = 10 * MINUTE;

/// A thread as the daemon says it.
#[derive(Clone, Debug, Default)]
pub struct Thread {
    pub id: String,
    pub name: String,
    /// "claude", "codex", …
    pub kind: String,
    pub session: Option<String>,
    pub model: Option<String>,
    pub archived: bool,
    pub alive: bool,
    pub status: String,
    pub status_changed_at: i64,
    /// The newest prompt nebula saw submitted, ms.
    pub last_prompt_at: i64,
}

/// A continue still to come: scheduled, or its time isn't known yet.
fn waiting(reset_at: i64) -> &'static str {
    if reset_at > 0 {
        "scheduled"
    } else {
        "unknown"
    }
}

/// What the plan says of a stop whose line has no time (limits/full.rs).
pub type PlanSays<'a> = &'a dyn Fn(&Stop) -> Says;

/// A provider can take a few minutes to count what stopped a thread: past
/// this, a plan read with nothing full has said its last on that stop.
const COUNTED_BY: i64 = 15 * MINUTE;

/// Whether reading the plan again could still say when `c`'s limit resets.
pub fn look_again(c: &Continue, now: i64) -> bool {
    c.state == "unknown" && (c.empty_at.is_none() || now - c.stop_at <= COUNTED_BY)
}

/// When a Codex limit line first seen now, with no time in it, was written:
/// about when the thread last did anything, so an old line still on screen
/// after a restart isn't taken for a new stop. Now, when nothing says.
pub fn first_seen(last_active: i64, now: i64) -> i64 {
    if last_active > 0 {
        last_active.min(now)
    } else {
        now
    }
}

/// A switch turned off (or back on) for a continue still to come.
pub fn switch(c: &mut Continue, on: bool, why: &str) {
    if c.state == "sent" {
        return;
    }
    if !on && matches!(c.state.as_str(), "scheduled" | "unknown") {
        c.state = "skipped".into();
        c.why = Some(why.into());
    } else if on && c.state == "skipped" && c.why.as_deref() == Some(why) {
        c.state = waiting(c.reset_at).into();
        c.why = None;
    }
}

/// Take a `/compact` typed earlier as done once the log has its boundary
/// (or let it go), and firm up a compaction's size after once a request
/// has gone.
pub fn settle(store: &mut Store, agent: &str, scan: &Scan, now: i64) {
    if let Some(p) = store.pending.get(agent).cloned() {
        if let Some(b) = scan.boundary_since(p.sent_at - 5_000) {
            let (after, estimated) = scan.after(b);
            let before = if b.before > 0 { b.before } else { p.before };
            store.add_compaction(
                agent,
                Compaction {
                    at: b.at,
                    before,
                    after,
                    estimated,
                    sent_at: p.sent_at,
                },
            );
            store.pending.remove(agent);
        } else if now - p.sent_at > PENDING_FOR {
            store.pending.remove(agent);
        }
    }
    if let Some(c) = store
        .compactions
        .get_mut(agent)
        .and_then(|l| l.last_mut())
        .filter(|c| c.estimated)
    {
        if let Some(b) = scan.boundaries.iter().find(|b| b.at == c.at) {
            (c.after, c.estimated) = scan.after(b);
        }
    }
}

/// Whether to compact `t` now. `screen` is None until its terminal is read
/// (asked for with `Verdict::Look`).
pub fn compaction(
    store: &Store,
    t: &Thread,
    scan: &Scan,
    auto_compact_on: bool,
    screen: Option<Screen>,
    now: i64,
) -> Verdict {
    if t.kind != "claude" {
        return Verdict::Skip("Claude threads only");
    }
    let Some(u) = scan.usage.as_ref() else {
        return Verdict::Skip("nothing logged yet");
    };
    if scan.boundaries.last().is_some_and(|b| b.at > u.at) {
        return Verdict::Skip("compacted since");
    }
    let facts = IdleFacts {
        enabled: store.idle_compaction,
        opted_out: store.opts(&t.id).no_compact,
        auto_compact_on,
        archived: t.archived,
        alive: t.alive,
        status: t.status.clone(),
        status_changed_at: t.status_changed_at,
        last_prompt_at: t.last_prompt_at.max(scan.last_prompt_at),
        last_logged_at: scan.last_at,
        sent: store.compacted_for.get(&t.id) == Some(&u.at) || store.pending.contains_key(&t.id),
        screen,
    };
    rules::compaction_verdict(rules::compaction_due(u), &facts, now)
}

/// `/compact` was typed into `agent` at `now`.
pub fn compacted(store: &mut Store, agent: &str, scan: &Scan, now: i64) {
    if let Some(u) = &scan.usage {
        store.compacted_for.insert(agent.to_string(), u.at);
        store.pending.insert(
            agent.to_string(),
            Pending {
                sent_at: now,
                before: u.tokens,
            },
        );
    }
}

/// A sleeping Codex thread's stop: the one this process saw on its screen,
/// else the one the file has for it, so a serve that restarted (pc's does
/// after each merge) still continues a thread that went to sleep at a limit.
pub fn asleep_codex_stop(seen: Option<&Stop>, prev: Option<&Continue>) -> Option<Stop> {
    seen.cloned().or_else(|| {
        prev.map(|c| Stop {
            at: c.stop_at,
            text: c.text.clone(),
        })
    })
}

/// The thread's auto-continue record for its stop (none when it isn't
/// stopped at a limit), and whether to send "Continue…" now. The time in the
/// stop's line wins; without one it's the plan's reset, kept once known, as
/// the plan reads empty again when that comes. With neither it's "unknown",
/// and nothing is sent.
pub fn continuation(
    store: &Store,
    t: &Thread,
    stop: Option<&Stop>,
    log_prompt_at: i64,
    now: i64,
    offset: ZoneOffset,
    plan: PlanSays,
) -> (Option<Continue>, bool) {
    let prev = store.continues.get(&t.id);
    let Some(stop) = stop else {
        return (None, false);
    };
    if let Some(p) = prev.filter(|p| p.stop_at == stop.at && p.state == "sent") {
        return (Some(p.clone()), false);
    }
    let prev = prev.filter(|p| p.stop_at == stop.at);
    let known = prev.map(|p| p.reset_at).filter(|r| *r > 0);
    let mut empty_at = prev.and_then(|p| p.empty_at);
    let reset_at = rules::parse_reset(&stop.text, stop.at, offset).or_else(|| match plan(stop) {
        Says::Resets { read, at }
            if known.is_some() || empty_at.is_none() || read - stop.at <= COUNTED_BY =>
        {
            Some(at)
        }
        Says::NotFull { read } if known.is_none() && read >= stop.at => {
            empty_at.get_or_insert(read);
            None
        }
        _ => known,
    });
    // Every window that could have stopped it has reset since, and which it
    // was can't be known any more.
    if reset_at.is_none() && now - stop.at > LONGEST {
        return (None, false);
    }
    let (reset_at, at) = reset_at.map_or((0, 0), |r| (r, rules::continue_at(r)));
    let facts = ContinueFacts {
        enabled: store.auto_continue,
        opted_out: store.opts(&t.id).no_continue,
        archived: t.archived,
        stop_at: stop.at,
        still_stopped: true,
        last_prompt_at: t.last_prompt_at.max(log_prompt_at),
        sent: false,
    };
    let record = |state: &str, why: Option<&str>, sent_at: Option<i64>| Continue {
        stop_at: stop.at,
        text: stop.text.clone(),
        reset_at,
        at,
        state: state.into(),
        why: why.map(String::from),
        sent_at,
        empty_at,
    };
    let due = if reset_at > 0 { at } else { i64::MAX };
    match rules::continue_verdict(&facts, due, now) {
        Verdict::Wait | Verdict::Look => (Some(record(waiting(reset_at), None, None)), false),
        Verdict::Send => (Some(record("sent", None, Some(now))), true),
        Verdict::Skip(why @ ("off" | "off for this thread")) => {
            (Some(record("skipped", Some(why), None)), false)
        }
        Verdict::Skip(_) => (None, false),
    }
}
