//! When the phone is pushed (S98): quiet hours, what pushes at once, the
//! check-ins finished threads gather into, and one morning brief. The keys
//! and their defaults are src/nebula/pushPrefs.ts's, in this machine's
//! desktop prefs (the phone's Settings › Notifications writes them).
//!
//! In the quiet hours nothing pushes; what would have (waiting on you,
//! stopped with an error) is held and pushed when they end, if the thread
//! is still that way. Outside them those push at once, and a finished
//! thread is gathered for the next check-in ("3 finished: blog, plantwise
//! ×2"), which is skipped when nothing did. Only the assistant's home
//! (S97) sends check-ins and the brief, covering the threads it can see; a
//! machine that knows another is home leaves its finished threads to that
//! one, and one that knows of none pushes them at once, as before.
//!
//! Pure: the clock is handed in, so the tests run on fixed times.

use super::answer::{self, Kind};
use chrono::{Datelike, Duration, NaiveDateTime, Timelike};
use serde::{Deserialize, Serialize};
use serde_json::Value;

const QUIET_FROM: u32 = 22 * 60;
const QUIET_TO: u32 = 8 * 60;
const CHECK_INS: [u32; 2] = [12 * 60, 17 * 60];
const BRIEF_AT: u32 = 8 * 60 + 30;
/// A brief this late (the serve was down at its time) isn't sent: the
/// check-ins carry on.
pub const BRIEF_LATE_MINUTES: u32 = 180;
/// Threads a check-in's or a brief's lists keep.
const MAX_ITEMS: usize = 50;

/// The prefs, every default filled in (pushPrefs.ts's `readPushPrefs`).
#[derive(Clone, Debug, PartialEq)]
pub struct PushPrefs {
    pub quiet_on: bool,
    pub quiet_from: u32,
    pub quiet_to: u32,
    /// Sunday first: the days a quiet stretch starts on.
    pub quiet_days: [bool; 7],
    pub push_waiting: bool,
    pub push_stopped: bool,
    pub push_finished: bool,
    /// Minutes since midnight, in order.
    pub check_ins: Vec<u32>,
    pub brief_on: bool,
    pub brief_at: u32,
}

/// Minutes since midnight for "HH:MM".
pub fn minutes(t: Option<&str>) -> Option<u32> {
    let (h, m) = t?.split_once(':')?;
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    if !(1..=2).contains(&h.len()) || m.len() != 2 || !digits(h) || !digits(m) {
        return None;
    }
    let (h, m) = (h.parse::<u32>().ok()?, m.parse::<u32>().ok()?);
    (h < 24 && m < 60).then_some(h * 60 + m)
}

pub fn hhmm(m: u32) -> String {
    format!("{:02}:{:02}", (m / 60) % 24, m % 60)
}

impl PushPrefs {
    pub fn read(prefs: &Value) -> PushPrefs {
        let time = |k: &str, def: u32| minutes(prefs.get(k).and_then(Value::as_str)).unwrap_or(def);
        let flag = |k: &str| prefs.get(k).and_then(Value::as_bool);
        let mut quiet_days = [true; 7];
        if let Some(days) = prefs.get("quietDays").and_then(Value::as_array) {
            quiet_days = [false; 7];
            for d in days.iter().filter_map(Value::as_u64).filter(|d| *d < 7) {
                quiet_days[d as usize] = true;
            }
        }
        let check_ins = match prefs.get("checkIns").and_then(Value::as_array) {
            Some(list) => {
                let mut l: Vec<u32> = list.iter().filter_map(|t| minutes(t.as_str())).collect();
                l.sort_unstable();
                l.dedup();
                l
            }
            None => CHECK_INS.to_vec(),
        };
        PushPrefs {
            quiet_on: flag("quietHours") != Some(false),
            quiet_from: time("quietFrom", QUIET_FROM),
            quiet_to: time("quietTo", QUIET_TO),
            quiet_days,
            push_waiting: flag("pushWaiting") != Some(false),
            push_stopped: flag("pushStopped") != Some(false),
            push_finished: flag("pushFinished") == Some(true),
            check_ins,
            brief_on: flag("briefOn") == Some(true),
            brief_at: time("briefAt", BRIEF_AT),
        }
    }

