//! The assistant's `context.md` (S97): what waits on you across the
//! machines, oldest first, what's ready for you and each machine's top idea,
//! then the projects on each and their other threads by where they stand, so
//! it can answer "what's waiting on me?" from the first lines and start a
//! task in the right project. This machine's from the serve's own daemon
//! connection; the others as the phone or the Mac last told this serve
//! (`assistant_note_machines`, with the words taskStates.ts gives them).
//! Kept under MAX_BYTES: a long list says its first few and how many more.
//! Pure, so the tests hand it machines.

use super::desk::Asked;
use super::plan::{Proj, Thread, Tree, World};
use crate::serve::answer::clip;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;

/// The file stays under this, so reading it is cheap.
pub const MAX_BYTES: usize = 20 * 1024;
/// At most this many projects kept for a machine a phone sends.
pub const MAX_PROJECTS: usize = 200;
/// The most a thread's, branch's or project's name says, and a question.
const MAX_NAME: usize = 80;
const MAX_ASKS: usize = 200;
/// And what one that finished reported.
const MAX_SAID: usize = 240;
const DAY_MS: i64 = 24 * 3_600_000;

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum State {
    Waiting,
    Ready,
    Working,
    Stopped,
    Done,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct ThreadLine {
    pub name: String,
    pub state: State,
    #[serde(default)]
    pub branch: Option<String>,
    /// When it got there (ms); none from an app that doesn't say.
    #[serde(default)]
    pub since: Option<i64>,
    /// What a waiting one asks, when it's known.
    #[serde(default)]
    pub asks: Option<String>,
    /// What one that finished reported, in a sentence, when it's known.
    #[serde(default)]
    pub said: Option<String>,
    /// Its agent id, on this machine: for the morning brief, not the file.
    #[serde(skip)]
    pub agent: Option<String>,
    /// A lead's line, under a name every machine with one shares.
    #[serde(default)]
    pub lead: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Project {
    pub name: String,
    #[serde(default)]
    pub path: String,
    #[serde(default)]
    pub threads: Vec<ThreadLine>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Machine {
    pub name: String,
    /// The machine the assistant runs on.
    #[serde(default)]
    pub here: bool,
    /// When an app last told of it (ms); none for this machine, which is live.
    #[serde(default)]
    pub seen_at: Option<i64>,
    #[serde(default)]
    pub projects: Vec<Project>,
    /// Its best-scored idea on the Matrix, as the apps rank it (S98), for
    /// the morning brief too.
    #[serde(default)]
    pub top: Option<crate::serve::schedule::Top>,
}

/// Where a thread stands, by nebula's status; none for an archived one.
pub fn state_of(status: &str, unseen: bool, archived: bool) -> Option<State> {
    if archived {
        return None;
    }
    Some(match status {
        "needs_feedback" => State::Waiting,
        "running" | "fresh" => State::Working,
        "finished" if unseen => State::Ready,
        "finished" => State::Done,
        _ => State::Stopped,
    })
}

/// A lead's thread: `Lead`, or `Lead <its project>`, in a main checkout. It's
/// its project's chat, not a task (lead.ts's isLeadThread, by its steadiest
/// sign).
fn is_lead(a: &Thread, t: &Tree, p: &Proj) -> bool {
    leads_name(&a.name, t.is_main, &p.name)
}

/// The same, by a thread's name and where it is.
pub fn leads_name(thread: &str, in_main: bool, project: &str) -> bool {
    let one = |s: &str| {
        let words: Vec<&str> = s.split_whitespace().collect();
        words.join(" ").to_lowercase()
    };
    let name = one(thread);
    in_main && (name == "lead" || name == one(&format!("Lead {project}")))
}

/// A thread with where it is.
type Placed<'a> = (&'a Proj, &'a Tree, &'a Thread);

/// The threads that aren't archived or the assistant's own.
fn placed<'a>(w: &'a World, folder: &Path) -> Vec<Placed<'a>> {
    let mine = super::plan::project_of(w, folder).map(|p| p.id.as_str());
    w.threads
        .iter()
        .filter(|a| !a.archived)
        .filter_map(|a| {
            let t = w.worktrees.iter().find(|t| t.id == a.worktree_id)?;
            let p = w.projects.iter().find(|p| p.id == t.project_id)?;
            (Some(p.id.as_str()) != mine).then_some((p, t, a))
        })
        .collect()
}

