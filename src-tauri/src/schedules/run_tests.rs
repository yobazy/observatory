//! A run (run.rs) and a save (mod.rs): what's claimed, where the thread
//! starts, Only if, and two processes on one machine.

use super::next::{Schedule, HOUR};
use super::run::{self, claim, Claim, Launcher, Project};
use super::store::{self, Place, Store, Task};
use super::tests::{temp, utc, NewYork};
use super::{save, Draft, LEASE};
use crate::health::lease::{Lease, Role};
use chrono::Utc;
use std::path::Path;
use std::sync::Mutex;

fn task(id: &str, schedule: Schedule, place: Place) -> Task {
    Task {
        id: id.into(),
        name: "Nightly triage".into(),
        prompt: "Triage the new issues".into(),
        repo: "/repos/plantwise".into(),
        agent: "claude".into(),
        schedule,
        place,
        only_if: None,
        enabled: true,
        next_run: None,
        run_now: None,
        worktree: None,
        runs: Vec::new(),
        created_at: 0,
        updated_at: 0,
    }
}

#[test]
fn a_due_run_is_claimed_once_and_an_old_one_is_logged_without_running() {
    let due = utc(2026, 12, 13, 9, 0);
    let mut t = task("a", Schedule::Daily { hour: 9, minute: 0 }, Place::Main);
    t.next_run = Some(due);
    let mut old = task("b", Schedule::Daily { hour: 9, minute: 0 }, Place::Main);
    old.next_run = Some(due);
    let mut s = Store {
        tasks: vec![t, old],
    };
    let now = due + 2 * HOUR;
    let claims = claim(&mut s, &Utc, now);
    assert_eq!(claims.len(), 2);
    assert_eq!(s.tasks[0].next_run, Some(utc(2026, 12, 14, 9, 0)));
    assert_eq!(s.tasks[0].runs[0].outcome, "starting");
    assert_eq!(s.tasks[0].runs[0].due, due);
    // A second look at the same time finds nothing: it was claimed.
    assert!(claim(&mut s, &Utc, now).is_empty());

    // The machine was off all day: tomorrow's 9:00 is 14 hours gone.
    let late = utc(2026, 12, 14, 23, 0);
    let mut s = Store {
        tasks: vec![s.tasks[1].clone()],
    };
    assert!(claim(&mut s, &Utc, late).is_empty());
    let run = s.tasks[0].runs.last().unwrap();
    assert_eq!(run.outcome, "missed");
    assert_eq!(run.due, utc(2026, 12, 14, 9, 0));
    assert_eq!(
        run.why.as_deref(),
        Some("Nothing was running to start it, and it's over 12 hours late.")
    );
    assert_eq!(s.tasks[0].next_run, Some(utc(2026, 12, 15, 9, 0)));
}

#[test]
fn a_paused_task_doesnt_run_but_run_now_does_once() {
    let due = utc(2026, 12, 13, 9, 0);
    let mut t = task("a", Schedule::Daily { hour: 9, minute: 0 }, Place::Main);
    t.enabled = false;
    t.next_run = None;
    let mut s = Store { tasks: vec![t] };
    assert!(claim(&mut s, &Utc, due + HOUR).is_empty());
    assert!(s.tasks[0].runs.is_empty());
    s.tasks[0].run_now = Some(due + HOUR);
    let c = claim(&mut s, &Utc, due + HOUR + 5_000);
    assert_eq!(c.len(), 1);
    assert!(s.tasks[0].runs[0].now);
    assert_eq!(s.tasks[0].run_now, None);
    assert!(claim(&mut s, &Utc, due + HOUR + 10_000).is_empty());
}

#[test]
fn a_save_checks_the_draft_and_an_edit_keeps_its_runs() {
    let now = utc(2026, 12, 13, 12, 0);
    let draft = |id: Option<String>, schedule: Schedule| Draft {
        id,
        name: " Weekly bump ".into(),
        prompt: "Bump the dependencies".into(),
        repo: "/repos/blog".into(),
        agent: "codex".into(),
        schedule,
        place: Place::Reuse,
        only_if: Some("  ".into()),
        enabled: true,
    };
    let mut s = Store::default();
    let t = save(
        &mut s,
        draft(None, Schedule::Daily { hour: 9, minute: 0 }),
        &Utc,
        now,
    )
    .unwrap();
    assert_eq!(t.name, "Weekly bump");
    assert_eq!(t.only_if, None);
    assert_eq!(t.next_run, Some(utc(2026, 12, 14, 9, 0)));
    s.tasks[0].runs.push(store::Run {
        due: 1,
        at: 1,
        outcome: "started".into(),
        why: None,
        agent: Some("a1".into()),
        thread: None,
        now: false,
    });
    s.tasks[0].worktree = Some("w1".into());
    let weekly = Schedule::Weekly {
        day: 5,
        hour: 17,
        minute: 0,
    };
    let edited = save(&mut s, draft(Some(t.id.clone()), weekly), &Utc, now).unwrap();
    assert_eq!(s.tasks.len(), 1);
    assert_eq!(edited.runs.len(), 1);
    assert_eq!(edited.worktree.as_deref(), Some("w1"));
    assert_eq!(edited.next_run, Some(utc(2026, 12, 18, 17, 0)));
    let mut bad = draft(
        None,
        Schedule::Daily {
            hour: 24,
            minute: 0,
        },
    );
    assert_eq!(
        save(&mut s, bad.clone(), &Utc, now).unwrap_err(),
        "24:00 isn't a time of day."
    );
    bad.schedule = Schedule::Daily { hour: 9, minute: 0 };
    bad.agent = "custom".into();
    assert!(save(&mut s, bad, &Utc, now).is_err());
}

