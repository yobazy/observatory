//! Main-branch sync (S87): "Move my commits to a branch and match origin"
//! and its Undo, and what the store keeps of a sync, against real git (the
//! temp repos of tests.rs).

use super::check;
use super::rescue::{self, Matched};
use super::schedule::Trigger;
use super::store;
use super::tests::{commit, git, head_of, try_git, Repos};
use super::Sync;
use std::time::Duration;

// ---- move my commits to a branch and match origin ----

#[test]
fn moving_my_commits_keeps_them_on_a_backup_and_matches_origin_and_undo_puts_main_back() {
    let r = Repos::new("rescue");
    let theirs = r.land("two");
    let mine = commit(&r.main, "b.txt", "b\n", "mine");
    check::fetch(&r.main, "main").unwrap();
    let m = rescue::move_commits(&r.main, "main", "20261213-0930").unwrap();
    assert_eq!(
        m,
        Matched {
            branch: "main".into(),
            backup: "observatory/backup-main-20261213-0930".into(),
            from: mine.clone(),
            to: theirs.clone(),
        }
    );
    assert_eq!(
        head_of(&r.main, "observatory/backup-main-20261213-0930"),
        mine
    );
    assert_eq!(head_of(&r.main, "main"), theirs);
    assert_eq!(git(&r.main, &["rev-parse", "HEAD"]), theirs);
    assert!(!r.main.join("b.txt").exists());
    assert_eq!(git(&r.main, &["status", "--porcelain"]), "");

    rescue::undo(&r.main, &m).unwrap();
    assert_eq!(head_of(&r.main, "main"), mine);
    assert_eq!(git(&r.main, &["rev-parse", "HEAD"]), mine);
    assert_eq!(
        std::fs::read_to_string(r.main.join("b.txt")).unwrap(),
        "b\n"
    );
    // Main holds the commits again, so the backup is gone.
    assert!(!try_git(
        &r.main,
        &[
            "show-ref",
            "--verify",
            "-q",
            "refs/heads/observatory/backup-main-20261213-0930"
        ]
    ));
}

#[test]
fn moving_my_commits_twice_in_a_minute_gets_a_second_backup_name() {
    let r = Repos::new("rescue-twice");
    r.land("two");
    commit(&r.main, "b.txt", "b\n", "mine");
    check::fetch(&r.main, "main").unwrap();
    git(
        &r.main,
        &["branch", "observatory/backup-main-20261213-0930", "HEAD~1"],
    );
    let m = rescue::move_commits(&r.main, "main", "20261213-0930").unwrap();
    assert_eq!(m.backup, "observatory/backup-main-20261213-0930-2");
}

#[test]
fn moving_my_commits_refuses_a_dirty_checkout_and_leaves_no_backup() {
    let r = Repos::new("rescue-dirty");
    r.land("two");
    let mine = commit(&r.main, "b.txt", "b\n", "mine");
    check::fetch(&r.main, "main").unwrap();
    std::fs::write(r.main.join("a.txt"), "edited\n").unwrap();
    let err = rescue::move_commits(&r.main, "main", "20261213-0930").unwrap_err();
    assert_eq!(err.code, "dirty");
    assert_eq!(head_of(&r.main, "main"), mine);
    assert_eq!(git(&r.main, &["branch", "--list", "observatory/*"]), "");
}

#[test]
fn moving_my_commits_on_a_main_checked_out_nowhere_uses_update_ref_and_undo_too() {
    let r = Repos::new("rescue-nowhere");
    let theirs = r.land("two");
    let mine = commit(&r.main, "b.txt", "b\n", "mine");
    git(&r.main, &["checkout", "-qb", "feature"]);
    check::fetch(&r.main, "main").unwrap();
    let m = rescue::move_commits(&r.main, "main", "20261213-0931").unwrap();
    assert_eq!(head_of(&r.main, "main"), theirs);
    assert_eq!(head_of(&r.main, &m.backup), mine);
    rescue::undo(&r.main, &m).unwrap();
    assert_eq!(head_of(&r.main, "main"), mine);
}

