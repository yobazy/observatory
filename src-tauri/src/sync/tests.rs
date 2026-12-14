//! Main-branch sync (S87) against real git: temp repos with a bare origin
//! beside them, no network. Every refusal is checked to leave main where it was.

use super::check::{self, apply, inspect, sync_repo, Look, Outcome};
use std::path::{Path, PathBuf};

/// A bare origin, a clone of it (the project's main checkout) and a second
/// clone that pushes new commits to origin.
pub(super) struct Repos {
    pub root: PathBuf,
    origin: PathBuf,
    pub main: PathBuf,
    other: PathBuf,
}

pub(super) fn git(dir: &Path, args: &[&str]) -> String {
    let out = std::process::Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(args)
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "git {args:?}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

pub(super) fn try_git(dir: &Path, args: &[&str]) -> bool {
    std::process::Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(args)
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .output()
        .unwrap()
        .status
        .success()
}

fn ident(dir: &Path) {
    git(dir, &["config", "user.email", "t@example.com"]);
    git(dir, &["config", "user.name", "t"]);
    git(dir, &["config", "commit.gpgsign", "false"]);
}

pub(super) fn commit(dir: &Path, file: &str, text: &str, msg: &str) -> String {
    std::fs::write(dir.join(file), text).unwrap();
    git(dir, &["add", file]);
    git(dir, &["commit", "-qm", msg]);
    git(dir, &["rev-parse", "HEAD"])
}

pub(super) fn head_of(dir: &Path, branch: &str) -> String {
    git(dir, &["rev-parse", &format!("refs/heads/{branch}")])
}

impl Repos {
    pub fn new(name: &str) -> Repos {
        let root = std::env::temp_dir().join(format!("obs-sync-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let origin = root.join("origin.git");
        git(
            &root,
            &[
                "init",
                "-q",
                "--bare",
                "-b",
                "main",
                origin.to_str().unwrap(),
            ],
        );
        let other = root.join("other");
        git(&root, &["clone", "-q", origin.to_str().unwrap(), "other"]);
        ident(&other);
        git(&other, &["symbolic-ref", "HEAD", "refs/heads/main"]);
        commit(&other, "a.txt", "one\n", "start");
        git(&other, &["push", "-q", "-u", "origin", "main"]);
        let main = root.join("main");
        git(&root, &["clone", "-q", origin.to_str().unwrap(), "main"]);
        ident(&main);
        Repos {
            root,
            origin,
            main,
            other,
        }
    }

    /// A new commit on origin's main.
    pub fn land(&self, msg: &str) -> String {
        let n = std::fs::read_to_string(self.other.join("a.txt")).unwrap();
        let sha = commit(&self.other, "a.txt", &format!("{n}{msg}\n"), msg);
        git(&self.other, &["push", "-q", "origin", "main"]);
        sha
    }

    /// Fetched, and checked: what `apply` would be given.
    fn plan(&self) -> check::Plan {
        check::fetch(&self.main, "main").unwrap();
        match inspect(&self.main, "main") {
            Look::Behind(p) => p,
            _ => panic!("main should be behind and free to move"),
        }
    }
}

impl Drop for Repos {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

/// The refusal's code, after checking main didn't move.
fn refused_and_still(r: &Repos, outcome: Option<Outcome>, at: &str) -> &'static str {
    assert_eq!(head_of(&r.main, "main"), at, "main moved");
    match outcome {
        Some(Outcome::Refused { why, .. }) => why.code,
        other => panic!("expected a refusal, got {other:?}"),
    }
}

// ---- moving ----

#[test]
fn a_clean_main_checkout_behind_origin_is_fast_forwarded() {
    let r = Repos::new("ff");
    let new = r.land("two");
    let out = sync_repo(&r.main).unwrap();
    assert_eq!(
        out,
        Outcome::Moved {
            branch: "main".into(),
            from: git(&r.main, &["rev-parse", "HEAD@{1}"]),
            to: new.clone(),
            behind: 1,
        }
    );
    assert_eq!(git(&r.main, &["rev-parse", "HEAD"]), new);
    assert_eq!(
        std::fs::read_to_string(r.main.join("a.txt")).unwrap(),
        "one\ntwo\n"
    );
    assert_eq!(git(&r.main, &["status", "--porcelain"]), "");
}

#[test]
fn a_main_checked_out_nowhere_is_moved_with_update_ref() {
    let r = Repos::new("nowhere");
    git(&r.main, &["checkout", "-qb", "feature"]);
    let new = r.land("two");
    let out = sync_repo(&r.main).unwrap();
    assert!(matches!(out, Outcome::Moved { behind: 1, .. }), "{out:?}");
    assert_eq!(head_of(&r.main, "main"), new);
    // The checkout stays on its branch, untouched.
    assert_eq!(
        git(&r.main, &["symbolic-ref", "--short", "HEAD"]),
        "feature"
    );
    let log = git(
        &r.main,
        &["reflog", "-1", "--format=%gs", "refs/heads/main"],
    );
    assert_eq!(log, "observatory: fast-forward to origin/main");
}

#[test]
fn untracked_files_dont_block_a_fast_forward() {
    let r = Repos::new("untracked");
    let new = r.land("two");
    std::fs::write(r.main.join("notes.txt"), "mine\n").unwrap();
    assert!(matches!(sync_repo(&r.main), Some(Outcome::Moved { .. })));
    assert_eq!(git(&r.main, &["rev-parse", "HEAD"]), new);
    assert_eq!(
        std::fs::read_to_string(r.main.join("notes.txt")).unwrap(),
        "mine\n"
    );
}

#[test]
fn in_step_or_only_ahead_is_current_and_nothing_moves() {
    let r = Repos::new("current");
    let at = head_of(&r.main, "main");
    assert_eq!(
        sync_repo(&r.main),
        Some(Outcome::Current {
            branch: "main".into(),
            ahead: 0
        })
    );
    let mine = commit(&r.main, "b.txt", "b\n", "mine");
    assert_eq!(
        sync_repo(&r.main),
        Some(Outcome::Current {
            branch: "main".into(),
            ahead: 1
        })
    );
    assert_ne!(mine, at);
    assert_eq!(head_of(&r.main, "main"), mine);
}

#[test]
fn the_default_branch_is_origins_head_else_main_else_master() {
    let r = Repos::new("default");
    assert_eq!(check::default_branch(&r.main).unwrap(), "main");
    git(&r.main, &["remote", "set-head", "origin", "-d"]);
    git(&r.main, &["branch", "-m", "main", "trunk"]);
    git(&r.main, &["update-ref", "-d", "refs/remotes/origin/main"]);
    git(
        &r.main,
        &["update-ref", "refs/remotes/origin/master", "HEAD"],
    );
    assert_eq!(check::default_branch(&r.main).unwrap(), "master");
    git(
        &r.main,
        &[
            "symbolic-ref",
            "refs/remotes/origin/HEAD",
            "refs/remotes/origin/trunk",
        ],
    );
    assert_eq!(check::default_branch(&r.main).unwrap(), "trunk");
}

// ---- refusals: each leaves main where it was ----

#[test]
fn uncommitted_tracked_changes_are_refused() {
    let r = Repos::new("dirty");
    let at = head_of(&r.main, "main");
    r.land("two");
    std::fs::write(r.main.join("a.txt"), "one\nedited\n").unwrap();
    assert_eq!(refused_and_still(&r, sync_repo(&r.main), &at), "dirty");
    // Staged counts too.
    git(&r.main, &["add", "a.txt"]);
    assert_eq!(refused_and_still(&r, sync_repo(&r.main), &at), "dirty");
}

#[test]
fn local_commits_origin_lacks_are_refused_as_diverged() {
    let r = Repos::new("diverged");
    r.land("two");
    let mine = commit(&r.main, "b.txt", "b\n", "mine");
    let out = sync_repo(&r.main);
    match &out {
        Some(Outcome::Refused {
            behind, ahead, why, ..
        }) => {
            assert_eq!((*behind, *ahead), (1, 1));
            assert_eq!(
                why.reason,
                "main has 1 commit origin doesn't, and origin has 1 new commit."
            );
        }
        other => panic!("{other:?}"),
    }
    assert_eq!(refused_and_still(&r, out, &mine), "diverged");
}

#[test]
fn a_rebase_of_main_in_progress_is_refused() {
    let r = Repos::new("rebase");
    commit(&r.main, "b.txt", "b\n", "b");
    git(&r.main, &["push", "-q", "origin", "main"]);
    git(&r.other, &["pull", "-q", "--ff-only"]);
    let at = head_of(&r.main, "main");
    r.land("two");
    // Stops after replaying the commit: main's checkout is detached mid-rebase.
    assert!(!try_git(
        &r.main,
        &[
            "-c",
            "core.editor=true",
            "rebase",
            "-q",
            "-x",
            "false",
            "--force-rebase",
            "HEAD~1"
        ]
    ));
    assert_eq!(refused_and_still(&r, sync_repo(&r.main), &at), "rebase");
}

#[test]
fn a_merge_under_way_in_mains_checkout_is_refused() {
    let r = Repos::new("merging");
    let at = head_of(&r.main, "main");
    r.land("two");
    std::fs::write(r.main.join(".git/MERGE_HEAD"), format!("{at}\n")).unwrap();
    assert_eq!(refused_and_still(&r, sync_repo(&r.main), &at), "merge");
}

#[test]
fn main_checked_out_in_two_places_is_refused() {
    let r = Repos::new("shared");
    let at = head_of(&r.main, "main");
    r.land("two");
    let second = r.root.join("second");
    git(
        &r.main,
        &[
            "worktree",
            "add",
            "-q",
            "-f",
            second.to_str().unwrap(),
            "main",
        ],
    );
    assert_eq!(refused_and_still(&r, sync_repo(&r.main), &at), "shared");
}

#[test]
fn a_shallow_clone_is_refused() {
    let r = Repos::new("shallow");
    r.land("two");
    let url = format!("file://{}", r.origin.display());
    git(&r.root, &["clone", "-q", "--depth", "1", &url, "thin"]);
    let thin = r.root.join("thin");
    let at = head_of(&thin, "main");
    r.land("three");
    match sync_repo(&thin) {
        Some(Outcome::Refused { why, .. }) => assert_eq!(why.code, "shallow"),
        other => panic!("{other:?}"),
    }
    assert_eq!(head_of(&thin, "main"), at);
}

#[test]
fn no_origin_and_a_failed_fetch_are_refused() {
    let r = Repos::new("noorigin");
    let at = head_of(&r.main, "main");
    git(
        &r.main,
        &["remote", "set-url", "origin", "/nonexistent/obs-origin.git"],
    );
    assert_eq!(refused_and_still(&r, sync_repo(&r.main), &at), "fetch");
    git(&r.main, &["remote", "remove", "origin"]);
    assert_eq!(refused_and_still(&r, sync_repo(&r.main), &at), "no-origin");
}

#[test]
fn a_folder_that_isnt_a_repo_is_left_be() {
    let r = Repos::new("plain");
    let plain = r.root.join("plain");
    std::fs::create_dir_all(&plain).unwrap();
    assert_eq!(sync_repo(&plain), None);
}

// ---- the checkout changing between the look and the move ----

#[test]
fn head_moving_between_the_check_and_the_merge_moves_nothing() {
    let r = Repos::new("race-commit");
    r.land("two");
    let plan = r.plan();
    // An agent commits on main meanwhile.
    let mine = commit(&r.main, "b.txt", "b\n", "mine");
    match apply(&r.main, &plan) {
        Outcome::Refused { why, .. } => assert_eq!(why.code, "head-moved"),
        other => panic!("{other:?}"),
    }
    assert_eq!(head_of(&r.main, "main"), mine);
}

#[test]
fn switching_branch_between_the_check_and_the_merge_moves_nothing() {
    let r = Repos::new("race-switch");
    let at = head_of(&r.main, "main");
    r.land("two");
    let plan = r.plan();
    git(&r.main, &["checkout", "-qb", "other"]);
    match apply(&r.main, &plan) {
        Outcome::Refused { why, .. } => assert_eq!(why.code, "off-branch"),
        other => panic!("{other:?}"),
    }
    assert_eq!(head_of(&r.main, "main"), at);
    assert_eq!(git(&r.main, &["rev-parse", "HEAD"]), at);
}

#[test]
fn checking_main_out_between_the_check_and_the_update_moves_nothing() {
    let r = Repos::new("race-checkout");
    git(&r.main, &["checkout", "-qb", "feature"]);
    let at = head_of(&r.main, "main");
    r.land("two");
    let plan = r.plan();
    assert_eq!(plan.owner, None);
    git(&r.main, &["checkout", "-q", "main"]);
    match apply(&r.main, &plan) {
        Outcome::Refused { why, .. } => assert_eq!(why.code, "checked-out"),
        other => panic!("{other:?}"),
    }
    assert_eq!(head_of(&r.main, "main"), at);
}

#[test]
fn dirtying_the_checkout_between_the_check_and_the_merge_moves_nothing() {
    let r = Repos::new("race-dirty");
    let at = head_of(&r.main, "main");
    r.land("two");
    let plan = r.plan();
    std::fs::write(r.main.join("a.txt"), "edited\n").unwrap();
    match apply(&r.main, &plan) {
        Outcome::Refused { why, .. } => assert_eq!(why.code, "dirty"),
        other => panic!("{other:?}"),
    }
    assert_eq!(head_of(&r.main, "main"), at);
    assert_eq!(
        std::fs::read_to_string(r.main.join("a.txt")).unwrap(),
        "edited\n"
    );
}
