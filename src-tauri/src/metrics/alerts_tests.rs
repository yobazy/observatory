use super::alerts::{look, open, put_away, to_push, told_here, Alert};
use super::{append, DAY_MS};
use serde_json::{json, Value};

const NOW: i64 = 1_800_000_000_000;
const HOUR: i64 = 3_600_000;

fn error(at: i64, v: &str) -> Value {
    json!({ "t": at, "app": "desktop", "sid": "s", "k": "error", "n": "js", "kind": "uncaught", "v": v, "from": "inbox" })
}

fn used(at: i64) -> Value {
    json!({ "t": at, "app": "desktop", "sid": "s", "k": "screen", "n": "reader" })
}

/// `today` errors in the last day, and so many on each day before it.
fn week(today: usize, before: &[usize]) -> Vec<Value> {
    let mut out: Vec<Value> = (0..today)
        .map(|i| error(NOW - i as i64 * 1_000, "0.28.0"))
        .collect();
    for (d, n) in before.iter().enumerate() {
        let at = NOW - (d as i64 + 1) * DAY_MS - HOUR;
        out.push(used(at));
        out.extend((0..*n).map(|i| error(at + i as i64, "0.27.0")));
    }
    out
}

fn told(today: usize, before: &[usize]) -> Vec<Alert> {
    look(Vec::new(), &week(today, before), NOW)
}

#[test]
fn a_jump_and_a_new_one_that_repeats_are_told_and_nothing_else_is() {
    let jump = told(41, &[2, 4, 3, 0]);
    assert_eq!(jump.len(), 1);
    let a = &jump[0];
    assert_eq!((a.count, a.usual, a.fresh), (41, 3, false));
    assert_eq!(a.version.as_deref(), Some("0.28.0"));
    assert_eq!(
        (a.screens[0].name.as_str(), a.screens[0].count),
        ("inbox", 41)
    );

    let new = told(6, &[0, 0, 0]);
    assert_eq!((new.len(), new[0].fresh, new[0].usual), (1, true, 0));

    // A steady rate, a single one, a few more than usual, and days too few.
    assert!(told(12, &[11, 9, 12, 10]).is_empty());
    assert!(told(1, &[0, 0, 0, 0]).is_empty());
    assert!(told(9, &[1, 0, 1]).is_empty());
    assert!(told(300, &[0, 0]).is_empty());
}

#[test]
fn one_very_bad_day_before_doesnt_hide_the_next() {
    assert_eq!(told(60, &[1, 320, 2, 0, 1]).len(), 1);
}

#[test]
fn it_isnt_told_again_until_it_was_quiet_for_a_week_or_a_later_version_has_it_far_more() {
    let first = told(20, &[0, 0, 0]);
    let same = look(first.clone(), &week(90, &[0, 0, 0]), NOW + HOUR);
    assert_eq!(same.len(), 1);
    assert_eq!(
        (same[0].id.clone(), same[0].count),
        (first[0].id.clone(), 20)
    );

    let mut later = week(0, &[0, 0, 0]);
    later.extend((0..59).map(|i| error(NOW - i, "0.28.1")));
    assert_eq!(look(first.clone(), &later, NOW + HOUR)[0].id, first[0].id);
    later.push(error(NOW, "0.28.1"));
    let again = look(first.clone(), &later, NOW + HOUR);
    assert_eq!((again.len(), again[0].count), (1, 60));
    assert_ne!(again[0].id, first[0].id);

    // Far more than was told, though the days since were bad too.
    let mut bad = week(0, &[25, 25, 25]);
    bad.extend((0..61).map(|i| error(NOW - i, "0.28.1")));
    let again = look(first.clone(), &bad, NOW + HOUR);
    assert_eq!((again.len(), again[0].count), (1, 61));
    assert_ne!(again[0].id, first[0].id);

    // Quiet for a week: gone, and told afresh when it's back.
    let on = NOW + 9 * DAY_MS;
    let mut back: Vec<Value> = (1..6).map(|d| used(on - d * DAY_MS - HOUR)).collect();
    assert!(look(first.clone(), &back, on).is_empty());
    back.extend((0..5).map(|i| error(on - i, "0.28.0")));
    let again = look(first.clone(), &back, on);
    assert_eq!((again.len(), again[0].count, again[0].at), (1, 5, on));
}

#[test]
fn one_that_sends_its_metrics_elsewhere_doesnt_tell_of_its_own_app() {
    let mut all = told(20, &[0, 0, 0]);
    all.push(Alert {
        app: "phone".into(),
        ..all[0].clone()
    });
    let apps = |prefs: Value| {
        let here = told_here(all.clone(), &prefs);
        here.into_iter().map(|a| a.app).collect::<Vec<_>>()
    };
    let peer = json!([{ "name": "pc", "url": "https://pc.example.ts.net:7420" }]);
    assert_eq!(apps(json!({ "machineList": peer })), ["phone"]);
    assert_eq!(
        apps(json!({ "machineList": peer, "metricsTo": "" })),
        ["desktop", "phone"]
    );
    assert_eq!(apps(json!({})), ["desktop", "phone"]);
}

#[test]
fn put_away_it_stays_away_and_a_phone_is_told_once() {
    let dir = std::env::temp_dir().join(format!("obs-alerts-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    append(&dir, None, &week(20, &[0, 0, 0]), None, NOW).unwrap();
    let id = open(&dir, NOW).unwrap()[0].id.clone();
    assert_eq!(to_push(&dir, NOW).unwrap().len(), 1);
    assert!(to_push(&dir, NOW + 1).unwrap().is_empty());
    put_away(&dir, &id, NOW + 2).unwrap();
    assert!(open(&dir, NOW + HOUR).unwrap().is_empty());
    let _ = std::fs::remove_dir_all(&dir);
}