/// The threads the file tells of, with where they are: the leads aside.
pub fn listed<'a>(w: &'a World, folder: &Path) -> Vec<Placed<'a>> {
    let mut all = placed(w, folder);
    all.retain(|(p, t, a)| !is_lead(a, t, p));
    all
}

/// The projects' leads: told of only while they need something from you.
pub fn leads<'a>(w: &'a World, folder: &Path) -> Vec<Placed<'a>> {
    let mut all = placed(w, folder);
    all.retain(|(p, t, a)| is_lead(a, t, p));
    all
}

/// What the apps call the lead over every project (leadChat.ts).
pub(super) const TOP_LEAD: &str = "All projects lead";

/// Whether a lead is that one: just "Lead", in whichever project it was
/// started. It has a chat, not a desk, so what it asks is in its last reply,
/// as any thread's is.
pub fn is_top(a: &Thread) -> bool {
    a.name.split_whitespace().count() == 1
}

/// A lead's line in the file: "garden's lead" waiting, on a prompt in its
/// terminal or with what it has open on its desk.
fn lead_line(p: &Proj, a: &Thread, open: Option<&Asked>) -> Option<ThreadLine> {
    let prompt = a.status == "needs_feedback";
    let since = match open {
        Some(o) if !prompt => o.since,
        _ if prompt => a.status_changed_at,
        _ => return None,
    };
    Some(ThreadLine {
        name: if is_top(a) {
            TOP_LEAD.to_string()
        } else {
            format!("{}'s lead", p.name)
        },
        state: State::Waiting,
        branch: None,
        since: Some(since),
        asks: open.map(|o| o.asks.clone()).filter(|q| !q.is_empty()),
        said: None,
        agent: Some(a.id.clone()),
        lead: true,
    })
}

/// This machine, from the daemon's world: every project but the
/// assistant's own, each thread under its state, newest first. `asking`:
/// the finished threads whose last reply asks you something, by id, with the
/// question ("" when it isn't one sentence): they wait on you, read or not.
/// `said`: what each finished one reported. `desks`: what each project's
/// lead has open, by its thread.
pub fn here(
    w: &World,
    name: &str,
    folder: &Path,
    asking: &HashMap<String, String>,
    said: &HashMap<String, String>,
    desks: &HashMap<String, Asked>,
) -> Machine {
    let mine = super::plan::project_of(w, folder).map(|p| p.id.as_str());
    let mut threads = listed(w, folder);
    threads.sort_by_key(|(_, _, a)| std::cmp::Reverse(a.status_changed_at));
    let leads = leads(w, folder);
    let mut projects: Vec<Project> = w
        .projects
        .iter()
        .filter(|p| Some(p.id.as_str()) != mine)
        .map(|p| Project {
            name: p.name.clone(),
            path: p.repo_path.clone(),
            threads: leads
                .iter()
                .filter(|(of, _, _)| of.id == p.id)
                .filter_map(|(_, _, a)| {
                    let said = asking.get(&a.id).filter(|_| a.status == "finished");
                    let said = said.filter(|_| is_top(a)).map(|q| Asked {
                        since: a.status_changed_at,
                        asks: q.clone(),
                    });
                    lead_line(p, a, desks.get(&a.id).or(said.as_ref()))
                })
                .chain(
                    threads
                        .iter()
                        .filter(|(of, _, _)| of.id == p.id)
                        .filter_map(|(_, t, a)| {
                            let asks = asking.get(&a.id).filter(|_| a.status == "finished");
                            let state = match asks {
                                Some(_) => State::Waiting,
                                None => state_of(&a.status, a.unseen, a.archived)?,
                            };
                            Some(ThreadLine {
                                name: a.name.clone(),
                                state,
                                branch: (!t.is_main).then(|| t.branch.clone()),
                                since: Some(a.status_changed_at),
                                asks: asks.filter(|q| !q.is_empty()).cloned(),
                                said: said.get(&a.id).filter(|_| a.status == "finished").cloned(),
                                agent: Some(a.id.clone()),
                                lead: false,
                            })
                        }),
                )
                .collect(),
        })
        .collect();
    projects.sort_by_key(|p| p.name.to_lowercase());
    Machine {
        name: name.to_string(),
        here: true,
        seen_at: None,
        projects,
        top: None,
    }
}

