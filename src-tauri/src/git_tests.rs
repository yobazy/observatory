use super::*;

#[test]
fn a_missing_folder_is_reported_as_missing() {
    let gone = std::env::temp_dir().join("observatory-no-such-checkout");
    assert_eq!(status(&gone, None).err().as_deref(), Some(MISSING));
}

#[test]
fn parses_porcelain_v2() {
    let out =
        "# branch.oid abc\0# branch.head feat\0# branch.upstream origin/feat\0# branch.ab +2 -1\0\
               1 M. N... 100644 100644 100644 a b src/a.rs\0\
               1 .M N... 100644 100644 100644 a b src/b.rs\0\
               2 R. N... 100644 100644 100644 a b R100 new.rs\0old.rs\0\
               u UU N... 1 2 3 4 a b c x.rs\0? notes.txt\0";
    let mut s = GitStatus::default();
    parse_status(out, &mut s);
    assert_eq!(s.branch.as_deref(), Some("feat"));
    assert_eq!(s.upstream.as_deref(), Some("origin/feat"));
    assert_eq!((s.ahead, s.behind), (2, 1));
    assert_eq!(
        (s.staged, s.unstaged, s.untracked, s.conflicted),
        (2, 1, 1, 1)
    );
    assert!(!s.upstream_gone);
}

#[test]
fn upstream_without_ahead_behind_is_gone() {
    let mut s = GitStatus::default();
    parse_status(
        "# branch.head feat\0# branch.upstream origin/feat\0",
        &mut s,
    );
    assert!(s.upstream_gone);
    let mut s = GitStatus::default();
    parse_status("# branch.head feat\0", &mut s);
    assert!(!s.upstream_gone);
}

#[test]
fn parses_shortstat() {
    let mut s = GitStatus::default();
    parse_shortstat(
        " 3 files changed, 10 insertions(+), 2 deletions(-)\n",
        &mut s,
    );
    assert_eq!((s.insertions, s.deletions), (10, 2));
    parse_shortstat(" 1 file changed, 4 deletions(-)\n", &mut s);
    assert_eq!(s.deletions, 4);
}

