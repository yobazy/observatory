use super::check::{self, judge, named};
use super::measures::{Moved, Which};
use super::store::{self, Check, Chose, Kept, Suggestion};
use super::tests::{keep_tasks, review_of, suggestion, task, Dir, HOUR, NOW};
use super::*;

fn sat() -> Which {
    Which {
        id: "sat".into(),
        agent: None,
    }
}

/// `a_day` tasks a day for `days` days either side of `NOW`.
fn around(days: i64, a_day: i64, before: i64, after: i64) -> Noted {
    let mut tasks = Vec::new();
    for i in 0..days * a_day {
        let t = i * DAY_MS / a_day + 60_000;
        tasks.push(task(NOW - t, "claude", before + i * 1_000));
        tasks.push(task(NOW + t, "claude", after + i * 1_000));
    }
    Noted {
        tasks,
        events: Vec::new(),
    }
}

#[test]
fn a_fix_helped_only_when_its_number_really_came_down() {
    let after = NOW + 4 * WEEK;
    let is = |n: Noted, weeks| judge(&sat(), NOW, weeks, &n, after);
    let helped = is(around(7, 3, 9 * HOUR, HOUR), 1);
    assert_eq!((helped.moved, helped.weeks), (Moved::Better, 1));
    assert!(helped.was > helped.is);
    // Within the noise, and the other way.
    let noise = around(7, 3, 9 * HOUR, 9 * HOUR - HOUR / 2);
    assert_eq!(is(noise, 1).moved, Moved::Same);
    assert_eq!(is(around(7, 3, HOUR, 9 * HOUR), 1).moved, Moved::Worse);
    // Too few in a week, enough in two; and never enough.
    let few = is(around(6, 1, 9 * HOUR, HOUR), 1);
    assert_eq!(few.moved, Moved::Better);
    let slow = || {
        let mut n = around(28, 1, 9 * HOUR, HOUR);
        n.tasks.retain(|t| (t.t / DAY_MS) % 2 == 0);
        n
    };
    assert_eq!(is(slow(), 1).moved, Moved::TooFew);
    let later = is(slow(), 4);
    assert_eq!((later.moved, later.weeks), (Moved::Better, 2));
    let none = is(around(1, 2, 9 * HOUR, HOUR), 4);
    assert_eq!((none.moved, none.weeks), (Moved::TooFew, 4));
}

fn kept(s: Suggestion) -> Kept {
    let mut k = Kept::default();
    k.settings.on = true;
    k.reviews = vec![review_of(NOW - WEEK, store::End::Read, vec![s])];
    k
}

#[test]
fn a_merge_says_its_in_and_it_is_checked_a_week_later() {
    assert_eq!(
        named("x\n Weekly review: 12-1 \r\ny").as_deref(),
        Some("12-1")
    );
    assert_eq!(named("Weekly review: `12-1`").as_deref(), Some("12-1"));
    assert_eq!(named("Weekly review: see <b>\nThe Weekly review: 1"), None);

    let dir = Dir::new("check");
    let at = dir.at();
    // Around the merge, ten days before now.
    let mut noted = around(7, 3, 9 * HOUR, HOUR);
    for t in &mut noted.tasks {
        (t.from, t.t) = (t.from - 10 * DAY_MS, t.t - 10 * DAY_MS);
    }
    keep_tasks(&at.metrics, &noted.tasks);
    store::change(&at.dir, |k| *k = kept(suggestion("7-1"))).unwrap();
    let act = |b: Value| super::act(&at, &b, NOW).unwrap();
    let one = |p: &Value| p["reviews"][0]["suggestions"][0].clone();
    let merged = NOW - 10 * DAY_MS;
    let ship = json!({ "do": "shipped", "id": "7-1", "at": merged, "pr": 12 });
    // Not picked, or nothing of its: nothing to check.
    assert_eq!(one(&act(ship.clone()))["shipped"], Value::Null);
    act(json!({ "do": "shipped", "id": "8-1", "at": merged }));
    act(json!({ "do": "choose", "id": "7-1", "choice": "picked" }));
    let s = one(&act(ship.clone()));
    assert_eq!(
        (s["shipped"].as_i64(), s["pr"].as_u64()),
        (Some(merged), Some(12))
    );

    let look = |now: i64| check::run(&at, &store::read(&at.dir).unwrap(), now).unwrap();
    // The week is over, but what a Mac noted in it may still come.
    look(merged + WEEK + DAY_MS);
    assert_eq!(one(&page(&at, NOW).unwrap())["check"], Value::Null);
    look(NOW);
    let done = one(&page(&at, NOW).unwrap());
    assert_eq!(done["check"]["moved"], "better");
    // A page from before can't take back what's in, nor lose what came of it.
    for c in [json!(null), json!("rejected")] {
        let stale = json!({ "do": "choose", "id": "7-1", "choice": c });
        assert!(super::act(&at, &stale, NOW).is_err());
    }
    assert_eq!(one(&page(&at, NOW).unwrap()), done);
    // Told of again, it's the same one; a later merge is another try.
    assert_eq!(one(&act(ship))["check"], done["check"]);
    let again = one(&super::act(
        &at,
        &json!({ "do": "shipped", "id": "7-1", "at": NOW + 1 }),
        NOW + 2,
    )
    .unwrap());
    assert_eq!(again["check"], Value::Null);
    assert_eq!(again["tries"][0]["moved"], "better");
}