    /// Whether `m` minutes into the day `weekday` (0 Sunday) is quiet.
    fn quiet_on_day(&self, weekday: usize, m: u32) -> bool {
        let (from, to) = (self.quiet_from, self.quiet_to);
        if !self.quiet_on || from == to {
            return false;
        }
        if from < to {
            return self.quiet_days[weekday] && m >= from && m < to;
        }
        (m >= from && self.quiet_days[weekday]) || (m < to && self.quiet_days[(weekday + 6) % 7])
    }

    /// Whether `at` (local) is in the quiet hours.
    pub fn quiet(&self, at: NaiveDateTime) -> bool {
        let wd = at.weekday().num_days_from_sunday() as usize;
        self.quiet_on_day(wd, at.hour() * 60 + at.minute())
    }

    /// When the brief goes out on `at`'s day: its time, or the end of the
    /// quiet hours when its time falls in them.
    pub fn brief_time(&self, at: NaiveDateTime) -> u32 {
        let wd = at.weekday().num_days_from_sunday() as usize;
        if self.quiet_on_day(wd, self.brief_at) {
            self.quiet_to
        } else {
            self.brief_at
        }
    }
}

/// Which machine this is, for what it gathers and sends.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Role {
    /// The assistant's home: it gathers, and sends check-ins and the brief.
    Home,
    /// Another machine; `home_known` when it knows a home exists.
    Away { home_known: bool },
}

/// What becomes of a thread's change.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Route {
    /// Pushed now.
    Now,
    /// Held until the quiet hours end, then pushed if it's still so.
    Hold,
    /// Kept for the next check-in or brief.
    Gather,
    /// Not pushed (turned off, or the home's to tell).
    Drop,
}

/// What a change to `kind` at `at` becomes. The assistant's own replies
/// (`texted`) come at once, as a text does, outside quiet hours.
pub fn route(p: &PushPrefs, at: NaiveDateTime, kind: Kind, role: Role, texted: bool) -> Route {
    let quiet = p.quiet(at);
    let at_once = |on: bool| match (on, quiet) {
        (false, _) => Route::Drop,
        (true, true) => Route::Hold,
        (true, false) => Route::Now,
    };
    match kind {
        Kind::Waiting => at_once(p.push_waiting),
        Kind::Stopped => at_once(p.push_stopped),
        Kind::Finished if texted => at_once(true),
        Kind::Finished => match role {
            Role::Home if p.push_finished && !quiet => Route::Now,
            Role::Home => Route::Gather,
            Role::Away { home_known: true } if p.push_finished && !quiet => Route::Now,
            Role::Away { home_known: true } => Route::Drop,
            Role::Away { home_known: false } => at_once(true),
        },
    }
}

/// A thread in a check-in or a brief.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub project: String,
    pub thread: String,
    /// Its agent id, on `machine` (this one when none).
    #[serde(default)]
    pub agent: Option<String>,
    #[serde(default)]
    pub machine: Option<String>,
    /// The first sentence of its reply, or what it asks.
    #[serde(default)]
    pub said: Option<String>,
}

impl Item {
    fn same(&self, o: &Item) -> bool {
        self.machine == o.machine
            && match (&self.agent, &o.agent) {
                (Some(a), Some(b)) => a == b,
                _ => self.project == o.project && self.thread == o.thread,
            }
    }
}

/// A push held through the quiet hours.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Held {
    pub agent: String,
    pub kind: Kind,
    pub title: String,
    pub body: String,
    #[serde(default)]
    pub project: Option<String>,
}

/// The Matrix's top idea (rice.ts), for the brief.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Top {
    pub text: String,
    #[serde(default)]
    pub project: Option<String>,
    pub score: f64,
    #[serde(default)]
    pub machine: Option<String>,
}

