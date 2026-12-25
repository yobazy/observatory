//! Home's part of the summary (home.rs).

use super::report::markdown;
use super::summary::summarize;
use super::DAY_MS;
use serde_json::{json, Value};

const NOW: i64 = 1_797_033_600_000;

fn ev(ago: i64, k: &str, n: &str, more: Value) -> Value {
    let mut e = json!({ "t": NOW - ago, "app": "desktop", "sid": "a1b2c3d4", "k": k, "n": n });
    for (key, v) in more.as_object().expect("fields") {
        e[key] = v.clone();
    }
    e
}

fn some() -> Vec<Value> {
    let hour = 3_600_000;
    vec![
        ev(hour, "action", "home.review", json!({ "via": "visual" })),
        ev(hour, "action", "home.review", json!({ "via": "text" })),
        ev(
            2 * DAY_MS,
            "action",
            "home.review",
            json!({ "via": "text" }),
        ),
        ev(hour, "timing", "home.first_pick", json!({ "ms": 4_000 })),
        ev(
            2 * DAY_MS,
            "timing",
            "home.first_pick",
            json!({ "ms": 8_000 }),
        ),
        ev(
            hour,
            "timing",
            "home.sent",
            json!({ "ms": 20_000, "from": "home" }),
        ),
        ev(
            2 * DAY_MS,
            "timing",
            "home.sent",
            json!({ "ms": 60_000, "from": "thread" }),
        ),
        ev(hour, "timing", "home.waited", json!({ "ms": 7_200_000 })),
        ev(hour, "action", "home.context", json!({ "ok": true })),
        ev(hour, "action", "home.later", json!({ "ok": true })),
        ev(hour, "action", "home.return", json!({ "kind": "early" })),
        ev(
            hour,
            "action",
            "home.preview_missing",
            json!({ "kind": "gone" }),
        ),
        ev(hour, "action", "home.send", json!({ "ok": true })),
        ev(
            hour,
            "action",
            "home.send",
            json!({ "ok": false, "step": "deliver" }),
        ),
        ev(
            hour,
            "action",
            "home.resume_open",
            json!({ "kind": "preview" }),
        ),
    ]
}

#[test]
fn homes_numbers_come_with_how_many_they_are_from() {
    let s = summarize(&some(), 7, NOW - 7 * DAY_MS, NOW, None, None);
    let h = s.home.clone().expect("Home was used");
    assert_eq!((h.reviews, h.visual, h.inline, h.with_thread), (3, 1, 1, 1));
    assert_eq!(
        (h.first_pick.count, h.first_pick.median_ms),
        (2, Some(4_000))
    );
    assert_eq!((h.sent.count, h.sent.p90_ms), (2, Some(60_000)));
    assert_eq!(h.waited.median_ms, Some(7_200_000));
    assert_eq!((h.context, h.later, h.returned_early), (1, 1, 1));
    assert_eq!((h.missing, h.sends, h.failed), (1, 2, 1));
    assert_eq!((h.resume_preview, h.resume_thread), (1, 0));
    // Your own time isn't something the app kept you waiting for.
    assert!(s.slowest.iter().all(|t| !t.name.starts_with("home.")));
    let md = markdown(&s);
    assert!(
        md.contains("1 of 3 (33%) answered without opening the thread"),
        "{md}"
    );
}

#[test]
fn a_week_is_told_by_the_day_and_a_month_by_the_week() {
    let week = summarize(&some(), 7, NOW - 7 * DAY_MS, NOW, None, None)
        .home
        .expect("home");
    assert_eq!(week.spans.len(), 7);
    let today = week.spans.last().expect("today");
    assert_eq!(
        (today.reviews, today.inline, today.sent.count),
        (2, 1, 1),
        "{today:?}"
    );
    let month = summarize(&some(), 30, NOW - 30 * DAY_MS, NOW, None, None)
        .home
        .expect("home");
    assert_eq!(month.spans.len(), 5);
    assert_eq!(month.spans[0].since, NOW - 30 * DAY_MS);
    assert_eq!(month.spans.iter().map(|s| s.reviews).sum::<usize>(), 3);
}

#[test]
fn a_home_never_used_has_no_numbers() {
    let other = [ev(1, "action", "home.quick", json!({ "ok": true }))];
    assert_eq!(
        summarize(&other, 7, NOW - 7 * DAY_MS, NOW, None, None).home,
        None
    );
}
