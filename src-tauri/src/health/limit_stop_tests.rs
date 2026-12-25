// When a thread stopped at a limit may go on: by its plan as it reads now,
// and its message's time where the plan can't say.
use super::context::Stop;
use super::continue_tests::{none, ny};
use super::limit_stop::{by_plan, left, Left};
use super::plan;
use super::rules::MINUTE;
use super::store::{Continue, Store};
use super::tests::{thread, TEN, TEN_10S};
use crate::limits::full::{room, Room};
use crate::limits::{Provider, Status, Window, Windows};

const HOUR: i64 = 60 * MINUTE;
const DAY: i64 = 24 * HOUR;
/// When it stopped, and the reset its message names, three days on.
const STOP: i64 = TEN_10S;
const PRINTED: i64 = STOP + 3 * DAY;

fn full(read: i64, until: i64) -> Room {
    Room::Full { read, until }
}
fn free(read: i64) -> Room {
    Room::Free { read }
}

#[test]
fn a_full_plan_holds_whatever_the_message_said() {
    let now = PRINTED + HOUR;
    // The session it stopped at is over, and the week is full.
    let week = full(now - MINUTE, now + DAY);
    assert_eq!(
        left(week, STOP, Some(PRINTED), None, now),
        Left::Full(Some(now + DAY))
    );
    assert_eq!(left(full(now, 0), STOP, None, None, now), Left::Full(None));
}

#[test]
fn an_early_reset_is_seen_once_the_plan_was_full_or_has_had_time_to_count() {
    let soon = STOP + 5 * MINUTE;
    let early = |room, full_at, now| left(room, STOP, Some(PRINTED), full_at, now);
    // Read right after the stop, it may not count what stopped it yet.
    assert_eq!(early(free(soon), None, soon), Left::Full(Some(PRINTED)));
    assert_eq!(early(free(soon), Some(STOP + MINUTE), soon), Left::Room);
    let later = STOP + 16 * MINUTE;
    assert_eq!(early(free(later), None, later), Left::Room);
}

#[test]
fn a_plan_that_cant_be_read_goes_by_the_message() {
    let at = |printed, now| left(Room::Unknown, STOP, printed, None, now);
    assert_eq!(at(Some(PRINTED), PRINTED - 1), Left::Full(Some(PRINTED)));
    assert_eq!(at(Some(PRINTED), PRINTED), Left::Room);
    assert_eq!(at(None, PRINTED), Left::Unknown, "nothing goes on a guess");
}

fn window(minutes: u32, used_percent: f64, resets_at: i64) -> Option<Window> {
    Some(Window {
        used_percent,
        window_minutes: minutes.into(),
        resets_at: Some(resets_at as u64),
    })
}

#[test]
fn every_full_window_counts_but_fables_for_others() {
    let mut p = Provider {
        provider: "claude",
        status: Status::Ok,
        windows: Windows {
            session: window(300, 40.0, STOP + HOUR),
            weekly: window(10_080, 100.0, STOP + 2 * DAY),
            ..Windows::default()
        },
        plan: None,
        error: None,
        updated_at: (STOP + MINUTE) as u64,
    };
    let read = STOP + MINUTE;
    assert_eq!(room(&p, STOP, false), full(read, STOP + 2 * DAY));
    assert_eq!(
        room(&p, read + 1, false),
        Room::Unknown,
        "read before the stop"
    );
    p.windows.weekly = window(10_080, 3.0, STOP + 7 * DAY);
    assert_eq!(room(&p, STOP, false), free(read));
    p.windows.fable_weekly = window(10_080, 100.0, STOP + 4 * DAY);
    assert_eq!(room(&p, STOP, false), free(read));
    assert_eq!(room(&p, STOP, true), full(read, STOP + 4 * DAY));
    p.status = Status::Error;
    assert_eq!(room(&p, STOP, false), Room::Unknown);
}

/// A tick's worth: what plan.rs makes of the message, put right by the plan.
fn tick(store: &mut Store, room: Room, now: i64) -> (Continue, bool) {
    let stop = Stop {
        at: STOP,
        text: format!("Claude AI usage limit reached|{}", PRINTED / 1000),
    };
    let t = thread("a1", "claude");
    let (rec, send) = plan::continuation(store, &t, Some(&stop), TEN, now, &ny, &none);
    let prev = store.continues.get("a1").cloned();
    let (rec, send) = by_plan(prev.as_ref(), rec.expect("it's stopped"), send, room, now);
    store.continues.insert("a1".into(), rec.clone());
    (rec, send)
}

#[test]
fn an_early_reset_continues_the_thread_once_a_minute_after_it_is_seen() {
    let mut store = Store::default();
    let printed = PRINTED / 1000 * 1000;
    let (rec, send) = tick(&mut store, full(STOP + MINUTE, printed), STOP + MINUTE);
    assert_eq!(
        (rec.state.as_str(), rec.reset_at, send),
        ("scheduled", printed, false)
    );
    // An hour on it reads as empty, days before the message's time.
    let seen = STOP + HOUR;
    let (rec, send) = tick(&mut store, free(seen), seen);
    assert_eq!(
        (rec.state.as_str(), rec.reset_at, send),
        ("scheduled", seen, false)
    );
    // Kept over later readings, and over a restart.
    let text = serde_json::to_string(&store).unwrap();
    let mut store: Store = serde_json::from_str(&text).unwrap();
    let (rec, send) = tick(&mut store, free(seen + 30_000), seen + MINUTE);
    assert_eq!((rec.state.as_str(), send), ("sent", true));
    let (_, again) = tick(&mut store, free(seen + 30_000), seen + 2 * MINUTE);
    assert!(!again, "once");
}

#[test]
fn a_plan_never_seen_full_moves_nothing() {
    let mut store = Store::default();
    for at in [STOP + MINUTE, STOP + HOUR, STOP + DAY] {
        let (rec, send) = tick(&mut store, free(at), at);
        assert_eq!((rec.reset_at, send), (PRINTED / 1000 * 1000, false));
    }
}

#[test]
fn a_plan_still_full_at_the_messages_time_holds_the_continue() {
    let mut store = Store::default();
    let now = PRINTED + 2 * MINUTE;
    let until = PRINTED + DAY;
    let (rec, send) = tick(&mut store, full(now, until), now);
    assert_eq!(
        (rec.state.as_str(), rec.at, send),
        ("scheduled", until + MINUTE, false)
    );
    // The reading unreadable meanwhile, it goes by the message again.
    let (_, send) = tick(&mut store, Room::Unknown, now + MINUTE);
    assert!(send);
}