// ---- a run ----

/// The daemon, as far as a run goes: what it was asked, in order.
struct Fake {
    project: Option<Project>,
    worktrees: Mutex<Vec<String>>,
    calls: Mutex<Vec<String>>,
}

impl Fake {
    fn new(path: &Path) -> Fake {
        Fake {
            project: Some(Project {
                id: "p1".into(),
                path: path.to_path_buf(),
                main: Some("main-wt".into()),
            }),
            worktrees: Mutex::new(vec!["main-wt".into()]),
            calls: Mutex::new(Vec::new()),
        }
    }
    fn calls(&self) -> Vec<String> {
        self.calls.lock().unwrap().clone()
    }
}

impl Launcher for Fake {
    fn project(&self, repo: &str) -> Option<Project> {
        self.project.clone().filter(|_| repo == "/repos/plantwise")
    }
    fn worktree_exists(&self, id: &str) -> bool {
        self.worktrees.lock().unwrap().iter().any(|w| w == id)
    }
    async fn create_worktree(
        &self,
        p: &Project,
        branch: &str,
        kind: &str,
    ) -> Result<String, String> {
        let id = format!("wt{}", self.worktrees.lock().unwrap().len());
        self.calls
            .lock()
            .unwrap()
            .push(format!("worktree {} {branch} for {kind} -> {id}", p.id));
        self.worktrees.lock().unwrap().push(id.clone());
        Ok(id)
    }
    async fn create_agent(
        &self,
        wt: &str,
        name: &str,
        kind: &str,
        prompt: &str,
    ) -> Result<String, String> {
        let n = self.calls.lock().unwrap().len();
        self.calls
            .lock()
            .unwrap()
            .push(format!("agent {kind} in {wt}: {name} / {prompt}"));
        Ok(format!("agent{n}"))
    }
    async fn check(&self, dir: &Path, command: &str) -> Result<bool, String> {
        let path = std::env::var("PATH").unwrap_or_default();
        run::only_if(dir, command, &path, std::time::Duration::from_secs(10))
    }
}

fn claim_of(t: Task, due: i64) -> Claim {
    Claim {
        task: t,
        at: due,
        due,
    }
}

#[tokio::test]
async fn only_ifs_exit_in_the_project_decides_the_run() {
    let dir = temp("only-if");
    std::fs::write(dir.join("ready"), "").unwrap();
    let fake = Fake::new(&dir);
    let due = utc(2026, 12, 13, 14, 0);
    let mut t = task("a", Schedule::Daily { hour: 9, minute: 0 }, Place::Main);

    t.only_if = Some("test -f ready".into());
    let o = run::start(&fake, &claim_of(t.clone(), due), &NewYork).await;
    assert_eq!(o.outcome, "started");
    assert_eq!(o.agent.as_deref(), Some("agent0"));
    assert_eq!(o.thread.as_deref(), Some("Nightly triage · Dec 13"));

    t.only_if = Some("test -f not-there".into());
    let o = run::start(&fake, &claim_of(t.clone(), due), &NewYork).await;
    assert_eq!(
        (o.outcome, o.why.as_deref()),
        ("skipped", Some("check said no"))
    );
    assert_eq!(o.agent, None);

    t.only_if = Some("exit 3".into());
    let o = run::start(&fake, &claim_of(t.clone(), due), &NewYork).await;
    assert_eq!(
        (o.outcome, o.why.as_deref()),
        ("skipped", Some("check said no"))
    );
    // Only the first started a thread.
    assert_eq!(fake.calls().len(), 1);
    let _ = std::fs::remove_dir_all(dir);
}

