//! run.rs with a worktree made outside the project's own folder.

use super::super::named::{Tie, User};
use super::*;

#[tokio::test]
async fn one_made_elsewhere_needs_no_thread_and_stays_while_someone_uses_it() {
    let p = Place::new("outside");
    let mut m = Fake::new();
    {
        let t = &mut m.trees.get_mut().unwrap()[0];
        (t.outside, t.threads) = (true, vec![]);
    }
    let mut maker = tree().threads.remove(0);
    maker.name = "Fix the cart".into();
    let why = |at: &str| {
        format!("Fix the cart ({at}, and its conversation has this folder in it) may be using it")
    };
    // At work, only just finished, waiting on your answer, or pinned.
    for (status, at, says) in [
        ("running", 0, "it is working"),
        ("needs_feedback", 0, "it is waiting on your answer"),
        ("disconnected", 0, "it stopped before it finished"),
        (
            "finished",
            NOW - MIN,
            "it finished less than 30 minutes ago",
        ),
    ] {
        (maker.status, maker.changed_at) = (status.into(), at);
        m.named_by = vec![maker.clone()];
        assert_eq!(p.look(&m).await.unwrap(), why(says));
    }
    (maker.status, maker.changed_at) = ("finished".into(), NOW - 60 * MIN);
    m.named_by = vec![maker.clone()];
    let done = std::mem::replace(&mut m.word, Err("asked you something".into()));
    assert_eq!(p.look(&m).await.unwrap(), why("it asked you something"));
    m.word = done;
    m.holds.lock().unwrap().push(Hold {
        agent: Some(maker.id.clone()),
        why: "pinned".into(),
        ..Hold::default()
    });
    assert_eq!(p.look(&m).await.unwrap(), why("it is pinned"));
    m.holds.lock().unwrap().clear();
    m.did();
    // Done with itself, it's done with that too.
    assert_eq!(p.look(&m).await, None);
    assert_eq!(m.did()[2], "remove /code/shop-worktrees/fix");
}

#[tokio::test]
async fn why_one_made_elsewhere_stays_names_what_ties_a_thread_to_it() {
    let (p, mut m) = (Place::new("ties"), Fake::new());
    {
        let t = &mut m.trees.get_mut().unwrap()[0];
        (t.outside, t.threads) = (true, vec![]);
    }
    let mut busy = thread("a7", "Cart");
    busy.status = "running".into();
    let rests = thread("a7", "Cart");
    m.word = Err("has no conversation that can be found".into());
    for (t, tie, why) in [
        (
            &busy,
            Tie::Unread,
            "Cart (it is working, and its conversation can't be read) may be using it",
        ),
        (
            &rests,
            Tie::Inside,
            "Cart (it has no conversation that can be found, and it works in this folder) may be using it",
        ),
        (
            &rests,
            Tie::Agent,
            "an agent Cart started, which wrote of this folder in the last 30 minutes, may be using it",
        ),
    ] {
        (m.named_by, m.tie) = (vec![t.clone()], tie);
        assert_eq!(p.look(&m).await.unwrap(), why);
    }
    assert!(!m.did().iter().any(|d| d.starts_with("remove")));
}

/// A machine whose one worktree was made elsewhere, with no thread in it, and
/// a thread at rest whose log has it and that has a message you haven't sent.
fn drafted() -> Fake {
    let mut m = Fake::new();
    let t = &mut m.trees.get_mut().unwrap()[0];
    (t.outside, t.threads) = (true, vec![]);
    m.named_by = vec![thread("a7", "Cart")];
    m.holds.get_mut().unwrap().push(hold("a7", "draft"));
    m
}

fn went(m: &Fake) -> bool {
    m.did().iter().any(|d| d.starts_with("remove"))
}

#[tokio::test]
async fn an_unsent_message_doesnt_keep_a_folder_only_the_threads_log_has() {
    let (p, m) = (Place::new("draft-named"), drafted());
    assert_eq!(p.look(&m).await, None);
    assert!(went(&m));
}

#[tokio::test]
async fn an_unsent_message_keeps_the_threads_own_worktree_and_one_its_in() {
    let (p, mut m) = (Place::new("draft-own"), drafted());
    m.tie = Tie::Inside;
    assert_eq!(
        p.look(&m).await.unwrap(),
        "Cart (it has a message you haven't sent, and it works in this folder) may be using it"
    );
    assert!(!went(&m));
    for outside in [false, true] {
        let mut m = drafted();
        m.named_by.clear();
        let t = &mut m.trees.get_mut().unwrap()[0];
        (t.outside, t.threads) = (outside, vec![thread("a7", "Cart")]);
        let why = p.look(&m).await.unwrap();
        assert_eq!(why, "Cart has a message you haven't sent");
        assert!(!went(&m));
    }
}

