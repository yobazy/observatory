//! A failing pipeline's push (S148), on fixed reads and a fixed clock.

use super::*;
use crate::n8n::health::Health;
use crate::serve::schedule::{Brief, Now, Out, Role};
use serde_json::json;

/// 2026-12-16T09:00Z, as ms.
const NOW: i64 = 1_797_411_600_000;

fn run(id: &str, status: &str, at: &str, node: Option<&str>) -> Execution {
    Execution {
        id: id.into(),
        status: status.into(),
        started_at: Some(at.into()),
        stopped_at: Some(at.into()),
        duration_ms: Some(1000),
        failed_node: node.map(String::from),
        error: node.map(|n| format!("{n} said no")),
        retry_of: None,
    }
}

fn workflow(id: &str, name: &str, runs: Vec<Execution>) -> Workflow {
    Workflow {
        id: id.into(),
        name: name.into(),
        on: true,
        has_webhook: false,
        executions: runs,
        end_node: None,
        hook: None,
    }
}

fn snap(workflows: Vec<Workflow>) -> Snapshot {
    Snapshot {
        id: "pc".into(),
        base_url: "https://pc.example.ts.net:5678".into(),
        health: Health::Ok,
        checked_at: NOW,
        read_at: Some(NOW),
        retry_at: None,
        workflows,
    }
}

/// A read where A failed once (a7) after a success, and B is fine.
fn before() -> Snapshot {
    snap(vec![
        workflow(
            "A",
            "Ingest",
            vec![
                run("a7", "error", "2026-12-16T08:00:00Z", Some("Fetch")),
                run("a6", "success", "2026-12-16T07:00:00Z", None),
            ],
        ),
        workflow(
            "B",
            "Digest",
            vec![run("b3", "success", "2026-12-16T07:30:00Z", None)],
        ),
    ])
}

/// The next read: A failed twice more (a8, a9), B failed (b4).
fn after() -> Snapshot {
    snap(vec![
        workflow(
            "A",
            "Ingest",
            vec![
                run("a9", "error", "2026-12-16T08:50:00Z", Some("Parse")),
                run("a8", "error", "2026-12-16T08:30:00Z", Some("Fetch")),
                run("a7", "error", "2026-12-16T08:00:00Z", Some("Fetch")),
                run("a6", "success", "2026-12-16T07:00:00Z", None),
            ],
        ),
        workflow(
            "B",
            "Digest",
            vec![
                run("b4", "crashed", "2026-12-16T08:40:00Z", None),
                run("b3", "success", "2026-12-16T07:30:00Z", None),
            ],
        ),
    ])
}

/// Local time on Wednesday 2026-12-16.
fn at(h: u32, m: u32) -> NaiveDateTime {
    chrono::NaiveDate::from_ymd_opt(2026, 12, 16)
        .unwrap()
        .and_hms_opt(h, m, 0)
        .unwrap()
}

#[test]
fn a_new_failure_queues_one_push_per_workflow_and_the_same_read_again_none() {
    let p = PushPrefs::read(&json!({}));
    let mut s = Schedule::default();
    let mut seen = Seen::default();
    // What was failing when it was connected (or the serve started) isn't news.
    assert_eq!(seen.heard(before(), &p, at(10, 0), NOW, 2, &mut s), vec![]);
    let notes = seen.heard(after(), &p, at(10, 0), NOW, 2, &mut s);
    assert_eq!(
        notes,
        vec![
            Note {
                title: "Ingest failed at Parse".into(),
                body: "Parse said no · 3 failures in a row".into(),
                thread: None,
                waiting: 2,
                project: Some("n8n".into()),
                needs_you: false,
                open: Some("tasks".into()),
            },
            Note {
                title: "Digest crashed".into(),
                body: String::new(),
                thread: None,
                waiting: 2,
                project: Some("n8n".into()),
                needs_you: false,
                open: Some("tasks".into()),
            },
        ]
    );
    // The same read again: nothing new.
    assert_eq!(seen.heard(after(), &p, at(10, 1), NOW, 2, &mut s), vec![]);
    // A read that failed keeps the workflows but isn't a new baseline.
    let mut down = after();
    down.health = Health::Stale;
    down.read_at = None;
    assert_eq!(seen.heard(down, &p, at(10, 2), NOW, 2, &mut s), vec![]);
    assert_eq!(s.failed, vec![]);
}