/// One morning's brief, as pushed and as the phone's card shows it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Brief {
    /// YYYY-MM-DD, local.
    pub day: String,
    /// When it went (ms).
    pub at: i64,
    pub finished: Vec<Item>,
    pub waiting: Vec<Item>,
    pub top: Option<Top>,
    /// Pipelines that failed in the quiet hours (S148, pipelines.rs): the
    /// workflow as `project`, the failure as `thread`, its error as `said`.
    #[serde(default)]
    pub failed: Vec<Item>,
}

/// What a tick sends.
#[derive(Clone, Debug, PartialEq)]
pub enum Out {
    Held(Held),
    CheckIn(Vec<Item>),
    Brief(Brief),
}

/// What's gathered and when each push last went; kept in a file so a
/// restart neither loses a check-in nor sends a second brief.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Schedule {
    pub gathered: Vec<Item>,
    pub held: Vec<Held>,
    /// Those that wait to see whether they're yours (S194, given.rs).
    pub back: super::given::Back,
    /// Whose turn found its thread read, and when it began (given.rs).
    pub asked: std::collections::BTreeMap<String, i64>,
    /// Pipeline failures seen in the quiet hours, for the next brief (S148).
    pub failed: Vec<Item>,
    /// "YYYY-MM-DD HH:MM" of the last check-in time reached.
    pub last_check_in: Option<String>,
    /// The day of the last brief.
    pub last_brief: Option<String>,
    pub brief: Option<Brief>,
}

/// What a tick needs that the schedule doesn't keep.
pub struct Now<'a> {
    pub at: NaiveDateTime,
    pub ms: i64,
    pub role: Role,
    /// Whether a held push's thread is still that way.
    pub still: &'a dyn Fn(&Held) -> bool,
    /// What waits on you now, and the Matrix's top idea, for a brief.
    pub brief_parts: &'a dyn Fn() -> (Vec<Item>, Option<Top>),
}

impl Schedule {
    /// Hold `h` for the quiet hours' end, in place of one for its thread.
    pub fn hold(&mut self, h: Held) {
        self.held.retain(|x| x.agent != h.agent);
        self.held.push(h);
    }

    /// Keep `item` for the next check-in, once.
    pub fn gather(&mut self, item: Item) {
        self.gathered.retain(|x| !x.same(&item));
        self.gathered.push(item);
        if self.gathered.len() > MAX_ITEMS {
            self.gathered.remove(0);
        }
    }

    /// Hold a pipeline's failure from the quiet hours for the brief, in
    /// place of an earlier one of the same workflow (S148).
    pub fn hold_failure(&mut self, item: Item) {
        self.failed.retain(|x| x.project != item.project);
        self.failed.push(item);
        if self.failed.len() > MAX_ITEMS {
            self.failed.remove(0);
        }
    }

