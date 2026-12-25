//! The counting (book.rs), driven as the watcher drives it, with fixed times.

use super::book::{Book, Ended, Seen, SeenThread};
use super::github::Pull;
use super::watch::settings;
use serde_json::json;

const T: i64 = 1_798_000_000_000;
const MIN: i64 = 60_000;

fn thread(status: &str, changed: i64, sent: &[(i64, bool)]) -> SeenThread {
    SeenThread {
        id: "a1".into(),
        agent: "claude".into(),
        model: Some("claude-opus-5-6".into()),
        effort: Some("high".into()),
        status: status.into(),
        changed,
        made: T,
        sent: sent.to_vec(),
    }
}

fn tree(threads: Vec<SeenThread>) -> Vec<Seen> {
    vec![Seen {
        id: "w1".into(),
        branch: "fix-login".into(),
        repo: "/repo".into(),
        threads,
    }]
}

fn pull(number: u64, over: Option<(i64, bool)>, reviews: &[(i64, bool)]) -> Pull {
    Pull {
        number,
        branch: "fix-login".into(),
        made: T,
        over,
        commit: Some("c1".into()),
        reviews: reviews.to_vec(),
        fixes: None,
    }
}

/// A book that began watching before the thread did.
fn book() -> Book {
    Book {
        since: T - 1,
        ..Book::default()
    }
}

fn ask(b: &mut Book, pulls: &[Pull], now: i64) -> Vec<Ended> {
    b.pulls("pc", "/repo", "github.com/acme/shop", pulls, now)
}

#[test]
fn a_task_is_counted_from_its_first_message_to_its_merge() {
    let mut b = book();
    let first = (T + 1_000, true);
    b.look(&tree(vec![thread("fresh", T, &[])]), T + 1);
    b.look(
        &tree(vec![thread("running", T + 1_000, &[first])]),
        T + 5_000,
    );
    // Waits ten minutes for you, then two seconds for a rule.
    let at = |m: i64| T + m * MIN;
    b.look(
        &tree(vec![thread("needs_feedback", at(10), &[first])]),
        at(10),
    );
    b.look(&tree(vec![thread("running", at(20), &[first])]), at(20));
    b.look(
        &tree(vec![thread("needs_feedback", at(25), &[first])]),
        at(25),
    );
    b.look(
        &tree(vec![thread("running", at(25) + 2_000, &[first])]),
        at(25) + 2_000,
    );
    b.look(&tree(vec![thread("finished", at(30), &[first])]), at(30));
    assert!(ask(&mut b, &[pull(7, None, &[])], at(31)).is_empty());
    // You send it back, a lead nudges it, and it fails a review, then passes.
    let sent = [first, (at(40), true), (at(50), false)];
    b.look(&tree(vec![thread("running", at(40), &sent[..2])]), at(40));
    b.look(&tree(vec![thread("finished", at(50), &sent)]), at(50));
    let reviews = [(at(45), false), (at(55), true)];
    let merged = pull(7, Some((at(70), true)), &reviews);
    let got = ask(&mut b, &[merged], at(75));
    assert_eq!(got.len(), 1);
    let r = &got[0].row;
    assert_eq!((r.end.as_str(), r.pr, r.whole), ("merged", Some(7), true));
    assert_eq!((r.from, r.t), (T, at(70)));
    assert_eq!((r.waits, r.wait_ms), (1, 10 * MIN));
    // 10 less the first second, 5, 5 less two seconds, and 10 minutes.
    assert_eq!(r.work_ms, 30 * MIN - 3_000);
    assert_eq!((r.said, r.back, r.nudged), (1, 1, 1));
    assert_eq!((r.reviews, r.fails), (2, 1));
    // It passed after it stopped, so it sat from there.
    assert_eq!(r.sat_ms, 15 * MIN);
    assert_eq!(r.model.as_deref(), Some("claude-opus-5-6"));
}

#[test]
fn answering_what_it_asked_isnt_sending_it_back() {
    let mut b = book();
    let first = (T, true);
    b.look(&tree(vec![thread("running", T, &[first])]), T + 1);
    ask(&mut b, &[pull(7, None, &[])], T + 2);
    b.look(
        &tree(vec![thread("needs_feedback", T + MIN, &[first])]),
        T + MIN,
    );
    let answered = [first, (T + 2 * MIN, true)];
    b.look(
        &tree(vec![thread("running", T + 2 * MIN, &answered)]),
        T + 2 * MIN,
    );
    let got = ask(
        &mut b,
        &[pull(7, Some((T + 3 * MIN, true)), &[])],
        T + 4 * MIN,
    );
    assert_eq!((got[0].row.said, got[0].row.back), (1, 0));
    // Still at work when it merged: it never sat.
    assert_eq!(got[0].row.sat_ms, 0);
}