/// One thread at the top of the file, with where it is.
struct Row<'a> {
    machine: &'a str,
    project: &'a str,
    t: &'a ThreadLine,
}

/// How much of each list is written, so the file fits.
#[derive(Clone, Copy)]
struct Cut {
    waiting: usize,
    ready: usize,
    /// Working and stopped threads named per project.
    open: usize,
    done: usize,
    /// Projects written out per machine; the rest are named.
    projects: usize,
    /// Whether what a waiting thread asks is written beside it.
    asks: bool,
}

/// What gives way, in this order: what's done, then what needs nothing from
/// you, then the ready ones, the projects and the questions. What waits on
/// you goes last, and only when all of that wasn't enough (WAITING_SHOWN).
const CUTS: [Cut; 10] = {
    const fn cut(done: usize, open: usize, ready: usize, projects: usize, asks: bool) -> Cut {
        Cut {
            waiting: usize::MAX,
            ready,
            open,
            done,
            projects,
            asks,
        }
    }
    [
        cut(5, 12, 40, usize::MAX, true),
        cut(3, 12, 40, usize::MAX, true),
        cut(1, 12, 40, usize::MAX, true),
        cut(0, 12, 40, usize::MAX, true),
        cut(0, 5, 20, usize::MAX, true),
        cut(0, 1, 10, usize::MAX, true),
        cut(0, 0, 10, 20, true),
        cut(0, 0, 5, 20, false),
        cut(0, 0, 5, 5, false),
        cut(0, 0, 3, 0, false),
    ]
};
const WAITING_SHOWN: [usize; 4] = [usize::MAX, 60, 25, 10];

/// How long ago `since` was at `now`, by the minutes on the clock, so it
/// reads the same all through one minute and the file isn't written again
/// for it.
fn age(since: i64, now: i64) -> String {
    let m = now.div_euclid(60_000) - since.div_euclid(60_000);
    match m {
        ..=0 => "just now".into(),
        1..=59 => format!("{m}m"),
        60..=2879 => format!("{}h", m / 60),
        _ => format!("{}d", m / 1440),
    }
}

/// A thread by its name and branch: "Fix login [fix-login]".
fn named(t: &ThreadLine) -> String {
    let name = clip(&t.name, MAX_NAME);
    match &t.branch {
        Some(b) => format!("{name} [{}]", clip(b, MAX_NAME)),
        None => name,
    }
}

fn names(list: &[&ThreadLine], keep: usize) -> String {
    let shown: Vec<String> = list.iter().take(keep).map(|t| named(t)).collect();
    let more = list.len().saturating_sub(keep);
    match (shown.is_empty(), more) {
        (true, n) => format!("{n}"),
        (false, 0) => shown.join("; "),
        (false, n) => format!("{}; and {n} more", shown.join("; ")),
    }
}

