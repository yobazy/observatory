//! A thread stopped at a usage limit, against what its plan has left now. The
//! time in its message is when the limit was to reset; a plan can reset
//! sooner, and another of its windows can be full past that time. So the plan
//! as it reads now decides when a message may go (`left`) and moves the
//! thread's auto-continue (`by_plan`). Pure over the readings, as plan.rs is.

use super::plan::Thread;
use super::rules::{self, MINUTE};
use super::store::Continue;
use crate::limits::full::{Room, COUNTED_BY};
use serde::Serialize;

/// How often a stopped thread's plan is looked at for an early reset, ms.
pub const LOOK_EVERY: i64 = 10 * MINUTE;

/// A thread stopped at a limit, as its log and its screen have it.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LimitStop {
    pub at: i64,
    /// The limit's line.
    pub text: String,
    /// Whether its plan is used up still; None when that isn't known.
    pub full: Option<bool>,
    /// When there's room again, ms, as far as anyone knows.
    pub until: Option<i64>,
    /// Its CLI has its limit menu up, so it takes no message.
    pub menu: bool,
    /// Why only you can answer that menu.
    pub odd: Option<String>,
}

/// What's left for a thread stopped at a limit.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Left {
    Room,
    /// Until then, ms, if that's known.
    Full(Option<i64>),
    /// Not known yet: nothing goes on a guess.
    Unknown,
}

/// Whether a thread stopped at `stop_at` can go on at `now`. `printed`: the
/// reset its message names. `full_at`: when the plan was read as full since it
/// stopped, for a plan takes a few minutes to count what stopped a thread, and
/// reads as having room till then.
pub fn left(
    room: Room,
    stop_at: i64,
    printed: Option<i64>,
    full_at: Option<i64>,
    now: i64,
) -> Left {
    let past = printed.is_some_and(|p| now >= p);
    match room {
        Room::Full { until, .. } => {
            Left::Full((until > now).then_some(until).or(printed.filter(|_| !past)))
        }
        Room::Free { read }
            if past || read - stop_at > COUNTED_BY || full_at.is_some_and(|f| f < read) =>
        {
            Left::Room
        }
        Room::Free { .. } | Room::Unknown if past => Left::Room,
        Room::Free { .. } | Room::Unknown => match printed {
            Some(p) => Left::Full(Some(p)),
            None => Left::Unknown,
        },
    }
}

/// `rec`, the continue plan.rs made of the message's words (and whether it
/// goes now), put right by the plan: not while it's full, and sooner when it
/// was seen full since the stop and isn't any more. Without having been seen
/// full, a reading with room moves nothing: it may not count the stop yet, and
/// the thread would be sent into its limit over and over.
pub fn by_plan(
    prev: Option<&Continue>,
    mut rec: Continue,
    send: bool,
    room: Room,
    now: i64,
) -> (Continue, bool) {
    let prev = prev.filter(|p| p.stop_at == rec.stop_at);
    rec.full_at = prev.and_then(|p| p.full_at);
    rec.freed_at = prev.and_then(|p| p.freed_at);
    match room {
        Room::Full { read, until } => {
            rec.full_at = Some(read);
            rec.freed_at = None;
            if until > now {
                (rec.reset_at, rec.at) = (until, rules::continue_at(until));
            }
        }
        Room::Free { read } if rec.full_at.is_some_and(|f| f < read) => {
            rec.freed_at.get_or_insert(read);
        }
        _ => {}
    }
    if let Some(freed) = rec
        .freed_at
        .filter(|f| rec.reset_at == 0 || *f < rec.reset_at)
    {
        (rec.reset_at, rec.at) = (freed, rules::continue_at(freed));
    }
    if !send && !matches!(rec.state.as_str(), "scheduled" | "unknown") {
        return (rec, false);
    }
    let full = matches!(room, Room::Full { .. });
    let go = !full && rec.at > 0 && now >= rec.at;
    rec.sent_at = go.then_some(now);
    rec.state = match (go, rec.reset_at > 0) {
        (true, _) => "sent",
        (false, true) => "scheduled",
        (false, false) => "unknown",
    }
    .into();
    (rec, go)
}

/// Whether `t`'s screen may have the menu: one alive whose log ends on a limit.
pub fn may_have_menu(t: &Thread) -> bool {
    t.kind == "claude" && t.alive && !t.archived
}