#[tokio::test]
async fn the_thread_starts_in_the_checkout_the_task_names() {
    let dir = temp("where");
    let fake = Fake::new(&dir);
    let due = utc(2026, 12, 13, 14, 5);
    let daily = Schedule::Daily { hour: 9, minute: 5 };

    // The main checkout: no worktree made.
    let main = task("m", daily.clone(), Place::Main);
    run::start(&fake, &claim_of(main, due), &NewYork).await;
    assert_eq!(
        fake.calls(),
        ["agent claude in main-wt: Nightly triage · Dec 13 / Triage the new issues"]
    );

    // A new worktree each run, on a branch for the run's time.
    let fake = Fake::new(&dir);
    let new = task("n", daily.clone(), Place::New);
    run::start(&fake, &claim_of(new.clone(), due), &NewYork).await;
    run::start(&fake, &claim_of(new.clone(), due + 24 * HOUR), &NewYork).await;
    // Run now, at 9:07:30: to the second, so a second in that minute has its own.
    run::start(&fake, &claim_of(new, due + 150_000), &NewYork).await;
    assert_eq!(
        fake.calls(),
        [
            "worktree p1 auto/nightly-triage-20261213-0905 for claude -> wt1",
            "agent claude in wt1: Nightly triage · Dec 13 / Triage the new issues",
            "worktree p1 auto/nightly-triage-20261214-0905 for claude -> wt2",
            "agent claude in wt2: Nightly triage · Dec 14 / Triage the new issues",
            "worktree p1 auto/nightly-triage-20261213-090730 for claude -> wt3",
            "agent claude in wt3: Nightly triage · Dec 13 / Triage the new issues",
        ]
    );

    // One worktree reused: made on the first run, kept in the file, used after.
    let fake = Fake::new(&dir);
    let path = dir.join("schedules.json");
    let reuse = task("r", daily, Place::Reuse);
    store::change(&path, |s| s.tasks.push(reuse.clone())).unwrap();
    for at in [due, due + 24 * HOUR] {
        let (s, _) = store::change(&path, |_| ()).unwrap();
        let c = claim_of(s.tasks[0].clone(), at);
        let o = run::start(&fake, &c, &NewYork).await;
        store::change(&path, |s| {
            s.tasks[0].runs.push(store::Run {
                due: at,
                at,
                outcome: "starting".into(),
                why: None,
                agent: None,
                thread: None,
                now: false,
            });
            run::record(s, &c, &o);
        })
        .unwrap();
    }
    assert_eq!(
        fake.calls(),
        [
            "worktree p1 auto/nightly-triage for claude -> wt1",
            "agent claude in wt1: Nightly triage · Dec 13 / Triage the new issues",
            "agent claude in wt1: Nightly triage · Dec 14 / Triage the new issues",
        ]
    );
    let s = store::read(&path);
    assert_eq!(s.tasks[0].worktree.as_deref(), Some("wt1"));
    assert_eq!(s.tasks[0].runs[1].agent.as_deref(), Some("agent2"));
    assert_eq!(s.tasks[0].runs[1].outcome, "started");

    // A project nebula doesn't have: failed, saying why.
    let mut gone = task("g", Schedule::Daily { hour: 9, minute: 0 }, Place::Main);
    gone.repo = "/repos/elsewhere".into();
    let o = run::start(&fake, &claim_of(gone, due), &NewYork).await;
    assert_eq!(o.outcome, "failed");
    assert_eq!(
        o.why.as_deref(),
        Some("/repos/elsewhere isn't a project in nebula now.")
    );
    let _ = std::fs::remove_dir_all(dir);
}

#[tokio::test]
async fn two_processes_on_a_machine_start_a_due_run_once() {
    let dir = temp("two");
    let path = store::path(&dir);
    let due = utc(2026, 12, 13, 14, 0);
    let mut t = task("a", Schedule::Daily { hour: 9, minute: 0 }, Place::Main);
    t.next_run = Some(due);
    store::change(&path, |s| s.tasks.push(t)).unwrap();
    let fake = Fake::new(&dir);
    let mut app = Lease::named(&dir, LEASE, "k", Role::App);
    let mut other = Lease::named(&dir, LEASE, "k", Role::App);
    // Session health's lease is apart: this process holds both.
    let mut health = Lease::new(&dir, "k", Role::App);
    assert!(health.tick(due));

    let now = due + 30_000;
    let first = run::tick(&path, &mut app, &fake, &NewYork, now)
        .await
        .unwrap();
    let second = run::tick(&path, &mut other, &fake, &NewYork, now)
        .await
        .unwrap();
    assert_eq!(first.len(), 1);
    assert!(
        second.is_empty(),
        "the other process doesn't hold the lease"
    );
    // The holder's next look finds it claimed.
    assert!(run::tick(&path, &mut app, &fake, &NewYork, now + 10_000)
        .await
        .unwrap()
        .is_empty());
    // The holder goes; the other takes over, and still doesn't run it again.
    drop(app);
    assert!(run::tick(&path, &mut other, &fake, &NewYork, now + 20_000)
        .await
        .unwrap()
        .is_empty());
    assert_eq!(fake.calls().len(), 1);
    let s = store::read(&path);
    assert_eq!(s.tasks[0].runs.len(), 1);
    assert_eq!(s.tasks[0].runs[0].outcome, "started");
    assert_eq!(s.tasks[0].runs[0].agent.as_deref(), Some("agent0"));
    assert_eq!(s.tasks[0].next_run, Some(utc(2026, 12, 14, 14, 0)));
    let _ = std::fs::remove_dir_all(dir);
}