#[tokio::test]
async fn past_an_unsent_message_the_threads_other_reasons_still_count() {
    let p = Place::new("draft-more");
    let why = |at: &str| {
        format!("Cart ({at}, and its conversation has this folder in it) may be using it")
    };
    for (status, at, says) in [
        ("running", 0, "it is working"),
        ("needs_feedback", 0, "it is waiting on your answer"),
        ("disconnected", 0, "it stopped before it finished"),
        (
            "finished",
            NOW - 29 * MIN,
            "it finished less than 30 minutes ago",
        ),
    ] {
        let mut m = drafted();
        (m.named_by[0].status, m.named_by[0].changed_at) = (status.into(), at);
        assert_eq!(p.look(&m).await.unwrap(), why(says));
        assert!(!went(&m));
    }
    // Another hold on it, whichever comes first.
    for (other, says) in [
        ("pinned", "it is pinned"),
        ("flagged", "it is flagged to follow up"),
        ("reminder", "you asked to be reminded of it"),
        ("queued", "it has a message queued"),
        ("open", "it is open in front of you"),
        ("lead", "it is a lead"),
        ("mail", "it has mail from another thread"),
        ("message", "it has a message from your phone on its way"),
        ("new", "the app is holding it"),
    ] {
        for first in [0, 1] {
            let mut m = drafted();
            m.holds.get_mut().unwrap().insert(first, hold("a7", other));
            assert_eq!(p.look(&m).await.unwrap(), why(says));
            assert!(!went(&m));
        }
    }
    let mut m = drafted();
    m.word = Err("said it isn't finished with".into());
    let says = "it said it isn't finished with";
    assert_eq!(p.look(&m).await.unwrap(), why(says));
    let mut m = drafted();
    m.typed = true;
    let says = "it may have words typed in its terminal";
    assert_eq!(p.look(&m).await.unwrap(), why(says));
}

#[tokio::test]
async fn past_a_thread_with_an_unsent_message_the_others_still_count() {
    let (p, mut m) = (Place::new("draft-next"), drafted());
    let mut other = thread("a8", "Checkout");
    other.status = "running".into();
    m.named_by.push(other);
    assert_eq!(
        p.look(&m).await.unwrap(),
        "Checkout (it is working, and its conversation has this folder in it) may be using it"
    );
    assert!(!went(&m));
}

#[tokio::test]
async fn past_an_unsent_message_what_would_be_lost_or_is_open_still_stays() {
    let p = Place::new("draft-lost");
    for why in [
        "it has uncommitted changes",
        "it has a file git ignores, .env",
        "a process is working in it",
    ] {
        let mut m = drafted();
        *m.local.get_mut().unwrap() = Err(why.into());
        assert_eq!(p.look(&m).await.unwrap(), why);
        assert!(!went(&m));
    }
    let mut m = drafted();
    m.fate = Ok(not_landed("its last commit isn't on GitHub"));
    let why = p.look(&m).await.unwrap();
    assert_eq!(why, "its last commit isn't on GitHub");
    let mut m = drafted();
    m.fate = Ok(Fate {
        landed: Err("it isn't in main".into()),
        open: Some("its branch has #9 open".into()),
    });
    assert_eq!(p.look(&m).await.unwrap(), "its branch has #9 open");
    assert!(!went(&m));
}

#[test]
fn an_unsent_message_counts_for_every_tie_but_the_log() {
    for (tie, counts) in [
        (Tie::Named, false),
        (Tie::Inside, true),
        (Tie::Agent, true),
        (Tie::Unread, true),
    ] {
        let user = User {
            home: tree(),
            thread: thread("a7", "Cart"),
            tie,
        };
        let busy = user.busy(&[hold("a7", "draft")], NOW);
        assert_eq!(busy.is_some(), counts, "{tie:?}");
    }
}

/// The same with a thread whose last reply says it isn't finished, and no
/// message left unsent.
fn unfinished() -> Fake {
    let mut m = drafted();
    m.holds.get_mut().unwrap().clear();
    m.word = Ok(Word {
        reply: "✅ review posted\n\n🟠 Keep open, waiting for #56 to merge".into(),
        ..Word::default()
    });
    m
}

#[tokio::test]
async fn a_thread_that_isnt_finished_doesnt_keep_a_folder_only_its_log_has() {
    let (p, m) = (Place::new("open-named"), unfinished());
    assert_eq!(p.look(&m).await, None);
    assert!(went(&m));
}

