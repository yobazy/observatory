//! run.rs with a worktree made outside the project's own folder.

use super::super::named::Tie;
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
