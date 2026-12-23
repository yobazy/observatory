// Auto-continue: when a limit resets, and who is sent "Continue…" after it.
use super::context::Stop;
use super::plan;
use super::rules::{parse_reset, MINUTE};
use super::store::{self, Store};
use super::tests::{thread, TEN, TEN_10S};
use crate::limits::full::Says;

/// New York is five hours behind in December; no zone reads as UTC here.
pub(super) fn ny(zone: Option<&str>, _at: i64) -> Option<i64> {
    match zone {
        Some("America/New_York") => Some(-5 * 60 * MINUTE),
        Some(_) => None,
        None => Some(0),
    }
}

/// A plan that isn't known.
pub(super) fn none(_: &Stop) -> Says {
    Says::Unknown
}

#[test]
fn a_limit_line_says_when_it_resets() {
    let at8pm = 1_797_192_000_000; // 2026-12-13T20:00Z, 3pm in New York
    let seen = TEN_10S;
    assert_eq!(
        parse_reset(
            "You've hit your limit · resets 3pm (America/New_York)",
            seen,
            &ny
        ),
        Some(at8pm)
    );
    assert_eq!(
        parse_reset(
            "Claude usage limit reached. Your limit will reset at 3pm (America/New_York).",
            seen,
            &ny
        ),
        Some(at8pm)
    );
    assert_eq!(
        parse_reset("Claude AI usage limit reached|1797192000", seen, &ny),
        Some(at8pm)
    );
    assert_eq!(
        parse_reset(
            "■ You've hit your usage limit. Upgrade to Pro, or try again in 2 hours 5 minutes.",
            seen,
            &ny
        ),
        Some(seen + 125 * MINUTE)
    );
    assert_eq!(
        parse_reset("try again in 4d 21h", seen, &ny),
        Some(seen + (4 * 24 + 21) * 60 * MINUTE)
    );
    // A time already past today is tomorrow's.
    let four_pm = 1_797_177_600_000; // 16:00Z
    assert_eq!(
        parse_reset("try again at 3:05 PM", four_pm, &ny),
        Some(1_797_260_700_000)
    );
    // A date.
    let sep29 = 1_790_683_200_000; // 2026-09-29T12:00Z
    assert_eq!(
        parse_reset("5-hour limit reached ∙ resets Sep 30, 9am", sep29, &ny),
        Some(1_790_758_800_000)
    );
    // Codex 0.180's own, for a reset on another day.
    let later = "You’ve hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits or try again at Dec 27th, 2026 5:21 PM.";
    assert_eq!(parse_reset(later, seen, &ny), Some(1_798_392_060_000));
    for (th, day) in [("21st", 21), ("22nd", 22), ("23rd", 23)] {
        let line = format!("try again at Dec {th}, 2026 5:21 PM");
        let want = 1_798_392_060_000 - (27 - day) * 86_400_000;
        assert_eq!(parse_reset(&line, seen, &ny), Some(want), "{th}");
    }
    assert_eq!(
        parse_reset("the build failed: rate limit on the registry", seen, &ny),
        None
    );
}

#[test]
fn a_stopped_thread_is_continued_once_a_minute_after_its_reset() {
    let t = thread("a1", "claude");
    let stop = Stop {
        at: TEN_10S,
        text: "Claude AI usage limit reached|1797192000".into(),
    };
    let mut store = Store::default();
    let reset = 1_797_192_000_000;
    let (rec, send) = plan::continuation(&store, &t, Some(&stop), TEN, reset, &ny, &none);
    let rec = rec.unwrap();
    assert_eq!(
        (rec.state.as_str(), rec.at, rec.reset_at, send),
        ("scheduled", reset + MINUTE, reset, false)
    );
    let (rec, send) = plan::continuation(&store, &t, Some(&stop), TEN, reset + MINUTE, &ny, &none);
    let rec = rec.unwrap();
    assert_eq!(
        (rec.state.as_str(), rec.sent_at, send),
        ("sent", Some(reset + MINUTE), true)
    );
    store.continues.insert("a1".into(), rec);
    let (rec, send) =
        plan::continuation(&store, &t, Some(&stop), TEN, reset + 5 * MINUTE, &ny, &none);
    assert_eq!((rec.unwrap().state.as_str(), send), ("sent", false), "once");
    // It moved on: the record goes.
    assert_eq!(
        plan::continuation(&store, &t, None, TEN, reset + 6 * MINUTE, &ny, &none),
        (None, false)
    );
}

#[test]
fn a_continue_is_skipped_when_you_wrote_since_or_turned_it_off() {
    let t = thread("a1", "claude");
    let stop = Stop {
        at: TEN_10S,
        text: "resets 3pm (America/New_York)".into(),
    };
    let late = 1_797_192_000_000 + 2 * MINUTE;
    let store = Store::default();
    // You wrote to it after it stopped (the log or nebula's prompt list).
    assert_eq!(
        plan::continuation(&store, &t, Some(&stop), TEN_10S + 1, late, &ny, &none),
        (None, false)
    );
    let mut typed = t.clone();
    typed.last_prompt_at = TEN_10S + 1;
    assert_eq!(
        plan::continuation(&store, &typed, Some(&stop), TEN, late, &ny, &none),
        (None, false)
    );
    // Off for this thread: shown as off, not sent; back on, scheduled again.
    let mut off = Store::default();
    off.threads.insert(
        "a1".into(),
        store::ThreadOpts {
            no_compact: false,
            no_continue: true,
        },
    );
    let (rec, send) = plan::continuation(&off, &t, Some(&stop), TEN, late, &ny, &none);
    let mut rec = rec.unwrap();
    assert_eq!(
        (rec.state.as_str(), rec.why.as_deref(), send),
        ("skipped", Some("off for this thread"), false)
    );
    plan::switch(&mut rec, true, "off for this thread");
    assert_eq!(rec.state, "scheduled");
    // Off for the machine.
    let all_off = Store {
        auto_continue: false,
        ..Store::default()
    };
    let (rec, send) = plan::continuation(&all_off, &t, Some(&stop), TEN, late, &ny, &none);
    assert_eq!((rec.unwrap().why.as_deref(), send), (Some("off"), false));
}

#[test]
fn a_sleeping_codex_thread_is_still_continued_after_the_serve_restarts() {
    let mut t = thread("c1", "codex");
    t.alive = false;
    let stop = Stop {
        at: TEN_10S,
        text: "You've hit your usage limit. Upgrade to Pro, or try again in 2 hours.".into(),
    };
    let mut store = Store::default();
    let (rec, _) = plan::continuation(&store, &t, Some(&stop), TEN, TEN_10S, &ny, &none);
    let rec = rec.unwrap();
    assert_eq!(rec.state, "scheduled");
    store.continues.insert("c1".into(), rec.clone());
    // A new process, the thread asleep: its log still says the stop.
    let (rec, send) = plan::continuation(&store, &t, Some(&stop), TEN, rec.at, &ny, &none);
    assert_eq!((rec.unwrap().state.as_str(), send), ("sent", true));
}
