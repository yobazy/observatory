//! The week as the review hands it to the agent: numbers, what stands out in
//! them, errors, the moments you marked, and what you wrote where you let it
//! read. Each has an id to point at as evidence. Whether there's enough to go
//! by, and anything to look into, is decided here, before anybody is asked.

use super::measures::{self, cases, moved, value, Moved, Unit, Which, MEASURES};
use super::store::{Item, Read};
use super::{Noted, WEEK};
use crate::metrics::{alerts::Alert, report::duration, summary, DAY_MS};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Fewer merged tasks and days of use than these say nothing about a week.
const TASKS: usize = 5;
const DAYS: usize = 4;
/// What's too much whatever last week was.
const LONG_MS: f64 = 4.0 * 3_600_000.0;
const OFTEN: f64 = 0.4;
/// Errors a week that are worth pointing at.
const ERRORS: usize = 20;
/// Messages it takes to see a habit in them.
const MESSAGES: usize = 10;
const MOST_MESSAGES: usize = 150;
const MOST_MOMENTS: usize = 40;
const CLIP: usize = 400;

/// Something you wrote: when, and in which conversation.
#[derive(Clone, Debug)]
pub struct Said {
    pub at: i64,
    pub thread: String,
    pub text: String,
}

/// A marked moment's note.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Moment {
    pub at: i64,
    pub note: String,
    pub version: Option<String>,
}

pub enum Week {
    TooLittle,
    Quiet,
    Full(Vec<Item>),
}

/// How a number reads: "9h 10m", "43%", "5.9 a day".
pub fn words(unit: Unit, v: f64) -> String {
    match unit {
        Unit::Time => duration(v as i64),
        Unit::Share => format!("{:.0}%", v * 100.0),
        Unit::PerDay => format!("{v:.1} a day"),
    }
}

pub fn clip(s: &str, max: usize) -> String {
    let one = s.split_whitespace().collect::<Vec<_>>().join(" ");
    match one.char_indices().nth(max) {
        Some((i, _)) => format!("{}…", &one[..i]),
        None => one,
    }
}

fn of(which: &Which) -> String {
    let what = measures::of(&which.id).map_or("", |m| m.what);
    match &which.agent {
        Some(a) => format!("{what}, {a}'s"),
        None => what.into(),
    }
}

/// The ones to look at: each number, of all tasks and of each agent's.
fn whiches(noted: &Noted) -> Vec<Which> {
    let mut agents: Vec<&str> = noted.tasks.iter().map(|t| t.agent.as_str()).collect();
    agents.sort_unstable();
    agents.dedup();
    let one = |id: &str, agent: Option<&str>| Which {
        id: id.into(),
        agent: agent.map(Into::into),
    };
    let mut out: Vec<Which> = MEASURES.iter().map(|m| one(m.id, None)).collect();
    if agents.len() > 1 {
        let tasks = || MEASURES.iter().filter(|m| m.tasks);
        out.extend(tasks().flat_map(|m| agents.iter().map(|a| one(m.id, Some(a)))));
    }
    out
}

/// The numbers, and what stands out in them.
fn numbers(noted: &Noted, now: i64) -> (Vec<String>, Vec<String>) {
    let week = noted.span(now - WEEK, now + 1);
    let before = noted.span(now - 2 * WEEK, now - WEEK);
    let (mut all, mut out) = (Vec::new(), Vec::new());
    for w in whiches(noted) {
        let Some(m) = measures::of(&w.id) else {
            continue;
        };
        let (is, was) = (cases(&w, &week), cases(&w, &before));
        let Some(v) = value(m.unit, &is) else {
            continue;
        };
        let line = format!("{}: {} ({} cases)", of(&w), words(m.unit, v), is.len());
        let (tag, agent) = (&w.id, w.agent.as_deref().unwrap_or("all agents"));
        let last = value(m.unit, &was)
            .map(|b| format!(", {} the week before ({})", words(m.unit, b), was.len()))
            .unwrap_or_default();
        all.push(format!("[{tag}, {agent}] {line}{last}"));
        if moved(m.unit, &was, &is) == Moved::Worse {
            out.push(format!("Worse than the week before. {line}{last}"));
        } else if is.len() >= measures::least(m.unit)
            && match m.unit {
                Unit::Time => m.id != "lead" && m.id != "answer" && v >= LONG_MS,
                Unit::Share => v >= OFTEN,
                Unit::PerDay => false,
            }
        {
            out.push(format!("High. {line}{last}"));
        }
        if let Some(agent) = &w.agent {
            let mut rest = Vec::new();
            for other in whiches(noted) {
                if other.id == w.id && other.agent.as_ref().is_some_and(|a| a != agent) {
                    rest.extend(cases(&other, &week));
                }
            }
            if moved(m.unit, &rest, &is) == Moved::Worse {
                let theirs = value(m.unit, &rest).map_or(String::new(), |r| words(m.unit, r));
                out.push(format!("Worse than the other agents ({theirs}). {line}"));
            }
        }
    }
    (all, out)
}