    /// What's due at `now.at`: nothing in the quiet hours; else the held
    /// pushes still so, then (on the home) the brief once a day, then the
    /// latest check-in time passed, if anything finished. Pipeline failures
    /// held through the night go in that day's brief, and are let go once
    /// no brief is coming for them (the phone lists them meanwhile).
    pub fn tick(&mut self, p: &PushPrefs, now: &Now) -> Vec<Out> {
        let mut out = Vec::new();
        if p.quiet(now.at) {
            return out;
        }
        for h in std::mem::take(&mut self.held) {
            if (now.still)(&h) {
                out.push(Out::Held(h));
            }
        }
        if now.role != Role::Home {
            self.gathered.clear();
            self.failed.clear();
            return out;
        }
        let day = now.at.date().format("%Y-%m-%d").to_string();
        let m = now.at.hour() * 60 + now.at.minute();
        let brief_at = p.brief_time(now.at);
        if p.brief_on
            && self.last_brief.as_deref() != Some(day.as_str())
            && m >= brief_at
            && m < brief_at + BRIEF_LATE_MINUTES
        {
            let (waiting, top) = (now.brief_parts)();
            // One that finished on a question waits on you: it's told once.
            let mut finished = std::mem::take(&mut self.gathered);
            finished.retain(|f| !waiting.iter().any(|w| w.same(f)));
            let brief = Brief {
                day: day.clone(),
                at: now.ms,
                finished,
                waiting,
                top,
                failed: std::mem::take(&mut self.failed),
            };
            self.last_brief = Some(day.clone());
            self.brief = Some(brief.clone());
            out.push(Out::Brief(brief));
        }
        let brief_coming = p.brief_on
            && self.last_brief.as_deref() != Some(day.as_str())
            && m < brief_at + BRIEF_LATE_MINUTES;
        if !brief_coming {
            self.failed.clear();
        }
        if let Some(&t) = p.check_ins.iter().rev().find(|&&t| t <= m) {
            let slot = format!("{day} {}", hhmm(t));
            if self.last_check_in.as_deref() != Some(slot.as_str()) {
                self.last_check_in = Some(slot);
                // A check-in time in the quiet hours passes: what it would
                // have said rolls into the next one.
                let at = now.at - Duration::minutes(i64::from(m - t));
                if !p.quiet(at) && !self.gathered.is_empty() {
                    out.push(Out::CheckIn(std::mem::take(&mut self.gathered)));
                }
            }
        }
        out
    }
}

/// "3 finished: blog, plantwise ×2": the projects in the order they
/// finished, counted.
pub fn check_in_title(items: &[Item]) -> String {
    format!("{} finished: {}", items.len(), projects_counted(items))
}

fn projects_counted(items: &[Item]) -> String {
    let mut seen: Vec<(String, usize)> = Vec::new();
    for i in items {
        let name = if i.project.is_empty() {
            &i.thread
        } else {
            &i.project
        };
        match seen.iter_mut().find(|(p, _)| p == name) {
            Some((_, n)) => *n += 1,
            None => seen.push((name.clone(), 1)),
        }
    }
    seen.iter()
        .map(|(p, n)| {
            if *n > 1 {
                format!("{p} ×{n}")
            } else {
                p.clone()
            }
        })
        .collect::<Vec<_>>()
        .join(", ")
}

/// A check-in's body: the threads, by name.
pub fn check_in_body(items: &[Item]) -> String {
    let names: Vec<&str> = items.iter().map(|i| i.thread.as_str()).collect();
    answer::clip(&names.join(" · "), answer::MAX_BODY)
}

/// The brief's title and body: the answer first ("2 finished overnight ·
/// 1 waits on you"), then which, then the Matrix's top.
pub fn brief_words(b: &Brief) -> (String, String) {
    let mut head = Vec::new();
    if !b.finished.is_empty() {
        head.push(format!("{} finished overnight", b.finished.len()));
    }
    if !b.waiting.is_empty() {
        let n = b.waiting.len();
        head.push(format!("{n} wait{} on you", if n == 1 { "s" } else { "" }));
    }
    if !b.failed.is_empty() {
        let n = b.failed.len();
        head.push(format!(
            "{n} pipeline{} failed",
            if n == 1 { "" } else { "s" }
        ));
    }
    let title = if head.is_empty() {
        "Morning: nothing finished, nothing waits on you".to_string()
    } else {
        format!("Morning: {}", head.join(" · "))
    };
    let mut body = Vec::new();
    if !b.finished.is_empty() {
        body.push(format!("Finished: {}.", projects_counted(&b.finished)));
    }
    if !b.waiting.is_empty() {
        body.push(format!("Waiting: {}.", projects_counted(&b.waiting)));
    }
    if !b.failed.is_empty() {
        body.push(format!("Failed: {}.", projects_counted(&b.failed)));
    }
    if let Some(t) = &b.top {
        body.push(format!("Top of the Matrix: {}", t.text));
    }
    if body.is_empty() {
        body.push("A clear morning.".into());
    }
    (title, answer::clip(&body.join(" "), 178))
}

#[cfg(test)]
#[path = "schedule_tests.rs"]
mod tests;
