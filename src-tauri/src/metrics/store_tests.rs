// The store's tests (S79): days, batch ids and retention. The summary's
// and the report's are in tests.rs.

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
fn a_batch_goes_to_its_events_days_and_a_repeated_batch_once() {
    let dir = temp("append");
    let yesterday = DAY - 3_600_000;
    let events = vec![
        ev(NOW),
        ev(yesterday),
        with(NOW, "n", json!("Fix the bug")),
        ev(NOW + 1),
    ];
    let done = append(&dir, Some("batch01"), &events, Some("Bazil's Mac"), NOW).unwrap();
    assert_eq!(
        done,
        Appended {
            kept: 3,
            dropped: 1,
            duplicate: false
        }
    );
    let today = fs::read_to_string(dir.join("2026-12-12.jsonl")).unwrap();
    assert_eq!(today.lines().count(), 2);
    assert_eq!(
        fs::read_to_string(dir.join("2026-12-11.jsonl"))
            .unwrap()
            .lines()
            .count(),
        1
    );
    // A phone's event names no machine of its own, and its version is its own.
    assert!(!today.contains("bazil-s-mac") && !today.contains("\"v\""));

    let again = append(&dir, Some("batch01"), &events, None, NOW).unwrap();
    assert_eq!(
        again,
        Appended {
            kept: 0,
            dropped: 0,
            duplicate: true
        }
    );
    assert_eq!(
        fs::read_to_string(dir.join("2026-12-12.jsonl"))
            .unwrap()
            .lines()
            .count(),
        2
    );

    // A desktop's event is filled in with this build's version and machine.
    let desk = json!({ "t": NOW, "app": "desktop", "sid": "d1", "k": "screen", "n": "sessions", "ms": 900 });
    append(&dir, None, &[desk], Some("Bazil's Mac"), NOW).unwrap();
    let last: Value = serde_json::from_str(
        fs::read_to_string(dir.join("2026-12-12.jsonl"))
            .unwrap()
            .lines()
            .last()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(last["m"], "bazil-s-mac");
    assert_eq!(last["v"], env!("CARGO_PKG_VERSION"));
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a_batch_sent_again_after_a_restart_is_still_taken_once() {
    let dir = temp("restart");
    let events = vec![ev(NOW)];
    append(&dir, Some("bkeep01"), &events, None, NOW).unwrap();
    // A new server: nothing in memory, only what's in the folder.
    WRITING.lock().unwrap().clear();
    let again = append(&dir, Some("bkeep01"), &events, None, NOW).unwrap();
    assert!(again.duplicate);
    let today = fs::read_to_string(dir.join("2026-12-12.jsonl")).unwrap();
    assert_eq!(today.lines().count(), 1);
    // The ids file isn't read as a day.
    let s = summarize(
        &read(&dir, NOW - 7 * DAY_MS, NOW),
        7,
        NOW - 7 * DAY_MS,
        NOW,
        None,
        None,
    );
    assert_eq!(s.events, 1);
}

#[test]
fn a_day_past_90_goes_on_the_next_write_and_day_89_stays() {
    let dir = temp("retention");
    fs::create_dir_all(&dir).unwrap();
    let old = |days: i64| dir.join(format!("{}.jsonl", day_of(NOW - days * DAY_MS)));
    for d in [89, 90, 91, 200] {
        fs::write(old(d), "{}\n").unwrap();
    }
    fs::write(dir.join("outbox.jsonl"), "{}\n").unwrap();
    append(&dir, None, &[ev(NOW)], None, NOW).unwrap();
    assert!(old(89).exists() && old(90).exists());
    assert!(!old(91).exists() && !old(200).exists());
    assert!(dir.join("outbox.jsonl").exists(), "only days are pruned");
    let _ = fs::remove_dir_all(&dir);
}