fn errors(noted: &Noted, now: i64) -> Vec<(usize, String)> {
    let s = summary::summarize(&noted.events, 7, now - WEEK, now, None, None);
    let row = |i: usize| {
        let e = &s.errors[i];
        let on: Vec<String> = e
            .screens
            .iter()
            .map(|s| format!("{} ({})", s.name, s.count))
            .collect();
        let on = if on.is_empty() {
            String::new()
        } else {
            format!(" on {}", on.join(", "))
        };
        let kind = e.kind.as_deref().unwrap_or("-");
        let v = e.version.as_deref().unwrap_or("?");
        let text = format!(
            "{} app, {} {kind}: {} this week{on}, last in {v}",
            e.app, e.name, e.count
        );
        (e.count, text)
    };
    (0..s.errors.len()).map(row).collect()
}

/// The week as evidence, or why nobody is asked about it.
pub fn gather(
    noted: &Noted,
    alerts: &[Alert],
    moments: &[Moment],
    said: &[Said],
    now: i64,
) -> (Week, Read) {
    let inside = |t: i64| t > now - WEEK && t <= now;
    let events = || {
        let at = |e: &&Value| e.get("t").and_then(Value::as_i64).unwrap_or(0);
        noted.events.iter().filter(move |e| inside(at(e)))
    };
    let mut moments: Vec<&Moment> = moments.iter().filter(|m| inside(m.at)).collect();
    moments.sort_by_key(|m| std::cmp::Reverse(m.at));
    moments.truncate(MOST_MOMENTS);
    let mut said: Vec<&Said> = said.iter().filter(|m| inside(m.at)).collect();
    said.sort_by_key(|m| std::cmp::Reverse(m.at));
    said.truncate(MOST_MESSAGES);
    let read = Read {
        tasks: noted.tasks.iter().filter(|t| inside(t.t)).count(),
        events: events().count(),
        moments: moments.len(),
        messages: said.len(),
    };
    let mut days: Vec<i64> = events()
        .filter_map(|e| Some(e.get("t")?.as_i64()? / DAY_MS))
        .collect();
    days.sort_unstable();
    days.dedup();
    // Nor when no number has the cases it takes: "as usual" would be a guess.
    let week = noted.span(now - WEEK, now + 1);
    let told = |m: &&measures::Measure| {
        let which = Which {
            id: m.id.into(),
            agent: None,
        };
        cases(&which, &week).len() >= measures::least(m.unit)
    };
    if (read.tasks < TASKS && days.len() < DAYS) || !MEASURES.iter().any(|m| told(&m)) {
        return (Week::TooLittle, read);
    }
    let (numbers, signals) = numbers(noted, now);
    let told: Vec<String> = alerts
        .iter()
        .filter(|a| inside(a.at))
        .map(|a| {
            let kind = a.kind.as_deref().unwrap_or("-");
            let (n, usual) = (a.count, a.usual);
            format!(
                "The {} app's errors jumped: {} {kind}, {n} in a day, usually {usual}",
                a.app, a.name
            )
        })
        .collect();
    let errors = errors(noted, now);
    let loud = errors.iter().any(|e| e.0 >= ERRORS);
    let worth = !signals.is_empty() || !told.is_empty() || loud || !moments.is_empty();
    if !worth && said.len() < MESSAGES {
        return (Week::Quiet, read);
    }
    let mut items = Vec::new();
    let mut add = |kind: &str, texts: Vec<String>| {
        let letter = &kind[..if kind == "moment" || kind == "message" {
            2
        } else {
            1
        }];
        for (i, text) in texts.into_iter().enumerate() {
            items.push(Item {
                id: format!("{letter}{}", i + 1),
                kind: kind.into(),
                text,
            });
        }
    };
    add("number", numbers);
    add("signal", signals.into_iter().chain(told).collect());
    let (many, few): (Vec<_>, Vec<_>) = errors.into_iter().partition(|e| e.0 >= ERRORS);
    add("error", many.into_iter().map(|e| e.1).collect());
    // A few are as usual: known of, and no ground for a suggestion.
    add("usual", few.into_iter().map(|e| e.1).collect());
    let day = |t: i64| crate::metrics::day_of(t);
    add(
        "moment",
        moments
            .iter()
            .map(|m| {
                let v = m.version.as_deref().unwrap_or("?");
                format!("{}, in {v}: {}", day(m.at), clip(&m.note, CLIP))
            })
            .collect(),
    );
    let mut threads: Vec<&str> = Vec::new();
    let mut texts = Vec::new();
    for m in &said {
        let n = match threads.iter().position(|t| *t == m.thread) {
            Some(i) => i,
            None => {
                threads.push(&m.thread);
                threads.len() - 1
            }
        };
        texts.push(format!(
            "{}, thread {}: {}",
            day(m.at),
            n + 1,
            clip(&m.text, CLIP)
        ));
    }
    add("message", texts);
    (Week::Full(items), read)
}
