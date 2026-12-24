// Auto-continue for a limit line with no reset time: scheduled from the
// plan's own full window, or shown as not known and never sent.
use super::context::{Scan, Stop};
use super::continue_tests::{none, ny};
use super::plan;
use super::rules::MINUTE;
use super::store::{self, Continue, Store, ThreadOpts};
use super::tests::{thread, TEN, TEN_10S};
use crate::limits::full::{on_fable, says, Says};
use crate::limits::{Provider, Status, Window, Windows};

const HOUR: i64 = 60 * MINUTE;
const WEEK: u64 = 10_080;
/// The session resets at noon, the week in two days, Fable's a day after.
const NOON: i64 = TEN + 2 * HOUR;
const FRIDAY: i64 = TEN + 48 * HOUR;
const SATURDAY: i64 = TEN + 72 * HOUR;

fn w(used_percent: f64, window_minutes: u64, resets_at: i64) -> Option<Window> {
    Some(Window {
        used_percent,
        window_minutes,
        resets_at: Some(resets_at as u64),
    })
}

/// Claude's plan with its session, week and Fable week this full.
fn claude(session: f64, week: f64, fable: f64) -> Provider {
    Provider {
        provider: "claude",
        status: Status::Ok,
        windows: Windows {
            session: w(session, 300, NOON),
            weekly: w(week, WEEK, FRIDAY),
            fable_weekly: w(fable, WEEK, SATURDAY),
            ..Windows::default()
        },
        plan: None,
        error: None,
        updated_at: TEN as u64,
    }
}

fn vague() -> Stop {
    Stop {
        at: TEN_10S,
        text: "Claude usage limit reached.".into(),
    }
}

/// The record at `now` for a thread stopped with no time in its line.
fn at(store: &Store, now: i64, p: Option<&Provider>, model: &str) -> (Option<Continue>, bool) {
    let t = thread("a1", "claude");
    let plan = |s: &Stop| {
        p.map_or(Says::Unknown, |p| {
            says(p, s.at, on_fable(&s.text, Some(model)))
        })
    };
    plan::continuation(store, &t, Some(&vague()), TEN, now, &ny, &plan)
}

fn state(r: &Option<Continue>) -> (&str, i64, i64) {
    let r = r.as_ref().unwrap();
    (r.state.as_str(), r.reset_at, r.at)
}

#[test]
fn a_full_session_schedules_the_continue_a_minute_after_it_resets() {
    let (rec, send) = at(
        &Store::default(),
        TEN_10S,
        Some(&claude(100.0, 40.0, 0.0)),
        "opus",
    );
    assert_eq!(state(&rec), ("scheduled", NOON, NOON + MINUTE));
    assert!(!send);
}

#[test]
fn a_full_week_outlasts_a_full_session() {
    let p = claude(100.0, 100.0, 0.0);
    let (rec, _) = at(&Store::default(), TEN_10S, Some(&p), "opus");
    assert_eq!(state(&rec), ("scheduled", FRIDAY, FRIDAY + MINUTE));
}

#[test]
fn fables_week_counts_only_for_a_thread_on_fable() {
    let store = Store::default();
    let p = claude(100.0, 100.0, 100.0);
    let (rec, _) = at(&store, TEN_10S, Some(&p), "claude-fable-5-2");
    assert_eq!(state(&rec), ("scheduled", SATURDAY, SATURDAY + MINUTE));
    let (rec, _) = at(&store, TEN_10S, Some(&p), "claude-opus-5-6");
    assert_eq!(state(&rec), ("scheduled", FRIDAY, FRIDAY + MINUTE));
    // Only Fable's is full, and this thread isn't on it: not its limit.
    let p = claude(40.0, 40.0, 100.0);
    let (rec, _) = at(&store, TEN_10S, Some(&p), "claude-opus-5-6");
    assert_eq!(state(&rec), ("unknown", 0, 0));
    // A message that names Fable says so itself.
    assert!(on_fable("You've reached your Fable limit.", Some("opus")));
}

