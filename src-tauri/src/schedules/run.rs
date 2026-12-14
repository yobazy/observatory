//! A scheduled task's run (S93), from its claim to its thread. The holder of
//! the lease claims what's due under the file's lock, moving each task's
//! next run on as it does, so a run is claimed once however many processes
//! look. Then, outside the lock: the Only if check, the checkout the task
//! names, and the thread, through a `Launcher` (the daemon in the app and
//! the serve, a stand-in in the tests). How it went is written back last.

use super::next::{self, Step};
use super::store::{self, Place, Run, Store, Task};
use crate::health::lease::Lease;
use chrono::TimeZone;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// A run still "starting" after this long was cut off (its process went).
const STARTING_MS: i64 = 10 * 60_000;
/// How long Only if may take.
pub const CHECK_TIMEOUT: Duration = Duration::from_secs(120);

/// A run claimed under the lock, to start outside it.
#[derive(Clone, Debug)]
pub struct Claim {
    pub task: Task,
    /// The claim's time: the run's key in `task.runs`.
    pub at: i64,
    pub due: i64,
}

fn run(due: i64, at: i64, outcome: &str, why: Option<String>, now: bool) -> Run {
    Run {
        due,
        at,
        outcome: outcome.into(),
        why,
        agent: None,
        thread: None,
        now,
    }
}

fn earlier(passed: u32) -> String {
    match passed {
        1 => "1 earlier run".into(),
        n => format!("{n} earlier runs"),
    }
}

/// Claim what's due at `now`: each task's next run moved on, what was missed
/// logged, and the runs to start answered. Call it under the file's lock.
pub fn claim<Tz: TimeZone>(store: &mut Store, tz: &Tz, now: i64) -> Vec<Claim> {
    let mut claims = Vec::new();
    for t in &mut store.tasks {
        for r in t.runs.iter_mut() {
            if r.outcome == "starting" && now - r.at > STARTING_MS {
                r.outcome = "failed".into();
                r.why = Some("It stopped before its thread started.".into());
            }
        }
        let mut due = None;
        if t.enabled {
            match t.next_run {
                None => t.next_run = next::next_after(&t.schedule, tz, now),
                Some(at) => match next::step(&t.schedule, tz, at, now) {
                    Step::Wait => {}
                    Step::Run {
                        due: d,
                        next,
                        passed,
                    } => {
                        t.next_run = Some(next);
                        let why =
                            (passed > 0).then(|| format!("{} missed before it", earlier(passed)));
                        t.add_run(run(d, now, "starting", why, false));
                        due = Some(d);
                    }
                    Step::Missed {
                        due: d,
                        next,
                        passed,
                    } => {
                        t.next_run = Some(next);
                        let also = if passed > 0 {
                            format!(" ({} too)", earlier(passed))
                        } else {
                            String::new()
                        };
                        let why = format!(
                            "Nothing was running to start it, and it's over 12 hours late{also}."
                        );
                        t.add_run(run(d, now, "missed", Some(why), false));
                    }
                },
            }
        }
        // Run now, paused or not; once, if it was due anyway.
        if let Some(asked) = t.run_now.take() {
            if due.is_none() {
                t.add_run(run(asked, now, "starting", None, true));
                due = Some(asked);
            }
        }
        if let Some(due) = due {
            claims.push(Claim {
                task: t.clone(),
                at: now,
                due,
            });
        }
    }
    claims
}

/// A project as a run needs it: its id, and its main checkout's.
#[derive(Clone, Debug)]
pub struct Project {
    pub id: String,
    pub path: PathBuf,
    pub main: Option<String>,
}

/// What a run needs of the daemon.
#[allow(async_fn_in_trait)]
pub trait Launcher {
    fn project(&self, repo: &str) -> Option<Project>;
    fn worktree_exists(&self, id: &str) -> bool;
    /// A new worktree on `branch`: its id.
    async fn create_worktree(
        &self,
        project: &Project,
        branch: &str,
        kind: &str,
    ) -> Result<String, String>;
    /// The thread: its id.
    async fn create_agent(
        &self,
        worktree: &str,
        name: &str,
        kind: &str,
        prompt: &str,
    ) -> Result<String, String>;
    /// Only if: true to run, false when it said no.
    async fn check(&self, dir: &Path, command: &str) -> Result<bool, String>;
}

/// How a run went.
#[derive(Clone, Debug, PartialEq)]
pub struct Outcome {
    pub outcome: &'static str,
    pub why: Option<String>,
    pub agent: Option<String>,
    pub thread: Option<String>,
    /// A `Reuse` task's worktree, once made.
    pub worktree: Option<String>,
}

impl Outcome {
    fn not(outcome: &'static str, why: impl Into<String>) -> Outcome {
        Outcome {
            outcome,
            why: Some(why.into()),
            agent: None,
            thread: None,
            worktree: None,
        }
    }
}

/// A branch name's part from the task's name: `nightly-triage`.
pub fn slug(name: &str) -> String {
    let mut s = String::new();
    for c in name.to_lowercase().chars() {
        if c.is_ascii_alphanumeric() {
            s.push(c);
        } else if !s.ends_with('-') && !s.is_empty() {
            s.push('-');
        }
    }
    let s: String = s.trim_end_matches('-').chars().take(40).collect();
    let s = s.trim_end_matches('-').to_string();
    if s.is_empty() {
        "task".into()
    } else {
        s
    }
}