/// "Waiting on me" or "Ready for me", across the machines, a line each.
fn section(out: &mut String, title: &str, rows: &[Row], keep: usize, asks: bool, now: i64) {
    out.push_str(&format!("\n## {title}\n\n"));
    if rows.is_empty() {
        out.push_str("Nothing.\n");
    }
    for r in rows.iter().take(keep) {
        let project = clip(r.project, MAX_NAME);
        out.push_str(&format!("- {} · {project} on {}", named(r.t), r.machine));
        if let Some(at) = r.t.since {
            out.push_str(&format!(" · {}", age(at, now)));
        }
        if let Some(q) = r.t.asks.as_deref().filter(|q| asks && !q.is_empty()) {
            out.push_str(&format!(" · asks: {}", clip(q, MAX_ASKS)));
        }
        out.push('\n');
    }
    let more = rows.len().saturating_sub(keep);
    if more > 0 {
        out.push_str(&format!("- And {more} more.\n"));
    }
}

/// What finished or stopped in the last day, newest first, with what each
/// reported: for "what happened overnight?". One that finished on a question
/// is here too, for what it reported besides.
fn last_day(out: &mut String, machines: &[Machine], keep: usize, words: bool, now: i64) {
    let mut rows: Vec<(i64, Row)> = machines
        .iter()
        .flat_map(|m| m.projects.iter().map(move |p| (m, p)))
        .flat_map(|(m, p)| {
            p.threads.iter().filter_map(move |t| {
                let over = match t.state {
                    State::Ready | State::Done | State::Stopped => true,
                    State::Waiting => t.said.is_some(),
                    State::Working => false,
                };
                let at = t.since.filter(|at| over && now - at < DAY_MS)?;
                Some((
                    at,
                    Row {
                        machine: &m.name,
                        project: &p.name,
                        t,
                    },
                ))
            })
        })
        .collect();
    if rows.is_empty() || keep == 0 {
        return;
    }
    rows.sort_by_key(|(at, _)| std::cmp::Reverse(*at));
    out.push_str("\n## In the last day\n\n");
    for (at, r) in rows.iter().take(keep) {
        let how = match r.t.state {
            State::Stopped => "stopped",
            _ => "finished",
        };
        let when = match age(*at, now) {
            a if a == "just now" => a,
            a => format!("{a} ago"),
        };
        let waits = match r.t.state {
            State::Waiting => ", waiting on me",
            _ => "",
        };
        out.push_str(&format!(
            "- {} · {} on {} · {how} {when}{waits}",
            named(r.t),
            clip(r.project, MAX_NAME),
            r.machine
        ));
        if let Some(s) = r.t.said.as_deref().filter(|_| words) {
            out.push_str(&format!(" · says: {}", clip(s, MAX_SAID)));
        }
        out.push('\n');
    }
    let more = rows.len().saturating_sub(keep);
    if more > 0 {
        out.push_str(&format!("- And {more} more.\n"));
    }
}

/// A project's name, with its folder when another on `m` is called the same.
fn told_apart(m: &Machine, p: &Project) -> String {
    let name = clip(&p.name, MAX_NAME);
    let twins = m.projects.iter().filter(|o| o.name == p.name).count();
    if twins > 1 && !p.path.is_empty() {
        format!("{name} ({})", p.path)
    } else {
        name
    }
}

