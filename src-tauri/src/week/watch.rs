//! When the review runs: from Monday at 7, once a week, or as you ask. One
//! process on the machine does it, by the `week` lease. What it reads is read
//! only while it's on, and what you wrote only where you said so.

use super::gather::{self, Moment, Said, Week};
use super::store::{self, End, Kept, Read, Review, Settings};
use super::{answer, check, instruct, moments, Noted, Place, WEEK};
use crate::convo_search::Typed;
use crate::health::lease::{self, Lease, Role};
use crate::metrics;
use crate::outcomes::{
    sent::{sent_for_you, Sends},
    watch as outcomes,
};
use chrono::{DateTime, Datelike, Duration as Days, Local, NaiveDateTime};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicI64, Ordering};
use std::time::Duration;

const EVERY: Duration = Duration::from_secs(60);
const HOUR: u32 = 7;
/// What a CLI writes as you when you press Esc.
const STOPPED: &str = "[Request interrupted";
/// Without a word from nebula of its projects, it goes on without them.
const WAIT_MS: i64 = 5 * 60_000;
/// How often a machine that sends its metrics away sends its moments' notes.
const SEND_MS: i64 = 3_600_000;
/// One that failed is tried again after this.
const AGAIN_MS: i64 = 6 * 3_600_000;
const TIMEOUT: Duration = Duration::from_secs(10 * 60);

/// The Monday, 7 in the morning, `now` is after.
fn monday(now: NaiveDateTime) -> NaiveDateTime {
    let days = i64::from(now.weekday().num_days_from_monday());
    let at = (now.date() - Days::days(days)).and_hms_opt(HOUR, 0, 0);
    match at.unwrap_or(now) {
        t if t > now => t - Days::days(7),
        t => t,
    }
}

/// Whether one is due at `now`, a time here.
pub(super) fn due(kept: &Kept, now: DateTime<Local>) -> bool {
    let ms = now.timestamp_millis();
    if !kept.settings.on || kept.running(ms) {
        return false;
    }
    if kept.asked {
        return true;
    }
    let from = monday(now.naive_local()).and_local_timezone(Local);
    let from = from.earliest().map_or(0, |t| t.timestamp_millis());
    match kept.reviews.last() {
        Some(r) if r.end == End::Failed => ms - r.at >= AGAIN_MS,
        Some(r) => r.at < from,
        None => true,
    }
}

/// The folders a project's threads run in: its checkout, and the worktrees
/// nebula makes beside it.
fn folders(projects: &[String]) -> Vec<String> {
    let one = |p: &String| {
        let p = p.trim_end_matches('/');
        [p.to_string(), format!("{p}-worktrees")]
    };
    projects.iter().flat_map(one).collect()
}

/// The ones picked that are here, and every other project. One whose settings
/// may keep its Claude threads on a provider of its own isn't read: this run
/// would take its words elsewhere.
pub(super) fn split(picked: &[String], known: &[String]) -> (Vec<String>, Vec<String>) {
    known
        .iter()
        .cloned()
        .partition(|k| picked.contains(k) && !crate::suggest::claude_goes_elsewhere(Path::new(k)))
}

/// Those of `others` that lie in one of the picked ones' folders.
fn inside(others: &[String], picked: &[String]) -> Vec<String> {
    let within = folders(picked);
    let mut out = folders(others);
    out.retain(|o| crate::convo_search::under(o, &within));
    out
}

/// What you wrote in the projects picked, after each conversation's first
/// message; nothing without the second switch. `typed` reads the logs of
/// threads run in the first folders and none of the second.
pub(super) fn said(
    settings: &Settings,
    known: &[String],
    sends: &Sends,
    typed: impl FnOnce(&[String], &[String]) -> Vec<Typed>,
) -> Vec<Said> {
    if !settings.talk || settings.projects.is_empty() {
        return Vec::new();
    }
    let (picked, others) = split(&settings.projects, known);
    if picked.is_empty() {
        return Vec::new();
    }
    let typed = typed(&folders(&picked), &inside(&others, &picked));
    let yours = typed.into_iter().filter(|t| {
        !t.first
            && !t.text.starts_with(STOPPED)
            && !sent_for_you(&t.text)
            && !sends.about(t.at * 1_000)
    });
    yours
        .map(|t| Said {
            at: t.at * 1_000,
            thread: t.session,
            text: t.text,
        })
        .collect()
}

