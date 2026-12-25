//! How Home's questions and Resume went (S192): how long an answer took you,
//! how many needed no thread, and what got in the way. Counts and durations
//! only, each with how many it's from. The app counts a question once
//! (src/nebula/home/clock.ts) and tells your own time apart from waiting.

use super::summary::{median, p90, sorted, Ev};
use super::DAY_MS;
use serde::Serialize;

/// Windows up to this long are told by the day, longer ones by the week.
const BY_DAY: i64 = 14;

#[derive(Debug, Serialize, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Took {
    pub count: usize,
    pub median_ms: Option<i64>,
    pub p90_ms: Option<i64>,
}

/// A day or a week, by its last moment.
#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Span {
    pub since: i64,
    pub until: i64,
    pub reviews: usize,
    pub inline: usize,
    pub first_pick: Took,
    pub sent: Took,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Home {
    /// Questions shown that could be answered on Home.
    pub reviews: usize,
    /// Of them with pictures.
    pub visual: usize,
    /// Of `reviews`, answered without opening their thread, and with it.
    pub inline: usize,
    pub with_thread: usize,
    /// Your time with it on screen: to the first pick, and until it arrived.
    pub first_pick: Took,
    pub sent: Took,
    /// The rest of the time from first shown to arrived.
    pub waited: Took,
    pub context: usize,
    pub later: usize,
    pub returned_due: usize,
    pub returned_early: usize,
    /// Back before its time because the question changed.
    pub returned_changed: usize,
    pub missing: usize,
    pub sends: usize,
    pub failed: usize,
    pub resume_preview: usize,
    pub resume_thread: usize,
    pub spans: Vec<Span>,
}

/// Whether a timing is your time on Home, not something you waited for.
pub fn is_yours(name: &str) -> bool {
    matches!(name, "home.first_pick" | "home.sent" | "home.waited")
}

fn took<'a>(evs: impl Iterator<Item = &'a Ev>, name: &str) -> Took {
    let ms = sorted(
        evs.filter(|e| e.k == "timing" && e.n == name)
            .filter_map(|e| e.ms)
            .collect(),
    );
    Took {
        count: ms.len(),
        median_ms: median(&ms),
        p90_ms: p90(&ms),
    }
}

fn inline(e: &Ev) -> bool {
    e.k == "timing" && e.n == "home.sent" && e.from.as_deref() == Some("home")
}

pub(super) fn home(evs: &[Ev], days: i64, until: i64) -> Option<Home> {
    let count = |name: &str, pass: &dyn Fn(&Ev) -> bool| {
        evs.iter()
            .filter(|e| e.k == "action" && e.n == name && pass(e))
            .count()
    };
    let any = |_: &Ev| true;
    let kind = |k: &'static str| move |e: &Ev| e.kind.as_deref() == Some(k);
    let reviews = count("home.review", &any);
    let sends = count("home.send", &any);
    let resume_preview = count("home.resume_open", &kind("preview"));
    let resume_thread = count("home.resume_open", &kind("thread"));
    let missing = count("home.preview_missing", &any);
    if reviews + sends + resume_preview + resume_thread + missing == 0 {
        return None;
    }
    let width = if days <= BY_DAY { DAY_MS } else { 7 * DAY_MS };
    let n = (days * DAY_MS + width - 1) / width;
    let spans = (0..n)
        .rev()
        .map(|back| {
            let to = until - back * width;
            let from = (to - width).max(until - days * DAY_MS);
            let rows = || evs.iter().filter(move |e| e.t > from && e.t <= to);
            Span {
                since: from,
                until: to,
                reviews: rows()
                    .filter(|e| e.k == "action" && e.n == "home.review")
                    .count(),
                inline: rows().filter(|e| inline(e)).count(),
                first_pick: took(rows(), "home.first_pick"),
                sent: took(rows(), "home.sent"),
            }
        })
        .collect();
    let sent = took(evs.iter(), "home.sent");
    let done = evs.iter().filter(|e| inline(e)).count();
    Some(Home {
        reviews,
        visual: count("home.review", &|e| e.via.as_deref() == Some("visual")),
        inline: done,
        with_thread: sent.count - done,
        first_pick: took(evs.iter(), "home.first_pick"),
        sent,
        waited: took(evs.iter(), "home.waited"),
        context: count("home.context", &any),
        later: count("home.later", &any),
        returned_due: count("home.return", &kind("due")),
        returned_early: count("home.return", &kind("early")),
        returned_changed: count("home.return", &kind("changed")),
        missing,
        sends,
        failed: count("home.send", &|e| e.ok == Some(false)),
        resume_preview,
        resume_thread,
        spans,
    })
}