#[test]
fn a_plan_that_cant_be_read_or_isnt_full_is_not_known_and_never_sent() {
    let failed = Provider {
        status: Status::Error,
        ..claude(100.0, 40.0, 0.0)
    };
    let mut no_time = claude(100.0, 100.0, 0.0);
    no_time.windows.weekly.as_mut().unwrap().resets_at = None;
    let not_full = claude(99.4, 98.0, 0.0);
    for p in [None, Some(&failed), Some(&no_time), Some(&not_full)] {
        let mut store = Store::default();
        for hours in [0, 1, 3, 24, 100] {
            let (rec, send) = at(&store, TEN_10S + hours * HOUR, p, "opus");
            assert_eq!((state(&rec), send), (("unknown", 0, 0), false));
            store.continues.insert("a1".into(), rec.unwrap());
        }
        // Past a week whatever stopped it has reset: nothing more to look for.
        let late = TEN_10S + 8 * 24 * HOUR;
        assert_eq!(at(&store, late, p, "opus"), (None, false));
        // Read later, it's scheduled.
        let full = claude(100.0, 40.0, 0.0);
        let (rec, _) = at(&store, TEN + HOUR, Some(&full), "opus");
        assert_eq!(state(&rec), ("scheduled", NOON, NOON + MINUTE));
    }
}

/// `p`, read this long after the stop.
fn read_after(ms: i64, p: Provider) -> Provider {
    Provider {
        updated_at: (TEN_10S + ms) as u64,
        ..p
    }
}

#[test]
fn a_week_that_fills_long_after_the_stop_never_continues_it() {
    let mut store = Store::default();
    let empty = read_after(MINUTE, claude(40.0, 90.0, 0.0));
    let (rec, _) = at(&store, TEN_10S + MINUTE, Some(&empty), "opus");
    let rec = rec.unwrap();
    assert_eq!(rec.state, "unknown");
    assert!(plan::look_again(&rec, TEN_10S + 6 * MINUTE));
    assert!(!plan::look_again(&rec, TEN_10S + 16 * MINUTE), "settled");
    store.continues.insert("a1".into(), rec);
    // Other threads fill the week thirty hours on.
    let filled = read_after(30 * HOUR, claude(0.0, 100.0, 0.0));
    for now in [TEN_10S + 30 * HOUR, FRIDAY + MINUTE] {
        let (rec, send) = at(&store, now, Some(&filled), "opus");
        assert_eq!((state(&rec), send), (("unknown", 0, 0), false));
        store.continues.insert("a1".into(), rec.unwrap());
    }
}

#[test]
fn a_plan_counted_late_or_read_late_still_says_when() {
    // The provider hadn't counted it yet: full on the next read.
    let mut store = Store::default();
    let empty = read_after(MINUTE, claude(97.0, 40.0, 0.0));
    let (rec, _) = at(&store, TEN_10S + MINUTE, Some(&empty), "opus");
    store.continues.insert("a1".into(), rec.unwrap());
    let full = read_after(6 * MINUTE, claude(100.0, 40.0, 0.0));
    let (rec, _) = at(&store, TEN_10S + 6 * MINUTE, Some(&full), "opus");
    assert_eq!(state(&rec), ("scheduled", NOON, NOON + MINUTE));
    // Unreadable for an hour, and one read before the stop says nothing of it.
    let mut store = Store::default();
    let before = read_after(-MINUTE, claude(97.0, 40.0, 0.0));
    let (rec, _) = at(&store, TEN_10S, Some(&before), "opus");
    let rec = rec.unwrap();
    assert!(plan::look_again(&rec, TEN_10S + HOUR));
    store.continues.insert("a1".into(), rec);
    let full = read_after(HOUR, claude(100.0, 40.0, 0.0));
    let (rec, _) = at(&store, TEN_10S + HOUR, Some(&full), "opus");
    assert_eq!(state(&rec), ("scheduled", NOON, NOON + MINUTE));
}

#[test]
fn a_first_reading_after_the_stops_session_reset_names_no_week() {
    // The plan couldn't be read for thirty hours; the week is full by then.
    let late = TEN_10S + 30 * HOUR;
    let mut p = read_after(30 * HOUR, claude(10.0, 100.0, 0.0));
    let again = late + HOUR;
    for session in [w(10.0, 300, again), w(100.0, 300, again)] {
        p.windows.session = session;
        let (rec, send) = at(&Store::default(), late, Some(&p), "opus");
        let rec = rec.unwrap();
        assert_eq!((rec.state.as_str(), send), ("unknown", false));
        assert!(!plan::look_again(&rec, late), "settled");
    }
    // The stop's own session still on, and not full: it was the week.
    let p = read_after(HOUR, claude(60.0, 100.0, 0.0));
    let (rec, _) = at(&Store::default(), TEN_10S + HOUR, Some(&p), "opus");
    assert_eq!(state(&rec), ("scheduled", FRIDAY, FRIDAY + MINUTE));
    // A plan with a week and no session has nothing else it could be.
    let mut p = read_after(30 * HOUR, claude(0.0, 100.0, 0.0));
    p.windows.session = None;
    let (rec, _) = at(&Store::default(), late, Some(&p), "opus");
    assert_eq!(state(&rec), ("scheduled", FRIDAY, FRIDAY + MINUTE));
}