#[test]
fn a_worktree_gone_right_after_its_merge_still_counts_as_merged() {
    let mut b = book();
    b.look(&tree(vec![thread("running", T, &[])]), T + 1);
    b.look(&tree(vec![thread("finished", T + MIN, &[])]), T + MIN);
    b.look(&[], T + 3 * MIN);
    // Nothing ends until GitHub has been asked.
    assert_eq!(b.repos(), ["/repo"]);
    let got = ask(
        &mut b,
        &[pull(7, Some((T + 2 * MIN, true)), &[])],
        T + 4 * MIN,
    );
    assert_eq!(got[0].row.end, "merged");
    assert_eq!(got[0].row.sat_ms, MIN);
    assert!(b.works.is_empty());
}

#[test]
fn a_worktree_gone_without_a_pull_request_ends_with_none() {
    let mut b = book();
    b.look(&tree(vec![thread("running", T, &[])]), T + 1);
    assert!(ask(&mut b, &[], T + 2).is_empty());
    b.look(&[], T + MIN);
    let got = ask(&mut b, &[], T + 2 * MIN);
    assert_eq!((got[0].row.end.as_str(), got[0].row.t), ("none", T + MIN));
    // One where nothing ever ran says nothing.
    b.look(&tree(vec![thread("fresh", T, &[])]), T + 1);
    b.look(&[], T + MIN);
    assert!(ask(&mut b, &[], T + 2 * MIN).is_empty());
    assert!(b.works.is_empty());
}

#[test]
fn the_next_pull_request_from_a_worktree_is_another_task() {
    let mut b = book();
    let first = (T, true);
    b.look(&tree(vec![thread("running", T, &[first])]), T + 1);
    let one = pull(7, Some((T + MIN, true)), &[]);
    let a = ask(&mut b, std::slice::from_ref(&one), T + 2 * MIN);
    // The same merge isn't told twice.
    assert!(ask(&mut b, std::slice::from_ref(&one), T + 3 * MIN).is_empty());
    let next = [first, (T + 4 * MIN, true)];
    b.look(&tree(vec![thread("running", T, &next)]), T + 4 * MIN);
    let two = pull(9, Some((T + 9 * MIN, true)), &[]);
    let c = ask(&mut b, &[one, two], T + 10 * MIN);
    assert_eq!((c[0].row.pr, c[0].row.from), (Some(9), T + MIN));
    assert_eq!(c[0].row.said, 1);
    assert_ne!(a[0].row.id, c[0].row.id);
    // Gone after that: its last stretch isn't a task without a pull request.
    b.look(&[], T + 11 * MIN);
    assert!(ask(&mut b, &[], T + 12 * MIN).is_empty());
    assert!(b.works.is_empty());
}

#[test]
fn one_under_way_before_the_watch_began_says_so() {
    let mut b = Book::default();
    let sent = [(T, true), (T + MIN, true)];
    b.look(&tree(vec![thread("running", T, &sent)]), T + 5 * MIN);
    let got = ask(
        &mut b,
        &[pull(7, Some((T + 6 * MIN, true)), &[])],
        T + 7 * MIN,
    );
    assert!(!got[0].row.whole);
    // What it was sent before isn't counted as said since.
    assert_eq!(got[0].row.said, 0);
}

#[test]
fn a_merge_is_kept_to_see_whether_it_is_undone_for_two_weeks() {
    let mut b = book();
    b.look(&tree(vec![thread("running", T, &[])]), T + 1);
    let got = ask(&mut b, &[pull(7, Some((T + MIN, true)), &[])], T + 2 * MIN);
    b.ended(&got[0], true, T + 2 * MIN);
    assert_eq!((b.merged.len(), b.unsent.len()), (1, 1));
    let mut later = Ended {
        repo: "/repo".into(),
        pull: None,
        row: got[0].row.clone(),
    };
    later.row.end = "none".into();
    b.ended(&later, false, T + 15 * 24 * 60 * MIN);
    assert_eq!((b.merged.len(), b.unsent.len()), (0, 1));
}