/// One machine's projects: each with threads to tell of, then the names of
/// the rest.
fn detail(out: &mut String, m: &Machine, cut: &Cut) {
    if m.projects.is_empty() {
        out.push_str("\nNo projects.\n");
    }
    let (mut idle, mut more, mut written) = (Vec::new(), Vec::new(), 0);
    for p in &m.projects {
        let of =
            |s: State| -> Vec<&ThreadLine> { p.threads.iter().filter(|t| t.state == s).collect() };
        let mut lines = String::new();
        let above: Vec<String> = [(State::Waiting, "waiting"), (State::Ready, "ready")]
            .into_iter()
            .filter_map(|(s, word)| {
                let n = of(s).len();
                (n > 0).then(|| format!("{n} {word}"))
            })
            .collect();
        if !above.is_empty() {
            lines.push_str(&format!("- Listed above: {}\n", above.join(", ")));
        }
        for (s, words, keep) in [
            (State::Working, "Working", cut.open),
            (State::Stopped, "Stopped", cut.open),
            (State::Done, "Done lately", cut.done),
        ] {
            let list = of(s);
            if !list.is_empty() && (keep > 0 || s != State::Done) {
                lines.push_str(&format!("- {words}: {}\n", names(&list, keep)));
            }
        }
        if lines.is_empty() {
            idle.push(told_apart(m, p));
        } else if written >= cut.projects {
            more.push(told_apart(m, p));
        } else {
            written += 1;
            out.push_str(&format!("\n### {}", clip(&p.name, MAX_NAME)));
            if !p.path.is_empty() {
                out.push_str(&format!(" ({})", p.path));
            }
            out.push_str(&format!("\n{lines}"));
        }
    }
    if !more.is_empty() {
        out.push_str(&format!("\nMore with threads: {}\n", more.join(", ")));
    }
    if !idle.is_empty() {
        out.push_str(&format!("\nNothing open: {}\n", idle.join(", ")));
    }
}

fn render_with(machines: &[Machine], now: i64, at: &dyn Fn(i64) -> String, cut: &Cut) -> String {
    let home = machines.iter().find(|m| m.here).map(|m| m.name.as_str());
    let mut out = String::from("# What's on my machines\n\n");
    out.push_str(&format!("Observatory refreshed this {}.", at(now)));
    if let Some(h) = home {
        out.push_str(&format!(" You run on {h}: tasks you start go there."));
    }
    out.push('\n');

    let rows = |s: State| -> Vec<Row> {
        machines
            .iter()
            .flat_map(|m| m.projects.iter().map(move |p| (m, p)))
            .flat_map(|(m, p)| {
                let of = p.threads.iter().filter(move |t| t.state == s);
                of.map(move |t| Row {
                    machine: &m.name,
                    project: &p.name,
                    t,
                })
            })
            .collect()
    };
    // One whose sender doesn't say since when goes after those that do.
    let mut waiting = rows(State::Waiting);
    waiting.sort_by_key(|r| (r.t.since.is_none(), r.t.since));
    section(
        &mut out,
        "Waiting on me",
        &waiting,
        cut.waiting,
        cut.asks,
        now,
    );
    let mut ready = rows(State::Ready);
    ready.sort_by_key(|r| std::cmp::Reverse(r.t.since));
    section(&mut out, "Ready for me", &ready, cut.ready, false, now);
    last_day(&mut out, machines, cut.ready, cut.asks, now);
    let tops: Vec<String> = machines
        .iter()
        .filter_map(|m| {
            let t = m.top.as_ref()?;
            let on = t.project.as_deref().map(|p| format!("{p} on "));
            let on = on.unwrap_or_default();
            Some(format!("- {} · {on}{}\n", clip(&t.text, MAX_ASKS), m.name))
        })
        .collect();
    if !tops.is_empty() {
        out.push_str(&format!("\n## Top idea\n\n{}", tops.concat()));
    }

    for m in machines {
        out.push_str(&format!("\n## {}", m.name));
        match (m.here, m.seen_at) {
            (true, _) => out.push_str(" (you run here)"),
            (false, Some(seen)) => out.push_str(&format!(" (last heard from {})", at(seen))),
            (false, None) => {}
        }
        out.push('\n');
        detail(&mut out, m, cut);
    }
    out
}

/// The file, under MAX_BYTES: shortened as CUTS says until it fits. `now` is
/// the time in ms; `at` writes a time.
pub fn render(machines: &[Machine], now: i64, at: &dyn Fn(i64) -> String) -> String {
    let mut text = String::new();
    for waiting in WAITING_SHOWN {
        for cut in CUTS {
            text = render_with(machines, now, at, &Cut { waiting, ..cut });
            if text.len() <= MAX_BYTES {
                return text;
            }
        }
    }
    let mut end = MAX_BYTES;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    text.truncate(end);
    text
}