#[test]
fn a_long_log_isnt_whole_until_its_end_is_read() {
    use std::io::Write;
    let path = std::env::temp_dir().join(format!("obs-long-log-{}.jsonl", std::process::id()));
    let mut f = std::fs::File::create(&path).unwrap();
    let filler = format!("{{\"type\":\"x\",\"pad\":\"{}\"}}\n", "a".repeat(1 << 20));
    for _ in 0..9 {
        f.write_all(filler.as_bytes()).unwrap();
    }
    let stop = r#"{"type":"assistant","timestamp":"2026-12-13T10:00:10.000Z","isApiErrorMessage":true,"error":"rate_limit","message":{"model":"<synthetic>","content":[{"type":"text","text":"Claude usage limit reached."}]}}"#;
    writeln!(f, "{stop}").unwrap();
    let mut scan = Scan::new(path.clone(), false);
    scan.catch_up();
    assert_eq!((scan.whole, scan.stop.clone()), (false, None));
    scan.catch_up();
    assert_eq!((scan.whole, scan.stop.clone()), (true, Some(vague())));
    scan.catch_up();
    assert!(scan.whole, "nothing new");
    // A busy server isn't the plan's limit.
    let busy = stop.replace(
        "Claude usage limit reached.",
        "Server is temporarily limiting requests (not your usage limit)",
    );
    writeln!(f, "{busy}").unwrap();
    scan.catch_up();
    assert_eq!(scan.stop, None);
    std::fs::remove_file(&path).unwrap();
}

/// A Codex log line at `at`, as 0.178 and 0.180 write them, cut to what's read.
fn codex_event(at: &str, payload: serde_json::Value) -> String {
    serde_json::json!({"timestamp": at, "type": "event_msg", "payload": payload}).to_string()
}

fn codex_scan(lines: &[String]) -> Scan {
    use std::sync::atomic::{AtomicU32, Ordering};
    static N: AtomicU32 = AtomicU32::new(0);
    let n = N.fetch_add(1, Ordering::Relaxed);
    let path = std::env::temp_dir().join(format!("obs-codex-{}-{n}.jsonl", std::process::id()));
    std::fs::write(&path, lines.join("\n") + "\n").unwrap();
    let mut scan = Scan::new(path.clone(), true);
    scan.catch_up();
    std::fs::remove_file(&path).unwrap();
    scan
}

#[test]
fn a_codex_stop_is_the_turn_its_log_says_a_limit_ended() {
    use serde_json::json;
    let said = "You’ve hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits or try again later.";
    let start = |id: &str, root: &str| {
        codex_event(
            "2026-12-13T10:00:00.000Z",
            json!({"type": "task_started", "turn_id": id, "root_turn_id": root}),
        )
    };
    let end = |id: &str, root: &str, last: Option<&str>, error: serde_json::Value| {
        codex_event(
            "2026-12-13T10:00:10.000Z",
            json!({"type": "task_complete", "turn_id": id, "root_turn_id": root,
                "last_agent_message": last, "error": error}),
        )
    };
    let limit = json!({"message": said, "codex_error_info": "usage_limit_exceeded"});
    let stopped = vec![start("t1", "t1"), end("t1", "t1", None, limit.clone())];
    let stop = Stop {
        at: TEN_10S,
        text: said.into(),
    };
    assert_eq!(codex_scan(&stopped).stop, Some(stop.clone()));
    // What's typed after it, and settings changed, start no turn.
    let mut idle = stopped.clone();
    idle.push(codex_event(
        "2026-12-13T10:05:00.000Z",
        json!({"type": "thread_settings_applied"}),
    ));
    assert_eq!(codex_scan(&idle).stop, Some(stop));
    // Another turn, going or done: over, whatever the screen still shows.
    let mut on = stopped.clone();
    on.push(start("t2", "t2"));
    assert_eq!(codex_scan(&on).stop, None);
    on.push(end(
        "t2",
        "t2",
        Some("Usage limit reached is shown."),
        json!(null),
    ));
    assert_eq!(codex_scan(&on).stop, None);
    // A turn some other error ended, and a subagent's, aren't its limit.
    let other = json!({"message": "rate limit in config", "codex_error_info": "other"});
    assert_eq!(
        codex_scan(&[start("t1", "t1"), end("t1", "t1", None, other)]).stop,
        None
    );
    assert_eq!(
        codex_scan(&[start("t1", "t1"), end("s1", "t1", None, limit)]).stop,
        None
    );
}