/// The branch a run's worktree gets: one per run for `New`, named for its
/// time (to the second for Run now, which can come twice in a minute); one
/// for good for `Reuse`.
pub fn branch<Tz: TimeZone>(t: &Task, tz: &Tz, due: i64) -> String {
    let base = format!("auto/{}", slug(&t.name));
    match (t.place, chrono::DateTime::from_timestamp_millis(due)) {
        (Place::New, Some(at)) => {
            let shape = if due % 60_000 == 0 {
                "%Y%m%d-%H%M"
            } else {
                "%Y%m%d-%H%M%S"
            };
            let at = at.with_timezone(tz).naive_local();
            format!("{base}-{}", at.format(shape))
        }
        _ => base,
    }
}

/// Start a claimed run: Only if, the checkout, the thread.
pub async fn start<L: Launcher, Tz: TimeZone>(l: &L, c: &Claim, tz: &Tz) -> Outcome
where
    Tz::Offset: std::fmt::Display,
{
    let t = &c.task;
    let Some(project) = l.project(&t.repo) else {
        return Outcome::not(
            "failed",
            format!("{} isn't a project in nebula now.", t.repo),
        );
    };
    if let Some(cmd) = t
        .only_if
        .as_deref()
        .map(str::trim)
        .filter(|c| !c.is_empty())
    {
        match l.check(&project.path, cmd).await {
            Ok(true) => {}
            Ok(false) => return Outcome::not("skipped", "check said no"),
            Err(e) => return Outcome::not("skipped", format!("check couldn't run: {e}")),
        }
    }
    let mut made = None;
    let worktree = match t.place {
        Place::Main => match &project.main {
            Some(w) => w.clone(),
            None => return Outcome::not("failed", "The project has no main checkout."),
        },
        Place::Reuse if t.worktree.as_deref().is_some_and(|w| l.worktree_exists(w)) => {
            t.worktree.clone().unwrap_or_default()
        }
        Place::New | Place::Reuse => {
            match l
                .create_worktree(&project, &branch(t, tz, c.due), &t.agent)
                .await
            {
                Ok(w) => {
                    made = Some(w.clone());
                    w
                }
                Err(e) => {
                    return Outcome::not("failed", format!("Couldn't make its worktree: {e}"))
                }
            }
        }
    };
    let name = next::thread_name(&t.name, &t.schedule, tz, c.due);
    match l.create_agent(&worktree, &name, &t.agent, &t.prompt).await {
        Ok(agent) => Outcome {
            outcome: "started",
            why: None,
            agent: Some(agent),
            thread: Some(name),
            worktree: if t.place == Place::Reuse {
                Some(worktree)
            } else {
                made
            },
        },
        Err(e) => Outcome {
            worktree: if t.place == Place::Reuse { made } else { None },
            ..Outcome::not("failed", format!("Couldn't start its thread: {e}"))
        },
    }
}

/// Write how a run went back into its record.
pub fn record(store: &mut Store, c: &Claim, o: &Outcome) {
    let Some(t) = store.task_mut(&c.task.id) else {
        return;
    };
    if t.place == Place::Reuse && o.worktree.is_some() {
        t.worktree = o.worktree.clone();
    }
    if let Some(r) = t.run_mut(c.at) {
        r.outcome = o.outcome.into();
        r.why = match (&o.why, &r.why) {
            (Some(w), _) => Some(w.clone()),
            (None, earlier) => earlier.clone(),
        };
        r.agent = o.agent.clone();
        r.thread = o.thread.clone();
    }
}

/// One tick of the machine's scheduler: claim and start what's due, while
/// this process holds the lease. Answers the runs it started (or tried to).
pub async fn tick<L: Launcher, Tz: TimeZone>(
    path: &Path,
    lease: &mut Lease,
    l: &L,
    tz: &Tz,
    now: i64,
) -> Result<Vec<Outcome>, String>
where
    Tz::Offset: std::fmt::Display,
{
    if !lease.tick(now) {
        return Ok(Vec::new());
    }
    let (_, claims) = store::change(path, |s| claim(s, tz, now))?;
    let mut out = Vec::new();
    for c in claims {
        let o = start(l, &c, tz).await;
        store::change(path, |s| record(s, &c, &o))?;
        out.push(o);
    }
    Ok(out)
}

/// Only if, for real: `command` through `sh -c` in `dir`, with the PATH a
/// login shell has, its output dropped. Whether it exited 0.
pub fn only_if(dir: &Path, command: &str, path: &str, timeout: Duration) -> Result<bool, String> {
    let mut child = Command::new("/bin/sh")
        .args(["-c", command])
        .current_dir(dir)
        .env("PATH", path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("couldn't start it: {e}"))?;
    let until = Instant::now() + timeout;
    loop {
        match child.try_wait().map_err(|e| e.to_string())? {
            Some(status) => return Ok(status.success()),
            None if Instant::now() >= until => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("it took over {}s", timeout.as_secs()));
            }
            None => std::thread::sleep(Duration::from_millis(50)),
        }
    }
}