#[test]
fn a_rebase_is_the_same_work_and_a_new_commit_is_not() {
    let dir = std::env::temp_dir().join(format!("nebula-rebase-test-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let run = |args: &[&str]| git(&dir, args).unwrap().trim().to_string();
    let commit = |file: &str, text: &str, msg: &str| {
        std::fs::write(dir.join(file), text).unwrap();
        run(&["add", "."]);
        run(&["commit", "-qm", msg]);
    };
    run(&["init", "-q", "-b", "main"]);
    run(&["config", "user.email", "t@example.com"]);
    run(&["config", "user.name", "t"]);
    commit("a.txt", "one\n", "start");
    run(&["checkout", "-qb", "topic"]);
    commit("a.txt", "one\ntwo\n", "topic");
    let pr_head = run(&["rev-parse", "HEAD"]);

    // Not rebased: this is the PR's own commit.
    run(&["update-ref", "refs/remotes/origin/main", "main"]);
    assert_eq!(rebased_head(&dir, "main", &pr_head), None);

    // main moves on and the branch is rebased onto it.
    run(&["checkout", "-q", "main"]);
    commit("b.txt", "other\n", "other");
    run(&["update-ref", "refs/remotes/origin/main", "main"]);
    run(&["checkout", "-q", "topic"]);
    run(&["rebase", "-q", "main"]);
    let rebased = run(&["rev-parse", "HEAD"]);
    assert_ne!(rebased, pr_head);
    assert_eq!(rebased_head(&dir, "main", &pr_head), Some(rebased));

    // A commit on top is real work the PR doesn't have.
    commit("a.txt", "one\ntwo\nthree\n", "more");
    assert_eq!(rebased_head(&dir, "main", &pr_head), None);

    // Without its base there's nothing to compare against.
    assert_eq!(rebased_head(&dir, "no-such-base", &pr_head), None);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn diffs_a_real_checkout() {
    let dir = std::env::temp_dir().join(format!("nebula-diff-test-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let run = |args: &[&str]| git(&dir, args).unwrap();
    run(&["init", "-q", "-b", "main"]);
    run(&["config", "user.email", "t@example.com"]);
    run(&["config", "user.name", "t"]);
    std::fs::write(dir.join("a.txt"), "one\ntwo\n").unwrap();
    run(&["add", "."]);
    run(&["commit", "-qm", "first"]);
    run(&["checkout", "-qb", "feat"]);
    std::fs::write(dir.join("a.txt"), "one\n2\n").unwrap();
    run(&["commit", "-qam", "second"]);
    std::fs::write(dir.join("a.txt"), "one\n2\nthree\n").unwrap();
    std::fs::write(dir.join("new.txt"), "hi\n").unwrap();
    std::fs::write(dir.join("bin.dat"), [0u8, 1, 2]).unwrap();

    let d = diff(&dir, None).unwrap();
    assert_eq!(d.against, "HEAD");
    assert!(d.patch.contains("+three") && !d.patch.contains("-two"));
    let names: Vec<_> = d
        .untracked
        .iter()
        .map(|u| (u.path.as_str(), u.text.is_some()))
        .collect();
    assert!(names.contains(&("new.txt", true)) && names.contains(&("bin.dat", false)));

    let d = diff(&dir, Some("main")).unwrap();
    assert!(d.patch.contains("-two") && d.patch.contains("+three"));
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn diffs_a_repo_with_no_commits() {
    let dir = std::env::temp_dir().join(format!("nebula-diff-empty-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    git(&dir, &["init", "-q", "-b", "main"]).unwrap();
    std::fs::write(dir.join("staged.txt"), "a\n").unwrap();
    git(&dir, &["add", "staged.txt"]).unwrap();
    std::fs::write(dir.join("new.txt"), "b\n").unwrap();

    let d = diff(&dir, None).unwrap();
    assert!(d.patch.contains("+a"));
    assert!(d.untracked.iter().any(|u| u.path == "new.txt"));
    std::fs::remove_dir_all(&dir).unwrap();
}

/// A repo on branch `feat` with one commit of its own, and a bare remote
/// as its `origin` that has `main`.
fn repo_with_remote(name: &str) -> (PathBuf, PathBuf) {
    let root = std::env::temp_dir().join(format!("nebula-push-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let (dir, remote) = (root.join("work"), root.join("remote.git"));
    std::fs::create_dir_all(&dir).unwrap();
    git(&root, &["init", "-q", "--bare", "-b", "main", "remote.git"]).unwrap();
    let run = |args: &[&str]| git(&dir, args).unwrap();
    run(&["init", "-q", "-b", "main"]);
    run(&["config", "user.email", "t@example.com"]);
    run(&["config", "user.name", "t"]);
    run(&["remote", "add", "origin", remote.to_str().unwrap()]);
    std::fs::write(dir.join("a.txt"), "one\n").unwrap();
    run(&["add", "."]);
    run(&["commit", "-qm", "start"]);
    run(&["push", "-q", "origin", "main"]);
    run(&["checkout", "-qb", "feat"]);
    std::fs::write(dir.join("a.txt"), "one\ntwo\n").unwrap();
    run(&["commit", "-qam", "feat work"]);
    (dir, remote)
}

#[test]
fn commits_not_on_main_ignore_the_branch_the_main_checkout_is_on() {
    let (dir, _remote) = repo_with_remote("base");
    let run = |d: &Path, args: &[&str]| git(d, args).unwrap();
    // The main checkout sits on an old, merged branch while main moves on
    // by three commits; `feat` is cut from the new main with one of its own.
    run(&dir, &["branch", "old", "main"]);
    run(&dir, &["checkout", "-q", "main"]);
    for i in 0..3 {
        std::fs::write(dir.join("main.txt"), format!("{i}\n")).unwrap();
        run(&dir, &["add", "."]);
        run(&dir, &["commit", "-qm", "main work"]);
    }
    run(&dir, &["push", "-q", "origin", "main"]);
    run(&dir, &["branch", "-qf", "feat", "main"]);
    run(&dir, &["checkout", "-q", "old"]);
    let wt = dir.parent().unwrap().join("feat-wt");
    run(
        &dir,
        &["worktree", "add", "-q", wt.to_str().unwrap(), "feat"],
    );
    std::fs::write(wt.join("feat.txt"), "f\n").unwrap();
    run(&wt, &["add", "."]);
    run(&wt, &["commit", "-qm", "feat work"]);

    // Against `old` this was 4.
    assert_eq!(status(&wt, Some("old")).unwrap().base_ahead, Some(1));
    // The main checkout itself, on `old`, has nothing main lacks.
    assert_eq!(status(&dir, Some("old")).unwrap().base_ahead, Some(0));

    // origin's main is the measure, not a local main left behind it.
    run(&dir, &["push", "-q", "origin", "feat:main"]);
    assert_eq!(status(&wt, Some("old")).unwrap().base_ahead, Some(0));

    // origin's own default wins over a branch named main.
    run(&dir, &["push", "-q", "origin", "old:trunk"]);
    run(&dir, &["remote", "set-head", "origin", "trunk"]);
    assert_eq!(status(&wt, Some("old")).unwrap().base_ahead, Some(4));

    // Nothing asked for, nothing counted.
    assert_eq!(status(&wt, None).unwrap().base_ahead, None);

    // A detached HEAD counts too: what it holds that the default lacks, and
    // 0 once it sits on a commit the default has, as a merged PR's checkout
    // left on the merge commit does.
    run(&wt, &["checkout", "-q", "--detach"]);
    assert_eq!(status(&wt, Some("main")).unwrap().base_ahead, Some(4));
    run(&wt, &["checkout", "-q", "--detach", "origin/trunk"]);
    assert_eq!(status(&wt, Some("main")).unwrap().base_ahead, Some(0));
    let _ = std::fs::remove_dir_all(dir.parent().unwrap());
}

fn rev(dir: &Path, r: &str) -> String {
    git(dir, &["rev-parse", r]).unwrap().trim().to_string()
}

#[test]
fn a_branch_with_no_upstream_is_pushed_and_gets_one() {
    let (dir, remote) = repo_with_remote("new");
    push_ff(&dir, Some("main")).unwrap();
    assert_eq!(rev(&remote, "refs/heads/feat"), rev(&dir, "HEAD"));
    let up = git(&dir, &["rev-parse", "--abbrev-ref", "feat@{u}"]).unwrap();
    assert_eq!(up.trim(), "origin/feat");

    // The next commit goes to the same upstream.
    std::fs::write(dir.join("b.txt"), "b\n").unwrap();
    git(&dir, &["add", "b.txt"]).unwrap();
    git(&dir, &["commit", "-qm", "more"]).unwrap();
    push_ff(&dir, Some("main")).unwrap();
    assert_eq!(rev(&remote, "refs/heads/feat"), rev(&dir, "HEAD"));
    let _ = std::fs::remove_dir_all(dir.parent().unwrap());
}

#[test]
fn a_remote_with_newer_commits_is_not_a_fast_forward_and_is_left_alone() {
    let (dir, remote) = repo_with_remote("behind");
    push_ff(&dir, None).unwrap();
    // Someone else pushes to feat; this checkout commits without pulling.
    let other = dir.parent().unwrap().join("other");
    git(
        dir.parent().unwrap(),
        &[
            "clone",
            "-q",
            "-b",
            "feat",
            remote.to_str().unwrap(),
            "other",
        ],
    )
    .unwrap();
    git(&other, &["config", "user.email", "t@example.com"]).unwrap();
    git(&other, &["config", "user.name", "t"]).unwrap();
    std::fs::write(other.join("c.txt"), "theirs\n").unwrap();
    git(&other, &["add", "."]).unwrap();
    git(&other, &["commit", "-qm", "theirs"]).unwrap();
    git(&other, &["push", "-q"]).unwrap();
    let theirs = rev(&remote, "refs/heads/feat");

    std::fs::write(dir.join("d.txt"), "mine\n").unwrap();
    git(&dir, &["add", "."]).unwrap();
    git(&dir, &["commit", "-qm", "mine"]).unwrap();
    assert_eq!(push_ff(&dir, None).err().as_deref(), Some(NOT_FAST_FORWARD));
    assert_eq!(rev(&remote, "refs/heads/feat"), theirs);
    let _ = std::fs::remove_dir_all(dir.parent().unwrap());
}

#[test]
fn push_arguments_never_force() {
    let up = Upstream {
        remote: "origin".into(),
        merge: "refs/heads/feat".into(),
    };
    for args in [push_args("feat", None), push_args("feat", Some(&up))] {
        assert_eq!(args[0], "push");
        for a in &args {
            assert!(!a.starts_with("--force"), "{a}");
            assert_ne!(a, "-f");
            assert!(!a.starts_with('+') && !a.contains(":+"), "{a}");
        }
    }
    assert_eq!(
        push_args("feat", None),
        ["push", "-u", "origin", "HEAD:refs/heads/feat"]
    );
    // Even an upstream of another name gets the same-named branch.
    let main = Upstream {
        remote: "origin".into(),
        merge: "refs/heads/main".into(),
    };
    assert_eq!(
        push_args("feat", Some(&main)),
        ["push", "origin", "HEAD:refs/heads/feat"]
    );
    assert!(own_upstream("feat", Some(main)).is_none());
    assert!(own_upstream("feat", Some(up)).is_some());
    // And the source has no other way to build one.
    let src = include_str!("git.rs");
    let code = &src[..src.find("#[cfg(test)]").unwrap()];
    assert!(!code.contains(concat!("--", "force")));
    assert!(!code.contains(concat!("\"+", "{")));
}

#[test]
fn uncommitted_changes_stay_uncommitted_and_only_commits_go() {
    let (dir, remote) = repo_with_remote("dirty");
    std::fs::write(dir.join("a.txt"), "one\ntwo\nwip\n").unwrap();
    std::fs::write(dir.join("new.txt"), "untracked\n").unwrap();
    push_ff(&dir, None).unwrap();
    assert_eq!(rev(&remote, "refs/heads/feat"), rev(&dir, "HEAD"));
    let status = git(&dir, &["status", "--porcelain"]).unwrap();
    assert!(
        status.contains(" M a.txt") && status.contains("?? new.txt"),
        "{status}"
    );
    let pushed = git(&remote, &["show", "refs/heads/feat:a.txt"]).unwrap();
    assert_eq!(pushed, "one\ntwo\n");
    let _ = std::fs::remove_dir_all(dir.parent().unwrap());
}

#[test]
fn detached_heads_and_main_branches_are_refused() {
    let (dir, remote) = repo_with_remote("refused");
    let before = rev(&remote, "refs/heads/main");
    git(&dir, &["checkout", "-q", "main"]).unwrap();
    std::fs::write(dir.join("m.txt"), "m\n").unwrap();
    git(&dir, &["add", "."]).unwrap();
    git(&dir, &["commit", "-qm", "on main"]).unwrap();
    assert!(push_ff(&dir, None).is_err());
    git(&dir, &["checkout", "-qb", "trunk"]).unwrap();
    assert!(push_ff(&dir, Some("trunk")).is_err());
    git(&dir, &["checkout", "-q", "--detach"]).unwrap();
    assert!(push_ff(&dir, None).unwrap_err().contains("detached"));
    assert_eq!(rev(&remote, "refs/heads/main"), before);
    assert!(git(
        &remote,
        &["rev-parse", "--verify", "-q", "refs/heads/trunk"]
    )
    .is_err());
    let _ = std::fs::remove_dir_all(dir.parent().unwrap());
}

#[test]
fn a_branch_made_from_origin_main_is_pushed_to_its_own_name_not_main() {
    let (dir, remote) = repo_with_remote("tracks-main");
    let main_before = rev(&remote, "refs/heads/main");
    // How builders make branches: `git worktree add -b x origin/main`.
    git(&dir, &["fetch", "-q", "origin"]).unwrap();
    git(&dir, &["checkout", "-q", "-b", "x", "origin/main"]).unwrap();
    let up = git(&dir, &["rev-parse", "--abbrev-ref", "x@{u}"]).unwrap();
    assert_eq!(up.trim(), "origin/main");
    std::fs::write(dir.join("x.txt"), "x\n").unwrap();
    git(&dir, &["add", "."]).unwrap();
    git(&dir, &["commit", "-qm", "x work"]).unwrap();

    push_ff(&dir, Some("main")).unwrap();
    assert_eq!(rev(&remote, "refs/heads/x"), rev(&dir, "HEAD"));
    assert_eq!(rev(&remote, "refs/heads/main"), main_before);
    let up = git(&dir, &["rev-parse", "--abbrev-ref", "x@{u}"]).unwrap();
    assert_eq!(up.trim(), "origin/x");
    let _ = std::fs::remove_dir_all(dir.parent().unwrap());
}