#[test]
fn an_old_codex_stop_first_seen_a_day_past_its_reset_isnt_continued() {
    let t = thread("c1", "codex");
    let stop = Stop {
        at: TEN_10S,
        text: "You’ve hit your usage limit. Upgrade to Pro or try again at 12:00 PM.".into(),
    };
    let see =
        |store: &Store, now: i64| plan::continuation(store, &t, Some(&stop), TEN, now, &ny, &none);
    let none_yet = Store::default();
    let (rec, _) = see(&none_yet, TEN_10S);
    let rec = rec.unwrap();
    assert_eq!(rec.state, "scheduled");
    // Found within the day: a serve that was down overnight.
    assert!(see(&none_yet, rec.at + 20 * HOUR).1);
    assert_eq!(see(&none_yet, rec.at + 25 * HOUR), (None, false));
    // One that was waiting all along still goes.
    let mut waited = Store::default();
    waited.continues.insert("c1".into(), rec.clone());
    assert!(see(&waited, rec.at + 25 * HOUR).1);
}

#[test]
fn a_window_that_began_after_the_stop_isnt_what_stopped_it() {
    // Stopped yesterday; today's session filled up since.
    let old = TEN - 24 * HOUR;
    let read = TEN;
    let p = claude(100.0, 40.0, 0.0);
    assert_eq!(says(&p, old, false), Says::NotFull { read });
    // And one that had reset before the thread stopped isn't either.
    let after = NOON + MINUTE;
    assert_eq!(says(&p, after, false), Says::NotFull { read });
}

#[test]
fn a_reset_once_known_is_kept_when_the_plan_reads_empty_and_sent_once() {
    let mut store = Store::default();
    let (rec, _) = at(&store, TEN_10S, Some(&claude(100.0, 40.0, 0.0)), "opus");
    store.continues.insert("a1".into(), rec.unwrap());
    // Its reset has passed: the plan reads as started again.
    let fresh = claude(0.0, 40.0, 0.0);
    let (rec, send) = at(&store, NOON + 59_000, Some(&fresh), "opus");
    assert_eq!((state(&rec).0, send), ("scheduled", false));
    let (rec, send) = at(&store, NOON + MINUTE, Some(&fresh), "opus");
    assert_eq!((state(&rec).0, send), ("sent", true));
    store.continues.insert("a1".into(), rec.unwrap());
    let (rec, send) = at(&store, NOON + HOUR, Some(&fresh), "opus");
    assert_eq!((state(&rec).0, send), ("sent", false));
    // The week filled while it waited: it goes when that resets instead.
    let mut store = Store::default();
    let (rec, _) = at(&store, TEN_10S, Some(&claude(100.0, 99.0, 0.0)), "opus");
    store.continues.insert("a1".into(), rec.unwrap());
    let (rec, _) = at(&store, TEN + HOUR, Some(&claude(100.0, 100.0, 0.0)), "opus");
    assert_eq!(state(&rec), ("scheduled", FRIDAY, FRIDAY + MINUTE));
}

#[test]
fn a_reset_once_known_only_moves_later() {
    let mut store = Store::default();
    let (rec, _) = at(&store, TEN_10S, Some(&claude(40.0, 100.0, 0.0)), "opus");
    assert_eq!(state(&rec), ("scheduled", FRIDAY, FRIDAY + MINUTE));
    store.continues.insert("a1".into(), rec.unwrap());
    // The week reads a hair under full, and the session full.
    let session = claude(100.0, 99.4, 0.0);
    let (rec, _) = at(&store, TEN_10S + 6 * MINUTE, Some(&session), "opus");
    assert_eq!(state(&rec), ("scheduled", FRIDAY, FRIDAY + MINUTE));
}

