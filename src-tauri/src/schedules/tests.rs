use super::next::{last_at_or_before, next_after, step, thread_name, Schedule, Step, HOUR};
use super::run::{self, claim, Claim, Launcher, Project};
use super::store::{self, Place, Store, Task};
use super::{save, Draft, LEASE};
use crate::health::lease::{Lease, Role};
use chrono::{
    Datelike, Duration, FixedOffset, MappedLocalTime, NaiveDate, NaiveDateTime, TimeZone, Utc,
};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

fn utc(y: i32, mo: u32, d: u32, h: u32, mi: u32) -> i64 {
    Utc.with_ymd_and_hms(y, mo, d, h, mi, 0)
        .unwrap()
        .timestamp_millis()
}

fn temp(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "observatory-schedules-{name}-{}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// New York's rules, as a zone of its own: daylight time from the second
/// Sunday in March at 2:00 to the first Sunday in November at 2:00.
#[derive(Clone, Copy, Debug)]
struct NewYork;

fn nth_sunday(year: i32, month: u32, n: u32) -> NaiveDate {
    let first = NaiveDate::from_ymd_opt(year, month, 1).unwrap();
    let to_sunday = (7 - first.weekday().num_days_from_sunday()) % 7;
    first + Duration::days((to_sunday + 7 * (n - 1)) as i64)
}

fn ny_offset(utc: &NaiveDateTime) -> FixedOffset {
    let starts = nth_sunday(utc.year(), 3, 2).and_hms_opt(7, 0, 0).unwrap();
    let ends = nth_sunday(utc.year(), 11, 1).and_hms_opt(6, 0, 0).unwrap();
    let hours = if *utc >= starts && *utc < ends {
        -4
    } else {
        -5
    };
    FixedOffset::east_opt(hours * 3600).unwrap()
}

impl TimeZone for NewYork {
    type Offset = FixedOffset;
    fn from_offset(_: &FixedOffset) -> NewYork {
        NewYork
    }
    fn offset_from_local_date(&self, local: &NaiveDate) -> MappedLocalTime<FixedOffset> {
        self.offset_from_local_datetime(&local.and_hms_opt(12, 0, 0).unwrap())
    }
    fn offset_from_local_datetime(&self, local: &NaiveDateTime) -> MappedLocalTime<FixedOffset> {
        // The offsets under which this wall time is real, earliest instant first.
        let fits: Vec<FixedOffset> = [-4, -5]
            .iter()
            .map(|h| FixedOffset::east_opt(h * 3600).unwrap())
            .filter(|o| ny_offset(&(*local - Duration::seconds(o.local_minus_utc() as i64))) == *o)
            .collect();
        match fits[..] {
            [] => MappedLocalTime::None,
            [one] => MappedLocalTime::Single(one),
            [a, b, ..] => MappedLocalTime::Ambiguous(a, b),
        }
    }
    fn offset_from_utc_date(&self, utc: &NaiveDate) -> FixedOffset {
        ny_offset(&utc.and_hms_opt(0, 0, 0).unwrap())
    }
    fn offset_from_utc_datetime(&self, utc: &NaiveDateTime) -> FixedOffset {
        ny_offset(utc)
    }
}

// ---- when the next run is ----

#[test]
fn every_day_at_rolls_over_midnight_to_the_next_day() {
    let s = Schedule::Daily {
        hour: 0,
        minute: 30,
    };
    assert_eq!(
        next_after(&s, &Utc, utc(2026, 12, 13, 23, 50)),
        Some(utc(2026, 12, 14, 0, 30))
    );
    assert_eq!(
        next_after(&s, &Utc, utc(2026, 12, 13, 0, 10)),
        Some(utc(2026, 12, 13, 0, 30))
    );
    // Strictly after: the run at 0:30 is followed by tomorrow's.
    assert_eq!(
        next_after(&s, &Utc, utc(2026, 12, 13, 0, 30)),
        Some(utc(2026, 12, 14, 0, 30))
    );
    // On the last day of the year.
    assert_eq!(
        next_after(&s, &Utc, utc(2026, 12, 31, 23, 59)),
        Some(utc(2027, 1, 1, 0, 30))
    );
}

#[test]
fn a_weekday_rule_skips_the_weekend() {
    let s = Schedule::Weekdays { hour: 9, minute: 0 };
    // Friday the 11th after 9: Monday the 14th.
    assert_eq!(
        next_after(&s, &Utc, utc(2026, 12, 11, 10, 0)),
        Some(utc(2026, 12, 14, 9, 0))
    );
    // Saturday and Sunday: Monday too.
    assert_eq!(
        next_after(&s, &Utc, utc(2026, 12, 12, 8, 0)),
        Some(utc(2026, 12, 14, 9, 0))
    );
    assert_eq!(
        next_after(&s, &Utc, utc(2026, 12, 13, 23, 0)),
        Some(utc(2026, 12, 14, 9, 0))
    );
    // Friday before 9: that day.
    assert_eq!(
        next_after(&s, &Utc, utc(2026, 12, 11, 8, 59)),
        Some(utc(2026, 12, 11, 9, 0))
    );
    // The last one on a Monday morning was Friday's.
    assert_eq!(
        last_at_or_before(&s, &Utc, utc(2026, 12, 14, 8, 0)),
        Some(utc(2026, 12, 11, 9, 0))
    );
}

#[test]
fn weekly_runs_on_its_day_and_then_a_week_on() {
    let monday = Schedule::Weekly {
        day: 1,
        hour: 9,
        minute: 15,
    };
    assert_eq!(
        next_after(&monday, &Utc, utc(2026, 12, 13, 12, 0)),
        Some(utc(2026, 12, 14, 9, 15))
    );
    assert_eq!(
        next_after(&monday, &Utc, utc(2026, 12, 14, 9, 15)),
        Some(utc(2026, 12, 21, 9, 15))
    );
    let sunday = Schedule::Weekly {
        day: 0,
        hour: 18,
        minute: 0,
    };
    assert_eq!(
        next_after(&sunday, &Utc, utc(2026, 12, 14, 0, 0)),
        Some(utc(2026, 12, 20, 18, 0))
    );
}

#[test]
fn every_n_hours_counts_from_its_start_in_real_hours() {
    let from = utc(2026, 12, 13, 9, 0);
    let s = Schedule::Hours { every: 3, from };
    assert_eq!(next_after(&s, &Utc, from - 1), Some(from));
    assert_eq!(next_after(&s, &Utc, from), Some(from + 3 * HOUR));
    assert_eq!(
        next_after(&s, &Utc, utc(2026, 12, 14, 1, 0)),
        Some(utc(2026, 12, 14, 3, 0))
    );
    // Across the autumn change it stays three hours apart, so the wall
    // clock reads 0:00, 2:00 (the second 1:00 was an hour), 5:00.
    let from = utc(2026, 11, 1, 4, 0); // midnight in New York, daylight time
    let s = Schedule::Hours { every: 3, from };
    let second = next_after(&s, &NewYork, from).unwrap();
    assert_eq!(second, utc(2026, 11, 1, 7, 0));
    let wall = chrono::DateTime::from_timestamp_millis(second)
        .unwrap()
        .with_timezone(&NewYork);
    assert_eq!(wall.format("%H:%M").to_string(), "02:00");
}

#[test]
fn a_time_of_day_is_the_machines_own_wherever_it_is() {
    let s = Schedule::Daily { hour: 9, minute: 0 };
    let kolkata = FixedOffset::east_opt(5 * 3600 + 1800).unwrap();
    assert_eq!(
        next_after(&s, &kolkata, utc(2026, 12, 13, 0, 0)),
        Some(utc(2026, 12, 13, 3, 30))
    );
    // Late on the 13th in UTC is already the 14th in Kolkata, after 9.
    assert_eq!(
        next_after(&s, &kolkata, utc(2026, 12, 13, 22, 0)),
        Some(utc(2026, 12, 14, 3, 30))
    );
    // New York: five hours behind in December, four in July.
    assert_eq!(
        next_after(&s, &NewYork, utc(2026, 12, 13, 0, 0)),
        Some(utc(2026, 12, 13, 14, 0))
    );
    assert_eq!(
        next_after(&s, &NewYork, utc(2026, 7, 1, 0, 0)),
        Some(utc(2026, 7, 1, 13, 0))
    );
    // Evening in New York is the next day in UTC: still that evening's run.
    let late = Schedule::Daily {
        hour: 22,
        minute: 0,
    };
    assert_eq!(
        next_after(&late, &NewYork, utc(2026, 12, 13, 12, 0)),
        Some(utc(2026, 12, 14, 3, 0))
    );
}

#[test]
fn across_daylight_saving_a_skipped_time_runs_after_the_gap_and_a_doubled_one_runs_once() {
    // March 8th: 2:00 to 2:59 never happens. 2:30 runs at 3:30 daylight time.
    let s = Schedule::Daily {
        hour: 2,
        minute: 30,
    };
    assert_eq!(
        next_after(&s, &NewYork, utc(2026, 3, 8, 5, 0)),
        Some(utc(2026, 3, 8, 7, 30))
    );
    // The day after, 2:30 is 2:30 again, now an hour less behind UTC.
    assert_eq!(
        next_after(&s, &NewYork, utc(2026, 3, 8, 7, 30)),
        Some(utc(2026, 3, 9, 6, 30))
    );
    // November 1st: 1:00 to 1:59 happens twice. 1:30 runs the first time,
    // and the next is the 2nd's, not the repeat an hour later.
    let s = Schedule::Daily {
        hour: 1,
        minute: 30,
    };
    let first = next_after(&s, &NewYork, utc(2026, 11, 1, 4, 0)).unwrap();
    assert_eq!(first, utc(2026, 11, 1, 5, 30));
    assert_eq!(
        next_after(&s, &NewYork, first),
        Some(utc(2026, 11, 2, 6, 30))
    );
    // A weekday rule keeps its wall time across the change.
    let s = Schedule::Weekdays { hour: 9, minute: 0 };
    assert_eq!(
        next_after(&s, &NewYork, utc(2026, 3, 6, 15, 0)),
        Some(utc(2026, 3, 9, 13, 0))
    );
}

#[test]
fn a_run_missed_within_12_hours_runs_once_and_an_older_one_is_logged_missed() {
    let s = Schedule::Daily { hour: 9, minute: 0 };
    let due = utc(2026, 12, 13, 9, 0);
    assert_eq!(step(&s, &Utc, due, due - 1), Step::Wait);
    assert_eq!(
        step(&s, &Utc, due, utc(2026, 12, 13, 20, 59)),
        Step::Run {
            due,
            next: utc(2026, 12, 14, 9, 0),
            passed: 0
        }
    );
    // Twelve hours to the minute is still in time; a minute more isn't.
    assert_eq!(
        step(&s, &Utc, due, due + 12 * HOUR),
        Step::Run {
            due,
            next: utc(2026, 12, 14, 9, 0),
            passed: 0
        }
    );
    assert_eq!(
        step(&s, &Utc, due, due + 12 * HOUR + 60_000),
        Step::Missed {
            due,
            next: utc(2026, 12, 14, 9, 0),
            passed: 0
        }
    );
    // Away three days: the latest within 12 hours runs, once; three went by.
    assert_eq!(
        step(&s, &Utc, due, utc(2026, 12, 16, 10, 0)),
        Step::Run {
            due: utc(2026, 12, 16, 9, 0),
            next: utc(2026, 12, 17, 9, 0),
            passed: 3
        }
    );
    // Hourly, six hours down: one run, for the latest hour.
    let from = utc(2026, 12, 13, 0, 0);
    let hourly = Schedule::Hours { every: 1, from };
    assert_eq!(
        step(&hourly, &Utc, from, from + 6 * HOUR + 60_000),
        Step::Run {
            due: from + 6 * HOUR,
            next: from + 7 * HOUR,
            passed: 6
        }
    );
}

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

#[test]
fn a_runs_thread_is_named_for_the_task_and_its_day() {
    let s = Schedule::Daily { hour: 9, minute: 0 };
    assert_eq!(
        thread_name("Nightly triage", &s, &NewYork, utc(2026, 12, 13, 14, 0)),
        "Nightly triage · Dec 13"
    );
    let h = Schedule::Hours { every: 2, from: 0 };
    assert_eq!(
        thread_name("Check CI", &h, &Utc, utc(2026, 12, 13, 14, 0)),
        "Check CI · Dec 13 14:00"
    );
    assert_eq!(
        run::slug("Nightly triage: the backlog!"),
        "nightly-triage-the-backlog"
    );
    assert_eq!(run::slug("!!!"), "task");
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

#[test]
fn the_forms_weekly_schedule_counts_days_from_sunday() {
    // The form sends 0 for Sunday, as JavaScript's getDay does.
    let s: Schedule =
        serde_json::from_str(r#"{"kind":"weekly","day":0,"hour":8,"minute":0}"#).unwrap();
    assert_eq!(
        next_after(&s, &Utc, utc(2026, 12, 12, 9, 0)),
        Some(utc(2026, 12, 13, 8, 0))
    );
}
