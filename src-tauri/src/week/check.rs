//! Whether a picked fix helped (S182): from when it shipped, the week before
//! against the week after, by the number it should move. Too few cases to
//! tell, and it looks again with a week more on each side, up to four.

use super::measures::{self, cases, moved, value, Moved, Which};
use super::store::{Check, Chose, Kept, Suggestion};
use super::{Noted, Place, WEEK};
use crate::metrics::DAY_MS;
use std::path::Path;

/// After as many weeks with too few cases, it can't be told.
pub const WEEKS: i64 = 4;
/// How long after a week it's looked at: a Mac that was asleep or away sends
/// what it noted then. A merge is looked at for two weeks for one undoing it.
fn wait(which: &Which) -> i64 {
    match which.id.as_str() {
        "undone" => 14 * DAY_MS,
        _ => 2 * DAY_MS,
    }
}
/// What the task's pull request says, so its merge is known as the fix.
const MARK: &str = "Weekly review:";

/// The suggestion a pull request's description says it fixes.
pub fn named(body: &str) -> Option<String> {
    let id = body.lines().find_map(|l| l.trim().strip_prefix(MARK))?;
    let id = id.trim().trim_matches('`');
    let ok = !id.is_empty() && id.len() < 40;
    (ok && id.bytes().all(|c| c.is_ascii_digit() || c == b'-')).then(|| id.to_string())
}

/// A pick is in use from `at` on, by a pull request or because you said so.
/// One that ships after the last was checked is a new try at it.
pub fn shipped(kept: &mut Kept, id: &str, at: i64, pr: Option<u64>) {
    let Ok(s) = kept.suggestion(id) else { return };
    // A change you approved is in by itself; a later merge is another try at
    // it, once it's known what came of the change.
    let known = s.check.as_ref().is_some_and(settled);
    let applied = s.change.as_ref().is_some_and(|c| c.applied.is_some()) && !known;
    if s.chose != Some(Chose::Picked) || applied || s.shipped.is_some_and(|t| t >= at) {
        return;
    }
    match s.check.take() {
        // Merged before it was looked at: it's in that one already.
        Some(c) if at <= c.at => s.check = Some(c),
        was => {
            s.tries.extend(was.filter(settled));
            (s.shipped, s.pr) = (Some(at), pr);
        }
    }
}

/// Whether nothing more comes of it.
pub fn settled(c: &Check) -> bool {
    c.moved != Moved::TooFew || c.weeks >= WEEKS
}

/// How many weeks there are to look at now, when that's more than were.
fn due(s: &Suggestion, now: i64) -> Option<i64> {
    let undone = s.change.as_ref().is_some_and(|c| c.reverted.is_some());
    if s.chose != Some(Chose::Picked) || undone || s.check.as_ref().is_some_and(settled) {
        return None;
    }
    let weeks = ((now - s.shipped? - wait(&s.which)) / WEEK).min(WEEKS);
    (weeks > s.check.as_ref().map_or(0, |c| c.weeks)).then_some(weeks)
}

pub(super) fn judge(which: &Which, shipped: i64, most: i64, noted: &Noted, now: i64) -> Check {
    let unit = measures::of(&which.id).map_or(measures::Unit::Time, |m| m.unit);
    let look = |weeks: i64| {
        let before = cases(which, &noted.span(shipped - weeks * WEEK, shipped));
        let after = cases(which, &noted.span(shipped, shipped + weeks * WEEK));
        Check {
            at: now,
            weeks,
            moved: moved(unit, &before, &after),
            was: value(unit, &before),
            is: value(unit, &after),
            seen: false,
        }
    };
    let mut all = (1..=most.max(1)).map(look);
    all.find(|c| c.moved != Moved::TooFew)
        .unwrap_or_else(|| look(most.max(1)))
}

/// Look at every pick whose week is over.
pub(super) fn run(at: &Place, kept: &Kept, now: i64) -> Result<(), String> {
    let all = kept.reviews.iter().flat_map(|r| &r.suggestions);
    let found: Vec<(String, i64, Check)> = all
        .filter_map(|s| {
            let (most, shipped) = (due(s, now)?, s.shipped?);
            let noted = Noted::read(&at.metrics, shipped - most * WEEK, now);
            let check = judge(&s.which, shipped, most, &noted, now);
            Some((s.id.clone(), shipped, check))
        })
        .collect();
    if found.is_empty() {
        return Ok(());
    }
    super::store::change(&at.dir, |k| {
        for (id, shipped, check) in found {
            if let Ok(s) = k.suggestion(&id) {
                // Shipped again or taken back meanwhile, it's of another.
                if s.shipped == Some(shipped) {
                    s.check = Some(check);
                }
            }
        }
    })
}

/// Whether an idea that was answered may come back: only once its number is
/// clearly worse than it was then, and not while a fix for it is under way.
pub(super) fn worse_since(metrics: &Path, s: &Suggestion, reviewed: i64, now: i64) -> bool {
    let undone = s.change.as_ref().and_then(|c| c.reverted);
    let then = match (s.chose, &s.check) {
        (Some(Chose::Rejected), _) => reviewed,
        (_, Some(c)) if settled(c) => c.at,
        // Put back before it was known: as open as one turned down.
        _ => match undone {
            Some(at) => at,
            None => return false,
        },
    };
    let Some(m) = measures::of(&s.which.id) else {
        return false;
    };
    let noted = Noted::read(metrics, then - WEEK, now);
    let was = cases(&s.which, &noted.span(then - WEEK, then));
    let is = cases(&s.which, &noted.span(now - WEEK, now + 1));
    moved(m.unit, &was, &is) == Moved::Worse
}