#[test]
fn it_goes_where_the_metrics_go() {
    let two = "pc=https://pc.example.ts.net:7443, mac=https://mac.example.ts.net:7443";
    let hub = |v: serde_json::Value| settings(&v).1;
    let mac = Some("https://mac.example.ts.net:7443".to_string());
    let pc = Some("https://pc.example.ts.net:7443".to_string());
    assert_eq!(hub(json!({ "machines": two })), pc);
    assert_eq!(hub(json!({ "machines": two, "metricsTo": "mac" })), mac);
    assert_eq!(hub(json!({ "machines": two, "metricsTo": "" })), None);
    assert_eq!(hub(json!({ "machines": two, "metricsTo": "gone" })), None);
    assert!(settings(&json!({})).0);
    assert!(!settings(&json!({ "keepMetrics": false })).0);
}

#[test]
fn a_task_ends_once_however_long_its_worktree_stays() {
    let mut b = book();
    let still = tree(vec![thread("finished", T + MIN, &[(T, true)])]);
    b.look(&tree(vec![thread("running", T, &[(T, true)])]), T + 1);
    b.look(&still, T + MIN);
    let merged = [pull(7, Some((T + 2 * MIN, true)), &[])];
    let got = ask(&mut b, &merged, T + 3 * MIN);
    assert_eq!(got[0].row.work_ms, MIN);
    for m in [10, 20, 30] {
        b.look(&still, T + m * MIN);
        assert!(ask(&mut b, &merged, T + m * MIN).is_empty());
    }
    // One with nothing up for review is a task under way until it goes.
    let mut b = book();
    b.look(&still, T + MIN);
    assert!(ask(&mut b, &[], T + 20 * MIN).is_empty());
}

#[test]
fn two_that_merged_between_asks_are_two_tasks() {
    let mut b = book();
    b.look(&tree(vec![thread("finished", T + MIN, &[])]), T + MIN);
    let one = pull(7, Some((T + 2 * MIN, true)), &[]);
    let got = ask(&mut b, &[pull(9, None, &[]), one.clone()], T + 5 * MIN);
    assert_eq!(got.iter().map(|e| e.row.pr).collect::<Vec<_>>(), [Some(7)]);
    let two = pull(9, Some((T + 6 * MIN, true)), &[]);
    let three = pull(11, Some((T + 8 * MIN, true)), &[]);
    let got = ask(&mut b, &[three, one, two], T + 9 * MIN);
    let is: Vec<_> = got.iter().map(|e| (e.row.pr, e.row.from)).collect();
    assert_eq!(is, [(Some(9), T + 2 * MIN), (Some(11), T + 6 * MIN)]);
    // Whose work was which isn't known, so only one counts as watched.
    assert_eq!((got[0].row.whole, got[1].row.whole), (true, false));
}

#[test]
fn one_closed_for_another_is_the_same_task() {
    let mut b = book();
    b.look(&tree(vec![thread("finished", T + MIN, &[])]), T + MIN);
    let closed = pull(7, Some((T + 2 * MIN, false)), &[]);
    assert!(ask(&mut b, &[closed.clone(), pull(9, None, &[])], T + 3 * MIN).is_empty());
    let got = ask(
        &mut b,
        &[closed, pull(9, Some((T + 5 * MIN, true)), &[])],
        T + 6 * MIN,
    );
    assert_eq!((got.len(), got[0].row.pr, got[0].row.from), (1, Some(9), T));
}

#[test]
fn its_pull_request_is_known_after_it_moves_to_another_branch() {
    let mut b = book();
    b.look(&tree(vec![thread("running", T, &[])]), T + 1);
    ask(&mut b, &[pull(7, None, &[])], T + MIN);
    let mut moved = tree(vec![thread("finished", T + MIN, &[])]);
    moved[0].branch = "HEAD".into();
    b.look(&moved, T + 2 * MIN);
    let got = ask(
        &mut b,
        &[pull(7, Some((T + 3 * MIN, true)), &[])],
        T + 4 * MIN,
    );
    assert_eq!(got[0].row.pr, Some(7));
}

#[test]
fn a_thread_deleted_beside_another_stops_there() {
    let mut b = book();
    let mut other = thread("running", T, &[]);
    other.id = "a2".into();
    let one = || thread("finished", T + MIN, &[]);
    b.look(&tree(vec![one(), other]), T + MIN);
    b.look(&tree(vec![one()]), T + 5 * MIN);
    let got = ask(
        &mut b,
        &[pull(7, Some((T + 9 * MIN, true)), &[])],
        T + 10 * MIN,
    );
    assert_eq!((got[0].row.work_ms, got[0].row.sat_ms), (5 * MIN, 4 * MIN));
}
