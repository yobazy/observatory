//! The numbers a suggestion may promise to move, counted here and never by
//! the agent that suggests: what each is made of, its value, and whether it
//! really changed from one stretch of time to another. Every one is worse
//! when it's higher.

use crate::metrics::{tasks::Task, DAY_MS};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Cases each side needs before a change can be told.
const ENOUGH: usize = 6;
/// The same for one counted per day: a week has seven.
const ENOUGH_DAYS: usize = 5;
/// How sure (a one-sided 5% test), and how big, a change has to be.
const SURE: f64 = 1.645;
const LEAST: f64 = 0.2;

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Unit {
    /// Half took less.
    Time,
    Share,
    PerDay,
}

pub struct Measure {
    pub id: &'static str,
    /// In a line, for the page and the agent.
    pub what: &'static str,
    pub unit: Unit,
    /// Of tasks, so it can be of one agent's only.
    pub tasks: bool,
}

const fn m(id: &'static str, what: &'static str, unit: Unit, tasks: bool) -> Measure {
    Measure {
        id,
        what,
        unit,
        tasks,
    }
}

pub const MEASURES: [Measure; 11] = [
    m("lead", "Start to merge", Unit::Time, true),
    m("sat", "Finished work waiting to merge", Unit::Time, true),
    m("waited", "A task waiting on you, in all", Unit::Time, true),
    m(
        "review_fails",
        "Tasks that failed a review",
        Unit::Share,
        true,
    ),
    m(
        "check_fails",
        "Tasks that failed a check",
        Unit::Share,
        true,
    ),
    m(
        "back",
        "Tasks you wrote to again once up for review",
        Unit::Share,
        true,
    ),
    m("nudged", "Tasks that needed a nudge", Unit::Share, true),
    m("undone", "Merges undone after", Unit::Share, true),
    m("answer", "Your time to answer", Unit::Time, false),
    m("errors", "Errors in the apps", Unit::PerDay, false),
    m(
        "terminal",
        "Went to the terminal instead",
        Unit::PerDay,
        false,
    ),
];

pub fn of(id: &str) -> Option<&'static Measure> {
    MEASURES.iter().find(|m| m.id == id)
}

/// One of them, of one agent's tasks or of all.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Which {
    pub id: String,
    #[serde(default)]
    pub agent: Option<String>,
}

/// What was noted in a stretch of time.
pub struct Span<'a> {
    pub from: i64,
    pub to: i64,
    pub tasks: &'a [Task],
    pub events: &'a [Value],
}

fn text<'a>(e: &'a Value, k: &str) -> &'a str {
    e.get(k).and_then(Value::as_str).unwrap_or_default()
}