#[test]
fn undo_leaves_main_be_once_it_moved_again_and_refuses_what_it_didnt_make() {
    let r = Repos::new("undo-late");
    r.land("two");
    commit(&r.main, "b.txt", "b\n", "mine");
    check::fetch(&r.main, "main").unwrap();
    let m = rescue::move_commits(&r.main, "main", "20261213-0932").unwrap();
    let newer = commit(&r.main, "c.txt", "c\n", "after");
    assert_eq!(rescue::undo(&r.main, &m).unwrap_err().code, "head-moved");
    assert_eq!(head_of(&r.main, "main"), newer);
    let forged = Matched {
        backup: "feature".into(),
        ..m.clone()
    };
    assert_eq!(rescue::undo(&r.main, &forged).unwrap_err().code, "error");
    let option = Matched {
        branch: "--force".into(),
        ..m
    };
    assert_eq!(rescue::undo(&r.main, &option).unwrap_err().code, "error");
}

// ---- the store and the lock ----

#[test]
fn a_sync_is_kept_with_its_reason_and_the_switches_survive_it() {
    let r = Repos::new("store");
    let g = Sync::new(r.root.join("config"), "test".into());
    let repo = r.main.to_string_lossy().to_string();
    g.change(|s| drop(s.modes.insert(repo.clone(), "on".into())))
        .unwrap();
    r.land("two");
    std::fs::write(r.main.join("a.txt"), "edited\n").unwrap();
    let s = g.run(&r.main, Trigger::Manual).unwrap();
    assert_eq!(s.mode, "on");
    let last = s.last.unwrap();
    assert_eq!(
        (last.state.as_str(), last.code.as_deref(), last.behind),
        ("skipped", Some("dirty"), 1)
    );
    assert_eq!(last.synced_at, None);
    // Just tried: a tick isn't due, so nothing runs.
    assert_eq!(g.run(&r.main, Trigger::Tick), None);
    git(&r.main, &["checkout", "-q", "--", "a.txt"]);
    let last = g.run(&r.main, Trigger::Manual).unwrap().last.unwrap();
    assert_eq!(last.state, "synced");
    assert_eq!(last.code, None);
    assert!(last.synced_at.is_some());
    assert_eq!(g.store().modes.get(&repo).map(String::as_str), Some("on"));
}

#[test]
fn a_project_turned_off_isnt_synced_by_a_trigger_but_is_by_sync_now() {
    let r = Repos::new("off");
    let g = Sync::new(r.root.join("config"), "test".into());
    let repo = r.main.to_string_lossy().to_string();
    g.change(|s| drop(s.modes.insert(repo.clone(), "off".into())))
        .unwrap();
    let new = r.land("two");
    assert_eq!(g.run(&r.main, Trigger::Start), None);
    assert_ne!(head_of(&r.main, "main"), new);
    g.run(&r.main, Trigger::Manual).unwrap();
    assert_eq!(head_of(&r.main, "main"), new);
}

#[test]
fn a_repo_being_synced_elsewhere_is_skipped_by_a_trigger_and_waited_for_by_sync_now() {
    let r = Repos::new("locked");
    let g = Sync::new(r.root.join("config"), "test".into());
    let repo = r.main.to_string_lossy().to_string();
    let held = store::lock_repo(&g.dir, &r.main, Duration::ZERO).unwrap();
    let new = r.land("two");
    assert_eq!(g.run(&r.main, Trigger::Start), None);
    assert_ne!(head_of(&r.main, "main"), new);
    // Nothing is recorded for the skip, so the next trigger is still due.
    assert_eq!(g.store().repos.get(&repo), None);
    // Sync now waits for the other sync to let go, however long its
    // release takes to land (a forked child can hold the lock's file for
    // a moment), then runs.
    let other = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(300));
        drop(held);
    });
    let s = g.run(&r.main, Trigger::Manual).unwrap();
    other.join().unwrap();
    assert_eq!(s.last.map(|l| l.state), Some("synced".to_string()));
    assert_eq!(head_of(&r.main, "main"), new);
}
