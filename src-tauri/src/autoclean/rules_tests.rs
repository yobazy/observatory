//! What stays and what goes, by nebula's and the apps' word (rules.rs).

use super::rules::{holds, stays, Tree};
use super::store::{Hold, Note};
use super::tests::{hold, tree, MIN, NOW};

fn why(change: impl FnOnce(&mut Tree)) -> Option<String> {
    let mut t = tree();
    change(&mut t);
    stays(&t, &[], NOW)
}

#[test]
fn threads_finished_for_30_minutes_let_it_go() {
    assert_eq!(why(|_| {}), None);
    let soon = "its threads finished less than 30 minutes ago";
    assert_eq!(
        why(|t| t.threads[1].changed_at = NOW - 29 * MIN).as_deref(),
        Some(soon)
    );
    // Archived ones have been put away; one just now may be brought back.
    assert_eq!(
        why(|t| {
            t.threads[0].archived = true;
            t.threads[0].archived_at = NOW - 31 * MIN;
            t.threads[0].status = "terminated".into();
        }),
        None
    );
    assert_eq!(
        why(|t| {
            t.threads[0].archived = true;
            t.threads[0].archived_at = NOW - MIN;
        })
        .as_deref(),
        Some(soon)
    );
}

#[test]
fn a_thread_still_at_it_keeps_the_worktree() {
    for (status, said) in [
        ("running", "Fix the cart is working"),
        ("needs_feedback", "Fix the cart is waiting on your answer"),
        ("fresh", "Fix the cart hasn't started"),
        ("terminated", "Fix the cart stopped before it finished"),
        ("disconnected", "Fix the cart stopped before it finished"),
    ] {
        assert_eq!(
            why(|t| t.threads[0].status = status.into()).as_deref(),
            Some(said)
        );
    }
}

#[test]
fn the_main_checkout_an_unused_one_and_one_with_a_terminal_open_stay() {
    assert_eq!(
        why(|t| t.is_main = true).as_deref(),
        Some("it's the project's main checkout")
    );
    assert_eq!(
        why(|t| t.threads.clear()).as_deref(),
        Some("no thread has worked in it")
    );
    assert_eq!(
        why(|t| t.terminal = true).as_deref(),
        Some("a terminal is open there")
    );
    assert_eq!(
        why(|t| t.threads[1].special = true).as_deref(),
        Some("Review it isn't an ordinary thread")
    );
}

#[test]
fn what_an_app_holds_keeps_the_worktree() {
    for (what, said) in [
        ("pinned", "Review it is pinned"),
        ("flagged", "Review it is flagged to follow up"),
        ("reminder", "you asked to be reminded of Review it"),
        ("draft", "Review it has a message you haven't sent"),
        ("queued", "Review it has a message queued"),
        ("open", "Review it is open in front of you"),
        ("lead", "Review it is a lead"),
        ("mail", "Review it has mail from another thread"),
        (
            "message",
            "Review it has a message from your phone on its way",
        ),
        ("something new", "the app is holding Review it"),
    ] {
        assert_eq!(
            stays(&tree(), &[hold("a2", what)], NOW).as_deref(),
            Some(said)
        );
    }
    let on_tree = |what: &str| Hold {
        worktree: Some("w1".into()),
        why: what.into(),
        ..Hold::default()
    };
    assert_eq!(
        stays(&tree(), &[on_tree("schedule")], NOW).as_deref(),
        Some("a scheduled task works in it")
    );
    assert_eq!(
        stays(
            &tree(),
            &[Hold {
                path: Some("/code/shop-worktrees/fix".into()),
                why: "note".into(),
                ..Hold::default()
            }],
            NOW
        )
        .as_deref(),
        Some("you left a note on it")
    );
    assert_eq!(stays(&tree(), &[hold("other", "pinned")], NOW), None);
}

#[test]
fn a_pin_outlives_its_app_and_an_open_thread_doesnt() {
    let note = |at| Note {
        client: "mac".into(),
        holds: vec![hold("a1", "pinned"), hold("a2", "open")],
        at,
        ..Note::default()
    };
    assert_eq!(holds(&[note(NOW - MIN)], &[], NOW).len(), 2);
    let days_later = holds(&[note(NOW - 5000 * MIN)], &[], NOW);
    assert_eq!(days_later, vec![hold("a1", "pinned")]);
}
