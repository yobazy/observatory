//! When a plan lets a thread stopped at its limit go on, for a limit message
//! that doesn't say: the reset of the window that's full (health/plan.rs
//! schedules the thread's continue from it). Pure over a provider's reading.

use super::{Provider, Status, Window};

/// Used up, as the bar shows it: a percent that rounds to 100.
const FULL: f64 = 99.5;
const MINUTE: i64 = 60_000;
/// A window's start is its reset less its length, give or take this: the
/// providers round both.
const SLACK: i64 = 10 * MINUTE;
/// The longest window a plan resets by itself (a week). A window that stopped
/// a thread longer ago than this has reset since, whichever it was.
pub(crate) const LONGEST: i64 = 7 * 24 * 60 * MINUTE;

/// A provider can take a few minutes to count what stopped a thread. A plan
/// read within this of the stop tells what did; a later one only by reasoning.
pub(crate) const COUNTED_BY: i64 = 15 * MINUTE;

/// What a plan says of a thread stopped at a limit.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Says {
    /// It can't be read, or a full window doesn't say when it resets.
    Unknown,
    /// Read at `read`: no full window is known to be what stopped the thread.
    NotFull { read: i64 },
    /// Read at `read`: the thread can go on at `at`.
    Resets { read: i64, at: i64 },
}

/// When a window began and when it resets, ms.
fn span(w: &Window) -> Option<(i64, i64)> {
    let at = i64::try_from(w.resets_at?).ok()?;
    Some((at - w.window_minutes as i64 * MINUTE, at))
}

/// When the plan in `p` lets a thread stopped at `stop_at` go on (ms): the
/// latest reset of the windows that are full, Fable's own week only for a
/// thread on Fable, if one of them had begun when the thread stopped (else it
/// was another that stopped it). Read late, it says so only while the session
/// the thread stopped in goes on: once that has reset, it may have been what
/// stopped it, and a week that's full by then may have filled since.
pub(crate) fn says(p: &Provider, stop_at: i64, on_fable: bool) -> Says {
    if p.status != Status::Ok {
        return Says::Unknown;
    }
    let read = p.updated_at as i64;
    let w = &p.windows;
    let full: Option<Vec<(i64, i64)>> = [&w.session, &w.weekly, &w.monthly]
        .into_iter()
        .chain(on_fable.then_some(&w.fable_weekly))
        .flatten()
        .filter(|w| w.used_percent >= FULL)
        .map(span)
        .collect();
    let Some(full) = full else {
        return Says::Unknown;
    };
    let could_stop_it = |(from, to): &(i64, i64)| *from <= stop_at + SLACK && stop_at < *to;
    let session_gone = w
        .session
        .as_ref()
        .is_some_and(|s| !span(s).is_some_and(|s| could_stop_it(&s)));
    if read - stop_at > COUNTED_BY && session_gone {
        return Says::NotFull { read };
    }
    match full.iter().map(|(_, to)| *to).max() {
        Some(at) if full.iter().any(could_stop_it) => Says::Resets { read, at },
        _ => Says::NotFull { read },
    }
}

/// Whether a thread's limit may be Fable's own: the message names it, or the
/// thread runs on it.
pub(crate) fn on_fable(message: &str, model: Option<&str>) -> bool {
    [message, model.unwrap_or("")]
        .iter()
        .any(|s| s.to_ascii_lowercase().contains("fable"))
}

/// Whether a stopped thread could go on now, by its plan alone.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Room {
    /// Not read since the thread stopped, or it can't be.
    Unknown,
    /// Read at `read`: a window is full until `until`, ms (0: it doesn't say).
    Full { read: i64, until: i64 },
    /// Read at `read`: nothing is full.
    Free { read: i64 },
}

/// What the plan in `p` has left for a thread stopped at `stop_at`. Every full
/// window counts, whichever stopped it: with any of them full it's turned away
/// again. One read before the stop says nothing of it.
pub(crate) fn room(p: &Provider, stop_at: i64, on_fable: bool) -> Room {
    let read = p.updated_at as i64;
    if p.status != Status::Ok || read < stop_at {
        return Room::Unknown;
    }
    let w = &p.windows;
    let known = [&w.session, &w.weekly, &w.monthly];
    if known.iter().all(|w| w.is_none()) {
        return Room::Unknown;
    }
    let full: Vec<i64> = known
        .into_iter()
        .chain(on_fable.then_some(&w.fable_weekly))
        .flatten()
        .filter(|w| w.used_percent >= FULL)
        .map(|w| span(w).map_or(0, |(_, to)| to))
        .collect();
    match full.iter().max() {
        None => Room::Free { read },
        Some(_) if full.contains(&0) => Room::Full { read, until: 0 },
        Some(until) => Room::Full {
            read,
            until: *until,
        },
    }
}
