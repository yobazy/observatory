//! run.rs with idle Codex threads, and with a sandbox left running.

use super::*;

/// As the Codex threads of #530 to #532 were: done, and never said so.
#[tokio::test]
async fn idle_codex_threads_go_with_their_worktree_and_what_waits_on_you_stays() {
    let said = |reply: &str| {
        let mut m = Fake::new();
        m.word = Ok(Word {
            reply: reply.into(),
            ..Word::default()
        });
        for t in &mut m.trees.lock().unwrap()[0].threads {
            t.kind = "codex".into();
        }
        m
    };
    let p = Place::new("codex");
    let m = said("Merged #12. All checks passed.");
    assert_eq!(p.look(&m).await, None);
    assert!(m.did().contains(&"remove /code/shop-worktrees/fix".into()));

    let p = Place::new("codex-asks");
    let m = said("Merged #12. Shall I delete the old table");
    let why = "Fix the cart may be waiting on you";
    assert_eq!(p.look(&m).await.unwrap(), why);
    let mut m = said("Merged #12.");
    m.typed = true;
    let why = "Fix the cart may have words typed in its terminal";
    assert_eq!(p.look(&m).await.unwrap(), why);
    m.typed = false;
    m.word = Err("left something running in the background".into());
    let why = "Fix the cart left something running in the background";
    assert_eq!(p.look(&m).await.unwrap(), why);
    m.word = said("Merged #12.").word;
    m.trees.lock().unwrap()[0].threads[1].status = "running".into();
    assert_eq!(p.look(&m).await.unwrap(), "Review it is working");
    // The same words from Claude, which is told to say when it's done.
    let mut m = Fake::new();
    m.word = said("Merged #12.").word;
    let why = "Fix the cart didn't say it's done with";
    assert_eq!(p.look(&m).await.unwrap(), why);
}

#[tokio::test]
async fn its_own_sandbox_is_stopped_last_and_another_keeps_it() {
    let p = Place::new("sandbox");
    let mut m = Fake::new();
    m.left[0] = Err("a process uses its .sandbox/".into());
    assert_eq!(p.look(&m).await.unwrap(), "a process uses its .sandbox/");
    let did = m.did();
    assert!(!did
        .iter()
        .any(|d| d.starts_with("archive") || d.starts_with("stop")));
    // Someone connected between the look and the removal.
    m.left = [Ok(()), Err("something is connected to it".into())];
    assert_eq!(p.look(&m).await.unwrap(), "something is connected to it");
    assert!(!m.did().iter().any(|d| d.starts_with("remove")));
    assert_eq!(m.archived(), 0);
    // Not tried again at every look.
    p.look(&m).await;
    assert!(!m.did().iter().any(|d| d.starts_with("archive")));
}