/// Each case of it in `s`: a time in ms, 1 or 0, or a day's count.
pub fn cases(which: &Which, s: &Span) -> Vec<f64> {
    let inside = |t: i64| t >= s.from && t < s.to;
    let tasks = || {
        let agent = which.agent.as_deref();
        s.tasks
            .iter()
            .filter(move |t| t.end == "merged" && inside(t.t))
            .filter(move |t| agent.is_none_or(|a| a == t.agent))
    };
    let events = || {
        s.events
            .iter()
            .filter(|e| e.get("t").and_then(Value::as_i64).is_some_and(inside))
    };
    let share = |of: fn(&&Task) -> bool, bad: fn(&Task) -> bool| -> Vec<f64> {
        tasks().filter(of).map(|t| f64::from(bad(t))).collect()
    };
    // Each day an app was used on, and how many of them it had.
    let per_day = |hit: fn(&Value) -> bool| -> Vec<f64> {
        let days = ((s.to - s.from) / DAY_MS).max(0) as usize;
        let mut by: Vec<Option<f64>> = vec![None; days];
        for e in events() {
            let t = e.get("t").and_then(Value::as_i64).unwrap_or(0);
            if let Some(day) = by.get_mut(((t - s.from) / DAY_MS) as usize) {
                *day = Some(day.unwrap_or(0.0) + f64::from(hit(e)));
            }
        }
        by.into_iter().flatten().collect()
    };
    match which.id.as_str() {
        "lead" => tasks().map(|t| (t.t - t.from) as f64).collect(),
        "sat" => tasks()
            .filter(|t| t.whole)
            .map(|t| t.sat_ms as f64)
            .collect(),
        "waited" => tasks()
            .filter(|t| t.whole && t.waits > 0)
            .map(|t| t.wait_ms as f64)
            .collect(),
        "review_fails" => share(|t| t.reviews > 0, |t| t.fails > 0),
        "check_fails" => share(
            |t| t.checks.is_some_and(|c| c.runs > 0),
            |t| t.checks.is_some_and(|c| c.failed + c.reruns > 0),
        ),
        "back" => share(|t| t.whole, |t| t.back > 0),
        "nudged" => share(|t| t.whole, |t| t.nudged > 0),
        "undone" => share(|_| true, |t| t.undone),
        "answer" => events()
            .filter(|e| text(e, "n") == "needs_you.answered")
            .filter_map(|e| e.get("ms")?.as_f64())
            .collect(),
        "errors" => per_day(|e| text(e, "k") == "error"),
        "terminal" => per_day(|e| text(e, "n") == "terminal.open"),
        _ => Vec::new(),
    }
}

/// What the cases come to: the middle one of times, the average of the rest.
pub fn value(unit: Unit, cases: &[f64]) -> Option<f64> {
    if cases.is_empty() {
        return None;
    }
    if unit != Unit::Time {
        return Some(cases.iter().sum::<f64>() / cases.len() as f64);
    }
    let mut v = cases.to_vec();
    v.sort_by(f64::total_cmp);
    Some(v[v.len() / 2])
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Moved {
    Better,
    Worse,
    Same,
    TooFew,
}

/// How far `after` ranks above `before`, in standard errors (Mann-Whitney's
/// U, with ties): it asks nothing of how the cases are spread, so one task
/// that sat for a week doesn't decide it.
fn above(before: &[f64], after: &[f64]) -> f64 {
    let (a, b) = (before.len() as f64, after.len() as f64);
    let mut all: Vec<(f64, bool)> = before.iter().map(|v| (*v, false)).collect();
    all.extend(after.iter().map(|v| (*v, true)));
    all.sort_by(|x, y| x.0.total_cmp(&y.0));
    let (mut ranks, mut ties, mut i) = (0.0, 0.0, 0);
    while i < all.len() {
        let same = all[i..].iter().take_while(|x| x.0 == all[i].0).count();
        let rank = i as f64 + (same as f64 + 1.0) / 2.0;
        ranks += rank * all[i..i + same].iter().filter(|x| x.1).count() as f64;
        ties += (same as f64).powi(3) - same as f64;
        i += same;
    }
    let n = a + b;
    let spread = (a * b / 12.0 * (n + 1.0 - ties / (n * (n - 1.0)))).sqrt();
    if spread > 0.0 {
        (ranks - b * (b + 1.0) / 2.0 - a * b / 2.0) / spread
    } else {
        0.0
    }
}

/// The cases it takes to tell.
pub fn least(unit: Unit) -> usize {
    match unit {
        Unit::PerDay => ENOUGH_DAYS,
        _ => ENOUGH,
    }
}

/// Whether it went up or down for real.
pub fn moved(unit: Unit, before: &[f64], after: &[f64]) -> Moved {
    if before.len().min(after.len()) < least(unit) {
        return Moved::TooFew;
    }
    let (was, is) = (value(unit, before), value(unit, after));
    let (was, is) = (was.unwrap_or(0.0), is.unwrap_or(0.0));
    let big = (is - was).abs() >= LEAST * was.max(is) && is != was;
    match above(before, after) {
        z if big && z >= SURE && is > was => Moved::Worse,
        z if big && z <= -SURE && is < was => Moved::Better,
        _ => Moved::Same,
    }
}