fn change(applied: Option<i64>, reverted: Option<i64>) -> store::Change {
    store::Change {
        file: "/x/CLAUDE.md".into(),
        old: "a".into(),
        new: "b".into(),
        hash: String::new(),
        project: None,
        applied,
        reverted,
        around: None,
    }
}

#[test]
fn a_change_approved_before_it_was_checked_is_in_since_then() {
    let dir = Dir::new("older");
    let at = dir.at();
    let mut s = suggestion("7-1");
    s.chose = Some(Chose::Picked);
    s.change = Some(change(Some(NOW), None));
    // As it was kept then: with none of the later fields.
    let mut old = serde_json::to_value(kept(s)).unwrap();
    let one = old["reviews"][0]["suggestions"][0].as_object_mut().unwrap();
    for k in ["shipped", "pr", "check", "tries"] {
        one.remove(k);
    }
    std::fs::write(at.dir.join("week.json"), old.to_string()).unwrap();
    let mut now = store::read(&at.dir).unwrap();
    assert_eq!(now.suggestion("7-1").unwrap().shipped, Some(NOW));
}

#[test]
fn a_merge_undone_later_has_its_two_weeks() {
    let dir = Dir::new("undone");
    let at = dir.at();
    let mut s = suggestion("7-1");
    (s.which.id, s.chose, s.shipped) = ("undone".into(), Some(Chose::Picked), Some(NOW));
    store::change(&at.dir, |k| *k = kept(s)).unwrap();
    let looked = |days: i64| {
        let k = store::read(&at.dir).unwrap();
        check::run(&at, &k, NOW + days * DAY_MS).unwrap();
        let mut k = store::read(&at.dir).unwrap();
        let check = k.suggestion("7-1").unwrap().check.is_some();
        check
    };
    assert!(!looked(20));
    assert!(looked(21));
}

#[test]
fn an_answered_idea_returns_only_when_its_number_is_worse_than_then() {
    let dir = Dir::new("again");
    let at = dir.at();
    let noted = around(7, 3, HOUR, 9 * HOUR);
    keep_tasks(&at.metrics, &noted.tasks);
    let now = NOW + WEEK;
    let worse = |s: &Suggestion, then: i64| check::worse_since(&at.metrics, s, then, now);
    let mut s = suggestion("7-1");
    s.chose = Some(Chose::Rejected);
    assert!(worse(&s, NOW));
    // Nothing kept from then, so nothing shows it's worse.
    assert!(!worse(&s, NOW - 5 * WEEK));
    // Under way, then checked.
    s.chose = Some(Chose::Picked);
    assert!(!worse(&s, NOW));
    // Put back before anybody could know.
    s.change = Some(change(Some(NOW - DAY_MS), Some(NOW)));
    assert!(worse(&s, 0));
    s.change = None;
    s.check = Some(Check {
        at: NOW,
        weeks: 1,
        moved: Moved::Better,
        was: None,
        is: None,
        seen: true,
    });
    assert!(worse(&s, 0));
}