/// One review of the week up to `now`, `ask` the agent.
#[allow(clippy::too_many_arguments)]
pub(super) fn review(
    at: &Place,
    kept: &Kept,
    moments: &[Moment],
    said: &[Said],
    home: Option<&Path>,
    known: &[String],
    now: i64,
    ask: impl FnOnce(String) -> Result<String, String>,
) -> Review {
    let noted = Noted::read(&at.metrics, now - 2 * WEEK, now);
    let alerts = metrics::alerts::kept(&at.metrics);
    let (week, read) = gather::gather(&noted, &alerts, moments, said, now);
    let done = |end: End, say: String, read: Read| Review {
        at: now,
        end,
        say,
        read,
        suggestions: Vec::new(),
        seen: false,
    };
    let items = match week {
        Week::TooLittle => return done(End::TooLittle, String::new(), read),
        Week::Quiet => return done(End::Quiet, String::new(), read),
        Week::Full(items) => items,
    };
    let picked = split(&kept.settings.projects, known).0;
    let files = match kept.settings.talk && !picked.is_empty() {
        true => instruct::files(&picked, home),
        false => Vec::new(),
    };
    let again = |s: &store::Suggestion, then| check::worse_since(&at.metrics, s, then, now);
    let own = read.messages + read.moments > 0 || !files.is_empty();
    let got = ask(answer::prompt(&items, &files, kept))
        .and_then(|reply| answer::read(&reply, &items, &files, &noted, kept, &again, now));
    match got {
        Ok((mut suggestions, say)) => Review {
            suggestions: {
                suggestions.iter_mut().for_each(|s| s.own = own);
                suggestions
            },
            ..done(End::Read, say, read)
        },
        Err(e) => done(End::Failed, e, read),
    }
}

/// `began`: when this process started to look.
fn once(at: &Place, began: i64) -> Result<(), String> {
    let now = metrics::now_ms();
    let (on, hub) = outcomes::settings(&crate::settings::read_desktop_prefs());
    if let Some(hub) = hub.as_ref().filter(|_| on) {
        static SENT: AtomicI64 = AtomicI64::new(0);
        if now - SENT.load(Ordering::Relaxed) >= SEND_MS {
            SENT.store(now, Ordering::Relaxed);
            moments::send(hub, now)?;
        }
    }
    let kept = store::read(&at.dir)?;
    if !kept.settings.on {
        return Ok(());
    }
    // Its numbers are kept here, or on the machine they're sent to: that one
    // does it.
    if !on || hub.is_some() {
        if kept.asked {
            store::change(&at.dir, |k| k.asked = false)?;
        }
        return Ok(());
    }
    check::run(at, &kept, now)?;
    if !due(&kept, Local::now()) {
        return Ok(());
    }
    let known = outcomes::projects();
    if kept.settings.talk && known.is_empty() && now - began < WAIT_MS {
        // nebula hasn't said yet which projects there are.
        return Ok(());
    }
    store::change(&at.dir, |k| k.started = Some(now))?;
    let done = review(
        at,
        &kept,
        &moments::all(&kept),
        &said(&kept.settings, &known, &outcomes::sends(), |dirs, but| {
            crate::convo_search::typed_in(dirs, but, (now - WEEK) / 1_000)
        }),
        dirs::home_dir().as_deref(),
        &known,
        now,
        |prompt| crate::suggest::ask_claude(prompt, TIMEOUT),
    );
    store::change(&at.dir, |k| {
        // Turned off or narrowed meanwhile, nothing of the week is kept.
        let read = &kept.settings;
        let mine = |p: &String| k.settings.projects.contains(p);
        let wider = read.talk && !(k.settings.talk && read.projects.iter().all(mine));
        if k.settings.on && !wider {
            k.add(done);
        } else {
            (k.asked, k.started) = (false, None);
        }
    })
}

/// Look every minute for as long as the process runs.
pub async fn run(role: Role) {
    let Ok(at) = Place::here() else { return };
    let key = lease::daemon_key(&PathBuf::from("week"));
    let mut held = Lease::named(&at.dir, "week", &key, role);
    let began = metrics::now_ms();
    let mut every = tokio::time::interval(EVERY);
    every.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        every.tick().await;
        if !held.tick(metrics::now_ms()) {
            continue;
        }
        let at = at.clone();
        // Its lease is kept meanwhile: the lock is this process's.
        match tokio::task::spawn_blocking(move || once(&at, began)).await {
            Ok(Err(e)) => eprintln!("weekly review: {e}"),
            Err(e) => eprintln!("weekly review: {e}"),
            Ok(Ok(())) => {}
        }
    }
}
