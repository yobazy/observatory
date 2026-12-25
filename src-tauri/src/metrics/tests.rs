//! Workflow metrics: what's kept, where, for how long, and what it adds up to.

use super::report::{duration, markdown};
use super::summary::summarize;
use super::*;
use serde_json::json;

/// 2026-12-12T00:00:00Z, and noon that day.
const DAY: i64 = 1_797_033_600_000;
const NOW: i64 = DAY + 12 * 3_600_000;

fn temp(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("obs-metrics-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    dir
}

fn ev(t: i64) -> Value {
    json!({ "t": t, "app": "phone", "sid": "a1b2c3d4", "k": "action", "n": "reply.send", "ok": true })
}

fn with(t: i64, key: &str, value: Value) -> Value {
    let mut e = ev(t);
    e[key] = value;
    e
}

#[test]
fn a_token_is_a_short_lowercase_name_and_never_text() {
    for good in [
        "pc",
        "task.start",
        "0.21.0",
        "new_task",
        "a1b2c3d4",
        "bazil-s-mac",
    ] {
        assert!(is_token(good), "{good}");
    }
    for bad in [
        "/Users/bazil/Programming/observatory",
        "src/App.tsx",
        "C:\\repo",
        "Fix the failing test",
        "fix the bug",
        "Hello",
        "",
        "-pc",
        "a-very-long-name-that-goes-on-past-forty-characters",
    ] {
        assert!(!is_token(bad), "{bad}");
    }
    assert_eq!(token("Bazil's Mac").as_deref(), Some("bazil-s-mac"));
    assert_eq!(token("  pc  ").as_deref(), Some("pc"));
    assert_eq!(token("..."), None);
}

#[test]
fn cleaning_drops_content_unknown_fields_bad_kinds_and_old_times_and_keeps_the_rest() {
    let kept = clean(&ev(NOW), NOW).expect("a plain event is kept");
    assert_eq!(kept["n"], "reply.send");
    for (bad, why) in [
        (
            with(NOW, "n", json!("/home/bazil/Programming/secret/plan.md")),
            "a path",
        ),
        (
            with(NOW, "via", json!("Please fix the login page")),
            "a sentence",
        ),
        (with(NOW, "from", json!("Thread")), "a capital letter"),
        (with(NOW, "prompt", json!("x")), "an unknown field"),
        (with(NOW, "project", json!("acme")), "a project name"),
        (with(NOW, "k", json!("keystroke")), "a kind not on the list"),
        (with(NOW, "app", json!("android")), "an app not on the list"),
        (with(NOW, "ms", json!(-5)), "a negative duration"),
        (
            with(NOW, "ms", json!("12")),
            "a duration that isn't a number",
        ),
        (with(NOW, "ok", json!("yes")), "ok that isn't true or false"),
        (ev(NOW - 91 * DAY_MS), "older than 90 days"),
        (ev(NOW + 2 * DAY_MS), "two days ahead"),
        (
            json!({ "t": NOW, "app": "phone", "k": "action", "n": "x" }),
            "no session",
        ),
        (json!("reply.send"), "not an object"),
    ] {
        assert_eq!(clean(&bad, NOW), None, "{why}");
    }
}

#[test]
fn durations_read_as_a_person_says_them() {
    assert_eq!(duration(850), "850ms");
    assert_eq!(duration(12_400), "12s");
    assert_eq!(duration(80_000), "1m 20s");
    assert_eq!(duration(240_000), "4m");
    assert_eq!(duration(3_900_000), "1h 5m");
    assert_eq!(duration(7_200_000), "2h");
}

/// A minute into the fixture day, plus seconds.
fn at(min: i64, sec: i64) -> i64 {
    DAY + min * 60_000 + sec * 1_000
}

/// One day of a phone (p1), a desktop on mac (d1) and the web build on pc
/// (w1), touching every part of the summary.
fn fixture() -> Vec<Value> {
    let p = |t: i64, k: &str, n: &str, extra: Value| {
        let mut e = json!({ "t": t, "app": "phone", "v": "0.1.0", "sid": "p1", "k": k, "n": n });
        e.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        e
    };
    let d = |t: i64, k: &str, n: &str, extra: Value| {
        let mut e = p(t, k, n, extra);
        e["app"] = json!("desktop");
        e["sid"] = json!("d1");
        e["m"] = json!("mac");
        e
    };
    let w = |t: i64, k: &str, n: &str, extra: Value| {
        let mut e = p(t, k, n, extra);
        e["app"] = json!("web");
        e["sid"] = json!("w1");
        e["m"] = json!("pc");
        e
    };
    vec![
        // Starting up.
        p(at(0, 5), "timing", "first_content", json!({ "ms": 1200 })),
        d(at(0, 5), "timing", "first_content", json!({ "ms": 800 })),
        w(at(0, 5), "timing", "first_content", json!({ "ms": 2500 })),
        p(at(1, 0), "screen", "home", json!({ "ms": 5000 })),
        p(at(2, 0), "screen", "home", json!({ "ms": 7000 })),
        // New task: started and opened; failed at the worktree, then
        // started; and left without starting. The desktop's, started and opened.
        p(
            at(10, -1),
            "action",
            "task.start",
            json!({ "ok": true, "kind": "claude", "m": "pc" }),
        ),
        p(at(10, 0), "screen", "new_task", json!({ "ms": 20_000 })),
        p(at(10, 2), "timing", "task.opened", json!({ "ms": 3000 })),
        p(
            at(20, -5),
            "action",
            "task.start",
            json!({ "ok": false, "step": "worktree", "m": "pc" }),
        ),
        p(
            at(20, -1),
            "action",
            "task.start",
            json!({ "ok": true, "kind": "codex", "m": "pc" }),
        ),
        p(at(20, 0), "screen", "new_task", json!({ "ms": 15_000 })),
        p(at(30, 0), "screen", "new_task", json!({ "ms": 8000 })),
        d(
            at(40, -2),
            "action",
            "task.start",
            json!({ "ok": true, "kind": "claude" }),
        ),
        d(at(40, 0), "screen", "new_task", json!({ "ms": 10_000 })),
        d(at(40, 1), "timing", "task.opened", json!({ "ms": 1500 })),
        // Needs you: answered from the reader, left, answered from the terminal.
        p(at(50, 0), "action", "needs_you.open", json!({})),
        p(
            at(51, 0),
            "action",
            "prompt.answer",
            json!({ "via": "reader" }),
        ),
        p(
            at(51, 0),
            "timing",
            "needs_you.answered",
            json!({ "ms": 40_000, "via": "reader" }),
        ),
        p(
            at(52, 0),
            "action",
            "terminal.open",
            json!({ "from": "thread", "via": "waiting", "ok": true }),
        ),
        p(
            at(53, 0),
            "action",
            "terminal.open",
            json!({ "from": "thread", "ok": true }),
        ),
        p(
            at(54, 0),
            "action",
            "terminal.open",
            json!({ "from": "home", "ok": true }),
        ),
        p(
            at(55, 0),
            "action",
            "reply.send",
            json!({ "ok": true, "via": "reader" }),
        ),
        p(
            at(56, 0),
            "action",
            "reply.send",
            json!({ "ok": true, "via": "reader" }),
        ),
        p(
            at(57, 0),
            "action",
            "reply.send",
            json!({ "ok": true, "via": "reader" }),
        ),
        p(at(60, 0), "action", "needs_you.open", json!({})),
        d(at(70, 0), "action", "needs_you.open", json!({})),
        d(
            at(71, 0),
            "action",
            "terminal.open",
            json!({ "from": "reader", "via": "waiting", "ok": true }),
        ),
        d(
            at(72, 0),
            "action",
            "prompt.answer",
            json!({ "via": "terminal" }),
        ),
        d(
            at(72, 0),
            "timing",
            "needs_you.answered",
            json!({ "ms": 120_000, "via": "terminal" }),
        ),
        d(
            at(73, 0),
            "action",
            "reply.send",
            json!({ "ok": true, "via": "reader" }),
        ),
        w(
            at(80, 0),
            "timing",
            "needs_you.answered",
            json!({ "ms": 10_000, "via": "reader" }),
        ),
        // Errors.
        p(at(90, 0), "error", "socket", json!({ "kind": "timeout" })),
        p(at(91, 0), "error", "socket", json!({ "kind": "timeout" })),
        d(at(92, 0), "error", "js", json!({ "kind": "typeerror" })),
        // Pairing went through; adding a project failed at the clone.
        p(at(100, -3), "action", "pair", json!({ "ok": true })),
        p(at(100, 0), "screen", "pair", json!({ "ms": 30_000 })),
        p(
            at(110, -10),
            "action",
            "project.add",
            json!({ "ok": false, "step": "clone", "kind": "clone" }),
        ),
        p(at(110, 0), "screen", "add_project", json!({ "ms": 60_000 })),
        // Reconnects.
        p(
            at(120, 0),
            "conn",
            "reconnect",
            json!({ "ms": 30_000, "m": "pc" }),
        ),
        p(
            at(121, 0),
            "conn",
            "reconnect",
            json!({ "ms": 50_000, "m": "pc" }),
        ),
        p(
            at(122, 0),
            "conn",
            "reconnect",
            json!({ "ms": 20_000, "m": "mac" }),
        ),
    ]
}

/// The fixture as a day file, with a broken line, and one event from
/// before the window in its own day's file.
fn fixture_dir(name: &str) -> PathBuf {
    let dir = temp(name);
    fs::create_dir_all(&dir).unwrap();
    let mut text: String = fixture().iter().map(|e| format!("{e}\n")).collect();
    text.push_str("{not json\n");
    fs::write(dir.join("2026-12-12.jsonl"), text).unwrap();
    let old = json!({ "t": NOW - 8 * DAY_MS, "app": "phone", "sid": "p0", "k": "action", "n": "pair", "ok": true });
    fs::write(
        dir.join(format!("{}.jsonl", day_of(NOW - 8 * DAY_MS))),
        format!("{old}\n"),
    )
    .unwrap();
    dir
}

#[test]
fn a_fixture_day_adds_up_to_its_counts_and_medians() {
    let dir = fixture_dir("summary");
    let s = local_summary(&dir, 7, None, None, NOW);
    assert_eq!((s.events, s.sessions), (41, 3));
    assert_eq!(s.daily.len(), 8);
    let today = s.daily.last().unwrap();
    assert_eq!(
        (today.day.as_str(), today.desktop, today.web, today.phone),
        ("2026-12-12", 10, 2, 29)
    );

    let top: Vec<(&str, &str, usize, usize)> = s
        .workflows
        .iter()
        .take(5)
        .map(|w| (w.app.as_str(), w.name.as_str(), w.count, w.failed))
        .collect();
    assert_eq!(
        top,
        [
            ("phone", "reply.send", 3, 0),
            ("phone", "task.start", 3, 1),
            ("phone", "terminal.open", 3, 0),
            ("phone", "needs_you.open", 2, 0),
            ("desktop", "needs_you.open", 1, 0),
        ]
    );
    assert_eq!(s.workflows.len(), 12);

    let steps = |i: usize| {
        s.funnels[i]
            .steps
            .iter()
            .map(|st| (st.name.as_str(), st.count))
            .collect::<Vec<_>>()
    };
    assert_eq!(
        steps(0),
        [("opened", 4), ("started", 3), ("thread_opened", 2)]
    );
    assert_eq!(steps(1), [("opened", 3), ("answered", 2)]);

    assert_eq!(
        (s.answer.count, s.answer.median_ms, s.answer.p90_ms),
        (3, Some(40_000), Some(120_000))
    );
    let vias: Vec<_> = s
        .answer
        .by_via
        .iter()
        .map(|v| (v.via.as_str(), v.count, v.median_ms))
        .collect();
    assert_eq!(
        vias,
        [("reader", 2, Some(10_000)), ("terminal", 1, Some(120_000))]
    );

    let slow: Vec<_> = s
        .slowest
        .iter()
        .map(|t| (t.app.as_str(), t.name.as_str(), t.median_ms))
        .collect();
    assert_eq!(slow[0], ("desktop", "needs_you.answered", 120_000));
    assert_eq!(slow[1], ("phone", "needs_you.answered", 40_000));

    let fb: Vec<_> = s
        .fallbacks
        .iter()
        .map(|f| (f.app.as_str(), f.from.as_str(), f.count, f.waiting))
        .collect();
    assert_eq!(
        fb,
        [
            ("phone", "thread", 2, 1),
            ("desktop", "reader", 1, 1),
            ("phone", "home", 1, 0)
        ]
    );

    let errs: Vec<_> = s
        .errors
        .iter()
        .map(|e| (e.app.as_str(), e.name.as_str(), e.kind.as_deref(), e.count))
        .collect();
    assert_eq!(
        errs,
        [
            ("phone", "socket", Some("timeout"), 2),
            ("desktop", "js", Some("typeerror"), 1)
        ]
    );
    assert_eq!(s.errors[0].last, at(91, 0));
    assert_eq!(s.errors[0].version.as_deref(), Some("0.1.0"));
    assert!(s.errors[0].screens.is_empty());
    let failed: Vec<_> = s
        .failed_steps
        .iter()
        .map(|f| (f.name.as_str(), f.step.as_str(), f.count))
        .collect();
    assert_eq!(
        failed,
        [("project.add", "clone", 1), ("task.start", "worktree", 1)]
    );
    let retried: Vec<_> = s
        .retries
        .iter()
        .map(|r| (r.app.as_str(), r.name.as_str(), r.count))
        .collect();
    assert_eq!(retried, [("phone", "task.start", 1)]);

    let r = &s.reconnects;
    assert_eq!(
        (r.count, r.offline_ms, r.median_ms),
        (3, 100_000, Some(30_000))
    );
    let by: Vec<_> = r
        .by_machine
        .iter()
        .map(|m| (m.machine.as_str(), m.count, m.offline_ms))
        .collect();
    assert_eq!(by, [("pc", 2, 80_000), ("mac", 1, 20_000)]);

    let left: Vec<_> = s
        .abandoned
        .iter()
        .map(|a| (a.path.as_str(), a.opened, a.finished))
        .collect();
    assert_eq!(
        left,
        [
            ("add_project", 1, 0),
            ("needs_you", 3, 2),
            ("new_task", 4, 3),
            ("pair", 1, 1)
        ]
    );

    let home = s.screens.iter().find(|sc| sc.name == "home").unwrap();
    assert_eq!(
        (home.opens, home.median_ms, home.total_ms),
        (2, Some(5000), 12_000)
    );
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn the_summary_filters_by_app_and_machine() {
    let dir = fixture_dir("filters");
    let desk = local_summary(&dir, 7, Some("desktop"), None, NOW);
    assert_eq!((desk.events, desk.sessions), (10, 1));
    assert_eq!(desk.funnels[0].steps[0].count, 1);
    let pc = local_summary(&dir, 7, None, Some("pc"), NOW);
    // The web build's 2, and the phone's 3 starts and 2 reconnects on pc.
    assert_eq!(pc.events, 7);
    let month = local_summary(&dir, 30, None, None, NOW);
    assert_eq!(month.events, 42, "the 8-day-old pairing is in 30 days");
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn the_report_says_the_fixture_days_numbers() {
    let dir = fixture_dir("report");
    let text = markdown(&local_summary(&dir, 7, None, None, NOW));
    for line in [
        "# Observatory metrics: the last 7 days",
        "2026-12-05 to 2026-12-12 (UTC). 41 events in 3 sessions: phone 23 · desktop on mac 10 · phone on pc 5 · web on pc 2 · phone on mac 1.",
        "| 1 | phone | reply.send | 3 | 0 |",
        "| 2 | phone | task.start | 3 | 1 |",
        "- New task: opened 4 → started 3 (75%) → thread opened 2 (67%)",
        "- Needs you: opened 3 → answered 2 (67%)",
        "3 answers, median 40s, p90 2m. reader 2 (median 10s) · terminal 1 (median 2m).",
        "| desktop | needs_you.answered | 2m | 2m | 1 |",
        "| add_project | 1 | 0 | 100% |",
        "| new_task | 4 | 3 | 25% |",
        "| phone | thread | 2 | 1 |",
        "| phone | socket | timeout | – | 2026-12-12 | 0.1.0 | 2 |",
        "| phone | task.start | worktree | 1 |",
        "Tried again within 5 min: phone task.start 1.",
        "3 reconnects, 1m 40s offline in all (median 30s): pc 2 · mac 1.",
        "| phone | home | 2 | 5s | 12s |",
    ] {
        assert!(text.lines().any(|l| l == line), "missing {line:?} in\n{text}");
    }
    // Ten workflows at most.
    assert!(text.contains("| 10 |") && !text.contains("| 11 |"));
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn an_empty_window_says_none() {
    let s = summarize(&[], 7, NOW - 7 * DAY_MS, NOW, None, None);
    let text = markdown(&s);
    assert!(text.contains("0 events in 0 sessions."));
    assert!(text.contains("## Reconnects\n\nNone.\n"));
}

#[test]
fn the_outbox_keeps_the_newest_5000_and_a_batch_has_a_steady_id() {
    let dir = temp("outbox");
    let events: Vec<Value> = (0..5003).map(|i| ev(NOW - i)).collect();
    forward::queue(&dir, &events).unwrap();
    assert_eq!(forward::waiting(&dir), 5000);
    let lines: Vec<String> = events[..2].iter().map(Value::to_string).collect();
    let id = forward::batch_id(&lines);
    assert_eq!(id.len(), 16);
    assert!(is_token(&id));
    assert_eq!(id, forward::batch_id(&lines));
    assert_ne!(id, forward::batch_id(&lines[..1]));
    let body: Value = serde_json::from_str(&forward::body(&lines)).unwrap();
    assert_eq!(body["batch"], id);
    assert_eq!(body["events"].as_array().unwrap().len(), 2);
    forward::forget(&dir).unwrap();
    assert_eq!(forward::waiting(&dir), 0);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn only_a_machines_address_is_a_hub() {
    assert_eq!(
        forward::hub_url("https://pc.example.ts.net:7443/").unwrap(),
        "https://pc.example.ts.net:7443"
    );
    for bad in [
        "file:///etc/passwd",
        "https://pc/x?y",
        "pc:7443",
        "https://me@pc",
    ] {
        assert!(forward::hub_url(bad).is_err(), "{bad}");
    }
}

#[test]
fn a_start_counts_for_the_new_task_it_was_made_from_not_one_left_just_before() {
    let e = |t: i64, k: &str, n: &str, extra: Value| {
        let mut v = json!({ "t": t, "app": "web", "sid": "w9", "k": k, "n": n });
        v.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        v
    };
    let evs = vec![
        // Left with Esc, then opened again a second later and started 2 s
        // after that: within the first one's 5 s of grace, but not its.
        e(at(1, 0), "screen", "new_task", json!({ "ms": 4000 })),
        e(at(1, 3), "action", "task.start", json!({ "ok": true })),
        e(at(1, 3), "screen", "new_task", json!({ "ms": 2000 })),
        e(at(1, 4), "timing", "task.opened", json!({ "ms": 900 })),
    ];
    let s = summarize(&evs, 7, NOW - 7 * DAY_MS, NOW, None, None);
    let steps: Vec<_> = s.funnels[0]
        .steps
        .iter()
        .map(|x| (x.name.as_str(), x.count))
        .collect();
    assert_eq!(steps, [("opened", 2), ("started", 1), ("thread_opened", 1)]);
}

#[test]
fn an_error_says_when_it_last_happened_in_which_version_and_on_which_screens() {
    let e = |t: i64, v: &str, from: Option<&str>| {
        let mut e = json!({ "t": t, "app": "desktop", "v": v, "sid": "d1", "k": "error", "n": "js", "kind": "rejection" });
        if let Some(from) = from {
            e["from"] = json!(from);
        }
        e
    };
    // Out of order, as batches from two machines come in.
    let evs = vec![
        e(at(9, 0), "0.28.0", Some("inbox")),
        e(at(1, 0), "0.27.0", Some("usage")),
        e(at(2, 0), "0.27.0", None),
        e(at(3, 0), "0.27.0", Some("inbox")),
        e(at(4, 0), "0.27.0", Some("board")),
        e(at(5, 0), "0.27.0", Some("reader")),
    ];
    let s = summarize(&evs, 7, NOW - 7 * DAY_MS, NOW, None, None);
    assert_eq!(s.errors.len(), 1);
    let row = &s.errors[0];
    assert_eq!((row.count, row.last), (6, at(9, 0)));
    assert_eq!(row.version.as_deref(), Some("0.28.0"));
    let on: Vec<_> = row
        .screens
        .iter()
        .map(|x| (x.name.as_str(), x.count))
        .collect();
    assert_eq!(on, [("inbox", 2), ("board", 1), ("reader", 1)]);
}

#[test]
fn a_view_that_is_gone_is_left_out_of_the_desktops_numbers_and_the_phones_stay() {
    let kept = |app: &str, k: &str, n: &str| json!({ "t": NOW, "app": app, "sid": "a1b2c3d4", "k": k, "n": n, "ms": 900_000, "ok": true });
    let s = summarize(
        &[
            kept("desktop", "timing", "home.first_pick"),
            kept("desktop", "action", "home.send"),
            kept("phone", "action", "home.send"),
        ],
        7,
        NOW - 7 * 86_400_000,
        NOW,
        None,
        None,
    );
    assert!(s.slowest.is_empty());
    let left: Vec<_> = s.workflows.iter().map(|w| (w.app.as_str(), w.name.as_str())).collect();
    assert_eq!(left, [("phone", "home.send")]);
}