#[tokio::test]
async fn a_thread_that_isnt_finished_keeps_its_own_worktree_and_one_its_in() {
    let p = Place::new("open-own");
    for (tie, ties) in [
        (
            Tie::Inside,
            "Cart (it said it isn't finished with, and it works in this folder)",
        ),
        (
            Tie::Unread,
            "Cart (it said it isn't finished with, and its conversation can't be read)",
        ),
        (
            Tie::Agent,
            "an agent Cart started, which wrote of this folder in the last 30 minutes,",
        ),
    ] {
        let mut m = unfinished();
        m.tie = tie;
        let why = p.look(&m).await.unwrap();
        assert_eq!(why, format!("{ties} may be using it"));
        assert!(!went(&m));
    }
    for outside in [false, true] {
        let mut m = unfinished();
        m.named_by.clear();
        let t = &mut m.trees.get_mut().unwrap()[0];
        (t.outside, t.threads) = (outside, vec![thread("a7", "Cart")]);
        let why = p.look(&m).await.unwrap();
        assert_eq!(why, "Cart said it isn't finished with");
        assert!(!went(&m));
    }
}

#[tokio::test]
async fn a_thread_that_isnt_finished_keeps_it_for_every_other_reason() {
    let p = Place::new("open-more");
    let why = |at: &str| {
        format!("Cart ({at}, and its conversation has this folder in it) may be using it")
    };
    for (status, at, says) in [
        ("running", 0, "it is working"),
        ("needs_feedback", 0, "it is waiting on your answer"),
        ("disconnected", 0, "it stopped before it finished"),
        (
            "finished",
            NOW - 29 * MIN,
            "it finished less than 30 minutes ago",
        ),
    ] {
        let mut m = unfinished();
        (m.named_by[0].status, m.named_by[0].changed_at) = (status.into(), at);
        assert_eq!(p.look(&m).await.unwrap(), why(says));
        assert!(!went(&m));
    }
    for (hold_on, says) in [
        ("pinned", "it is pinned"),
        ("flagged", "it is flagged to follow up"),
        ("reminder", "you asked to be reminded of it"),
        ("queued", "it has a message queued"),
        ("open", "it is open in front of you"),
        ("lead", "it is a lead"),
        ("mail", "it has mail from another thread"),
        ("message", "it has a message from your phone on its way"),
    ] {
        let mut m = unfinished();
        m.holds.get_mut().unwrap().push(hold("a7", hold_on));
        assert_eq!(p.look(&m).await.unwrap(), why(says));
        assert!(!went(&m));
    }
    // It asks you something as well, or its log says more.
    let mut m = unfinished();
    m.word.as_mut().unwrap().reply += "\n\n**Needs you**\n1. Pick a name — your call";
    let says = "it needs something from you";
    assert_eq!(p.look(&m).await.unwrap(), why(says));
    for says in [
        "has a message it hasn't taken up",
        "stopped at a usage limit",
    ] {
        let mut m = unfinished();
        m.word = Err(says.into());
        assert_eq!(p.look(&m).await.unwrap(), why(&format!("it {says}")));
        assert!(!went(&m));
    }
    let mut m = unfinished();
    m.typed = true;
    let says = "it may have words typed in its terminal";
    assert_eq!(p.look(&m).await.unwrap(), why(says));
    // And so does the next thread that names it.
    let mut m = unfinished();
    let mut other = thread("a8", "Checkout");
    other.status = "running".into();
    m.named_by.push(other);
    assert!(p
        .look(&m)
        .await
        .unwrap()
        .starts_with("Checkout (it is working"));
    assert!(!went(&m));
}

#[tokio::test]
async fn past_a_thread_that_isnt_finished_what_would_be_lost_or_is_open_still_stays() {
    let p = Place::new("open-lost");
    for why in [
        "it has uncommitted changes",
        "it has a file git ignores, .env",
        "a process is working in it",
    ] {
        let mut m = unfinished();
        *m.local.get_mut().unwrap() = Err(why.into());
        assert_eq!(p.look(&m).await.unwrap(), why);
        assert!(!went(&m));
    }
    for (landed, open, says) in [
        (
            "its last commit isn't on GitHub",
            None,
            "its last commit isn't on GitHub",
        ),
        (
            "it isn't in main",
            Some("its branch has #9 open"),
            "its branch has #9 open",
        ),
    ] {
        let mut m = unfinished();
        m.fate = Ok(Fate {
            landed: Err(landed.into()),
            open: open.map(String::from),
        });
        assert_eq!(p.look(&m).await.unwrap(), says);
        assert!(!went(&m));
    }
}

#[tokio::test]
async fn a_thread_that_never_said_how_it_stands_keeps_a_folder_its_log_has() {
    let (p, mut m) = (Place::new("open-quiet"), unfinished());
    m.word.as_mut().unwrap().reply = "Merged and tidy.".into();
    assert_eq!(
        p.look(&m).await.unwrap(),
        "Cart (it didn't say it's done with, and its conversation has this folder in it) may be using it"
    );
    assert!(!went(&m));
}
