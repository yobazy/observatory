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

/// What a plan says of a thread stopped at a limit.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Says {
    /// It can't be read, or a full window doesn't say when it resets.
    Unknown,
    /// Read at `read`: no window that could have stopped the thread is full.
    NotFull { read: i64 },
    /// Read at `read`: the thread can go on at `at`.
    Resets { read: i64, at: i64 },
}

/// When the plan in `p` lets a thread stopped at `stop_at` go on (ms): the
/// latest reset of the windows that are full, Fable's own week only for a
/// thread on Fable, if one of them had begun when the thread stopped (else it
/// was another that stopped it).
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
        .map(|w: &Window| {
            let at = i64::try_from(w.resets_at?).ok()?;
            Some((at - w.window_minutes as i64 * MINUTE, at))
        })
        .collect();
    let Some(full) = full else {
        return Says::Unknown;
    };
    let could_stop_it = |(from, to): &(i64, i64)| *from <= stop_at + SLACK && stop_at < *to;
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
