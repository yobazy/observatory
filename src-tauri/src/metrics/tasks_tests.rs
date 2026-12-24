//! Tasks' rows (tasks.rs): what's kept, and what they add up to.

use super::tasks::{clean, keep, read, summarize, Task};
use super::{local_summary, DAY_MS};
use serde_json::json;
use serde_json::Value;
use std::fs;
use std::path::PathBuf;

const NOW: i64 = 1_798_000_000_000;
const HOUR: i64 = 3_600_000;

fn row(id: &str, ago: i64) -> Value {
    json!({
        "id": id, "m": "pc", "p": "a1b2", "pr": 7, "from": NOW - ago - 2 * HOUR, "t": NOW - ago,
        "end": "merged", "agent": "claude", "model": "opus", "whole": true, "threads": 1,
        "workMs": HOUR, "waits": 0, "waitMs": 0, "said": 0, "back": 0, "nudged": 0,
        "satMs": HOUR, "reviews": 1, "fails": 0, "undone": false,
    })
}

fn with(mut v: Value, key: &str, to: Value) -> Value {
    v[key] = to;
    v
}

fn temp(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("obs-tasks-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    dir
}

#[test]
fn a_row_with_words_an_unknown_field_or_an_old_time_isnt_kept() {
    assert!(clean(&row("a", 0), NOW).is_some());
    for bad in [
        with(row("a", 0), "agent", json!("Fix the login page")),
        with(row("a", 0), "p", json!("acme/shop")),
        with(row("a", 0), "model", json!("/home/me/model")),
        with(row("a", 0), "title", json!("x")),
        with(row("a", 0), "end", json!("won")),
        with(row("a", 0), "satMs", json!(-1)),
        with(row("a", 0), "waits", json!(200_000)),
        with(
            row("a", 0),
            "checks",
            json!({"runs": 1, "failed": 0, "reruns": 0, "name": "x"}),
        ),
        with(row("a", 0), "from", json!(NOW + HOUR)),
        row("a", 91 * DAY_MS),
        json!({ "id": "a" }),
    ] {
        assert!(clean(&bad, NOW).is_none(), "{bad}");
    }
}

#[test]
fn a_row_sent_again_takes_the_place_of_the_one_before() {
    let dir = temp("again");
    let bad = with(row("c", 0), "agent", json!("Not a token"));
    assert_eq!(keep(&dir, &[row("a", 0), row("b", HOUR), bad], NOW), Ok(2));
    assert_eq!(
        keep(&dir, &[with(row("a", 0), "undone", json!(true))], NOW),
        Ok(1)
    );
    let got = read(&dir, NOW - 7 * DAY_MS, NOW);
    let ids: Vec<_> = got.iter().map(|t| (t.id.as_str(), t.undone)).collect();
    assert_eq!(ids, [("b", false), ("a", true)]);
    assert_eq!(read(&dir, NOW - HOUR / 2, NOW).len(), 1);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn the_tasks_add_up_with_those_not_seen_whole_left_out_of_what_they_cant_say() {
    let checks = |failed: u32, reruns: u32| json!({"runs": 2, "failed": failed, "reruns": reruns});
    let codex = with(
        with(row("d", 0), "agent", json!("codex")),
        "model",
        json!("gpt-6"),
    );
    let rows: Vec<Task> = [
        with(with(row("a", 0), "fails", json!(1)), "checks", checks(1, 0)),
        with(with(row("b", 0), "waits", json!(2)), "waitMs", json!(HOUR)),
        with(with(row("c", 0), "whole", json!(false)), "back", json!(3)),
        with(
            with(codex, "satMs", json!(3 * HOUR)),
            "checks",
            checks(0, 0),
        ),
        with(with(row("e", 0), "end", json!("closed")), "satMs", json!(0)),
        with(row("f", 0), "end", json!("none")),
    ]
    .iter()
    .map(|v| clean(v, NOW).unwrap())
    .collect();
    let s = summarize(&rows);
    assert_eq!((s.merged, s.closed, s.no_pr), (4, 1, 1));
    assert_eq!((s.lead_ms, s.sat_ms), (Some(2 * HOUR), Some(HOUR)));
    assert_eq!((s.reviewed, s.failed_review), (4, 1));
    assert_eq!((s.checked, s.failed_checks), (2, 1));
    assert_eq!(
        (s.watched, s.waited, s.wait_ms, s.back),
        (3, 1, Some(HOUR), 0)
    );
    let by: Vec<_> = s
        .agents
        .iter()
        .map(|a| (a.agent.as_str(), a.merged))
        .collect();
    assert_eq!(by, [("claude", 3), ("codex", 1)]);
}

#[test]
fn a_summary_has_the_tasks_unless_one_app_is_asked_about() {
    let dir = temp("summary");
    keep(
        &dir,
        &[row("a", 0), with(row("b", 0), "m", json!("mac"))],
        NOW,
    )
    .unwrap();
    let merged = |app, m| local_summary(&dir, 7, app, m, NOW).tasks.map(|t| t.merged);
    assert_eq!(merged(None, None), Some(2));
    assert_eq!(merged(None, Some("mac")), Some(1));
    assert_eq!(merged(Some("phone"), None), None);
    let _ = fs::remove_dir_all(&dir);
}