#[test]
fn a_restart_past_the_reset_still_continues_once_from_the_file() {
    let dir = std::env::temp_dir().join(format!("obs-plan-reset-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = store::path(&dir, "k");
    let (rec, _) = at(
        &Store::default(),
        TEN_10S,
        Some(&claude(100.0, 40.0, 0.0)),
        "opus",
    );
    store::change(&path, |s| {
        s.continues.insert("a1".into(), rec.unwrap());
    })
    .unwrap();
    // A new process three hours on, with no plan read yet.
    let back = store::read(&path);
    let (rec, send) = at(&back, NOON + 3 * HOUR, None, "opus");
    assert_eq!((state(&rec), send), (("sent", NOON, NOON + MINUTE), true));
    // One that wasn't known stays so.
    let (rec, _) = at(&Store::default(), TEN_10S, None, "opus");
    store::change(&path, |s| {
        s.continues.insert("a1".into(), rec.unwrap());
    })
    .unwrap();
    let back = store::read(&path);
    std::fs::remove_dir_all(&dir).unwrap();
    let (rec, send) = at(&back, NOON + 3 * HOUR, None, "opus");
    assert_eq!((state(&rec), send), (("unknown", 0, 0), false));
}

#[test]
fn a_time_in_the_message_wins_and_the_plan_isnt_asked() {
    let t = thread("a1", "claude");
    let said = Stop {
        at: TEN_10S,
        text: "You've hit your limit · resets 3pm (America/New_York)".into(),
    };
    let asked = |_: &Stop| -> Says { panic!("asked the plan") };
    let store = Store::default();
    let (rec, _) = plan::continuation(&store, &t, Some(&said), TEN, TEN_10S, &ny, &asked);
    let three = 1_797_192_000_000;
    assert_eq!(state(&rec), ("scheduled", three, three + MINUTE));
}

#[test]
fn the_switches_and_your_own_words_hold_with_the_plans_time_too() {
    let full = claude(100.0, 40.0, 0.0);
    let due = NOON + 2 * MINUTE;
    // Known before its reset, for it to be due after.
    let mut store = Store::default();
    let (rec, _) = at(&store, TEN_10S, Some(&full), "opus");
    store.continues.insert("a1".into(), rec.unwrap());
    let mut mine = store.clone();
    let opts = ThreadOpts {
        no_compact: false,
        no_continue: true,
    };
    mine.threads.insert("a1".into(), opts);
    let (rec, send) = at(&mine, due, None, "opus");
    assert_eq!(
        (state(&rec), send),
        (("skipped", NOON, NOON + MINUTE), false)
    );
    let off = Store {
        auto_continue: false,
        ..store.clone()
    };
    let (rec, send) = at(&off, due, None, "opus");
    assert_eq!((rec.unwrap().why.as_deref(), send), (Some("off"), false));
    // You wrote to it since.
    let t = thread("a1", "claude");
    let plan = |_: &Stop| Says::Resets {
        read: TEN,
        at: NOON,
    };
    let wrote = plan::continuation(&store, &t, Some(&vague()), TEN + HOUR, due, &ny, &plan);
    assert_eq!(wrote, (None, false));
    // One not known: Don't, and back on, never reads as scheduled.
    let (rec, _) = at(&Store::default(), TEN_10S, None, "opus");
    let mut rec = rec.unwrap();
    plan::switch(&mut rec, false, "off for this thread");
    assert_eq!(rec.state, "skipped");
    plan::switch(&mut rec, true, "off for this thread");
    assert_eq!((rec.state.as_str(), rec.at), ("unknown", 0));
}

#[test]
fn a_codex_thread_goes_by_codexs_windows() {
    let t = thread("c1", "codex");
    let stop = Stop {
        at: TEN_10S,
        text: "You've hit your usage limit. Upgrade to Pro.".into(),
    };
    let codex = Provider {
        provider: "codex",
        windows: Windows {
            session: w(100.0, 300, NOON),
            weekly: w(61.0, WEEK, FRIDAY),
            ..Windows::default()
        },
        ..claude(0.0, 0.0, 0.0)
    };
    let plan = |s: &Stop| says(&codex, s.at, on_fable(&s.text, Some("gpt-6")));
    let store = Store::default();
    let (rec, _) = plan::continuation(&store, &t, Some(&stop), TEN, TEN_10S, &ny, &plan);
    assert_eq!(state(&rec), ("scheduled", NOON, NOON + MINUTE));
}
