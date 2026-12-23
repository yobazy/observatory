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

/// When the plan in `p` lets a thread stopped at `stop_at` go on (ms): the
/// latest reset of the windows that are full, Fable's own week only for a
/// thread on Fable. None when it isn't known, never a guess: the plan
/// couldn't be read, nothing is full, a full window doesn't say when it
/// resets, or every full window began after the thread stopped, so it was
/// another that stopped it.
pub(crate) fn reset_for(p: &Provider, stop_at: i64, on_fable: bool) -> Option<i64> {
    if p.status != Status::Ok {
        return None;
    }
    let w = &p.windows;
    let full: Vec<&Window> = [&w.session, &w.weekly, &w.monthly]
        .into_iter()
        .chain(on_fable.then_some(&w.fable_weekly))
        .flatten()
        .filter(|w| w.used_percent >= FULL)
        .collect();
    let resets: Vec<(i64, i64)> = full
        .iter()
        .map(|w| {
            let at = i64::try_from(w.resets_at?).ok()?;
            Some((at - w.window_minutes as i64 * MINUTE, at))
        })
        .collect::<Option<_>>()?;
    let stopped_it = |(from, to): &(i64, i64)| *from <= stop_at + SLACK && stop_at < *to;
    if !resets.iter().any(stopped_it) {
        return None;
    }
    resets.iter().map(|(_, to)| *to).max()
}

/// Whether a thread's limit may be Fable's own: the message names it, or the
/// thread runs on it.
pub(crate) fn on_fable(message: &str, model: Option<&str>) -> bool {
    [message, model.unwrap_or("")]
        .iter()
        .any(|s| s.to_ascii_lowercase().contains("fable"))
}