#[test]
fn a_failure_a_day_old_or_a_workflow_back_to_success_isnt_pushed() {
    let p = PushPrefs::read(&json!({}));
    let mut seen = Seen::default();
    let mut s = Schedule::default();
    seen.heard(before(), &p, at(10, 0), NOW, 0, &mut s);
    let mut next = after();
    // A's latest run succeeded (a retry): its failures in between aren't news.
    next.workflows[0]
        .executions
        .insert(0, run("a10", "success", "2026-12-16T08:55:00Z", None));
    // B's new failure is from two days ago (an old run, newly listed).
    next.workflows[1].executions[0] = run("b4", "error", "2026-12-14T08:40:00Z", Some("Send"));
    assert_eq!(seen.heard(next, &p, at(10, 0), NOW, 0, &mut s), vec![]);
}

#[test]
fn in_quiet_hours_nothing_pushes_and_the_failure_goes_in_the_morning_brief() {
    let p = PushPrefs::read(&json!({ "briefOn": true }));
    let mut s = Schedule::default();
    let mut seen = Seen::default();
    seen.heard(before(), &p, at(23, 0), NOW, 0, &mut s);
    assert_eq!(seen.heard(after(), &p, at(23, 10), NOW, 0, &mut s), vec![]);
    let held: Vec<(&str, &str, Option<&str>)> = s
        .failed
        .iter()
        .map(|i| (i.project.as_str(), i.thread.as_str(), i.said.as_deref()))
        .collect();
    assert_eq!(
        held,
        [
            ("Ingest", "Ingest failed at Parse", Some("Parse said no")),
            ("Digest", "Digest crashed", None),
        ]
    );
    // At 8:30 the next morning, on the assistant's home, the brief has them.
    let morning = chrono::NaiveDate::from_ymd_opt(2026, 12, 17)
        .unwrap()
        .and_hms_opt(8, 30, 0)
        .unwrap();
    let now = Now {
        at: morning,
        ms: 9,
        role: Role::Home,
        still: &|_| true,
        brief_parts: &|| (vec![], None),
    };
    let out = s.tick(&p, &now);
    let Some(Out::Brief(Brief { failed, .. })) = out.first() else {
        panic!("no brief: {out:?}");
    };
    let names: Vec<&str> = failed.iter().map(|i| i.project.as_str()).collect();
    assert_eq!(names, ["Ingest", "Digest"]);
    let Out::Brief(b) = &out[0] else {
        unreachable!()
    };
    assert_eq!(
        super::super::schedule::brief_words(b),
        (
            "Morning: 2 pipelines failed".to_string(),
            "Failed: Ingest, Digest.".to_string()
        )
    );
    assert_eq!(s.failed, vec![]);
}

#[test]
fn held_failures_are_let_go_when_no_brief_is_coming() {
    // The brief is off: once the quiet hours end, the phone's list has them.
    let p = PushPrefs::read(&json!({}));
    let mut s = Schedule::default();
    let mut seen = Seen::default();
    seen.heard(before(), &p, at(23, 0), NOW, 0, &mut s);
    seen.heard(after(), &p, at(23, 10), NOW, 0, &mut s);
    assert_eq!(s.failed.len(), 2);
    let now = Now {
        at: at(8, 5),
        ms: 9,
        role: Role::Home,
        still: &|_| true,
        brief_parts: &|| (vec![], None),
    };
    assert_eq!(s.tick(&p, &now), vec![]);
    assert_eq!(s.failed, vec![]);
}
