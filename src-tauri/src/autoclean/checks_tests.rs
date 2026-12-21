//! checks.rs on real git repositories, in temporary folders of their own.

use super::checks::{drop_branch, local};
use crate::git::git;
use std::path::{Path, PathBuf};

struct Repo {
    tmp: PathBuf,
    home: PathBuf,
    repo: PathBuf,
    wt: PathBuf,
}

fn sh(dir: &Path, args: &[&str]) -> String {
    let mut all = vec![
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@t",
        "-c",
        "commit.gpgsign=false",
    ];
    all.extend(args);
    git(dir, &all).unwrap().trim().to_string()
}

fn commit(dir: &Path, file: &str) -> String {
    std::fs::write(dir.join(file), file).unwrap();
    sh(dir, &["add", "."]);
    sh(dir, &["commit", "-qm", file]);
    sh(dir, &["rev-parse", "HEAD"])
}

impl Repo {
    /// A repo on `main`, whose remote has it, and a worktree on `fix` with a commit.
    fn new(name: &str) -> Repo {
        let tmp = std::env::temp_dir().join(format!("obs-checks-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        let home = tmp.join("home");
        let repo = home.join("code/shop");
        std::fs::create_dir_all(&repo).unwrap();
        sh(&repo, &["init", "-q", "-b", "main"]);
        std::fs::write(repo.join(".gitignore"), ".env\nnotes/\n").unwrap();
        commit(&repo, "first");
        sh(&repo, &["update-ref", "refs/remotes/origin/main", "HEAD"]);
        sh(
            &repo,
            &[
                "symbolic-ref",
                "refs/remotes/origin/HEAD",
                "refs/remotes/origin/main",
            ],
        );
        let r = Repo {
            wt: home.join("code/shop-worktrees/fix"),
            tmp,
            home,
            repo,
        };
        r.add(&r.wt, "fix");
        commit(&r.wt, "cart");
        r
    }
    fn add(&self, at: &Path, branch: &str) {
        sh(
            &self.repo,
            &["worktree", "add", "-q", "-b", branch, at.to_str().unwrap()],
        );
    }
    fn why(&self, at: &Path) -> String {
        local(at, &self.repo, &self.home, None).unwrap_err()
    }
    fn tip(&self, branch: &str) -> Option<String> {
        git(
            &self.repo,
            &[
                "rev-parse",
                "--verify",
                "--quiet",
                &format!("refs/heads/{branch}"),
            ],
        )
        .ok()
    }
}

impl Drop for Repo {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.tmp);
    }
}

#[test]
fn a_clean_one_answers_its_commit_and_unsaved_work_keeps_it() {
    let r = Repo::new("clean");
    let head = sh(&r.wt, &["rev-parse", "HEAD"]);
    assert_eq!(local(&r.wt, &r.repo, &r.home, None), Ok(head.clone()));
    std::fs::write(r.wt.join("new.txt"), "x").unwrap();
    assert_eq!(r.why(&r.wt), "it has uncommitted changes");
    commit(&r.wt, "new.txt");
    assert_eq!(
        local(&r.wt, &r.repo, &r.home, Some(&head)).unwrap_err(),
        "it has new commits since it was checked"
    );
}

#[test]
fn a_file_git_ignores_keeps_it_unless_the_main_checkout_has_the_same() {
    let r = Repo::new("ignored");
    std::fs::write(r.wt.join(".env"), "KEY=1").unwrap();
    assert_eq!(r.why(&r.wt), "it has a file git ignores, .env");
    std::fs::write(r.repo.join(".env"), "KEY=1").unwrap();
    assert!(local(&r.wt, &r.repo, &r.home, None).is_ok());
    std::fs::write(r.wt.join(".env"), "KEY=2").unwrap();
    assert_eq!(r.why(&r.wt), "it has a file git ignores, .env");
}

#[test]
fn a_tauri_builds_schemas_dont_keep_it_and_a_phone_project_does() {
    let r = Repo::new("gen");
    std::fs::write(r.wt.join(".gitignore"), "src-tauri/gen/\n").unwrap();
    std::fs::create_dir_all(r.wt.join("src-tauri")).unwrap();
    commit(&r.wt, "src-tauri/build.rs");
    let gen = r.wt.join("src-tauri/gen");
    std::fs::create_dir_all(gen.join("schemas")).unwrap();
    std::fs::write(gen.join("schemas/desktop.json"), "{}").unwrap();
    assert!(local(&r.wt, &r.repo, &r.home, None).is_ok());
    std::fs::create_dir_all(gen.join("apple")).unwrap();
    std::fs::write(gen.join("apple/App.swift"), "x").unwrap();
    assert_eq!(r.why(&r.wt), "it has a file git ignores, src-tauri/gen/");
}

#[test]
fn a_locked_one_and_commits_on_no_branch_stay() {
    let r = Repo::new("detached");
    sh(&r.repo, &["worktree", "lock", r.wt.to_str().unwrap()]);
    assert_eq!(r.why(&r.wt), "git has it locked");
    sh(&r.repo, &["worktree", "unlock", r.wt.to_str().unwrap()]);
    sh(&r.wt, &["checkout", "-q", "--detach"]);
    let lost = commit(&r.wt, "aside");
    sh(&r.wt, &["checkout", "-q", "fix"]);
    assert_eq!(r.why(&r.wt), "it has commits on no branch");
    sh(&r.repo, &["branch", "kept", &lost]);
    assert!(local(&r.wt, &r.repo, &r.home, None).is_ok());
}

#[test]
fn one_where_nothing_was_committed_stays() {
    let r = Repo::new("unused");
    let at = r.home.join("code/shop-worktrees/idea");
    r.add(&at, "idea");
    assert_eq!(r.why(&at), "nothing was committed in it");
}

#[test]
fn the_main_checkout_and_worktrees_elsewhere_are_never_touched() {
    let r = Repo::new("elsewhere");
    assert_eq!(r.why(&r.repo), "it's the project's main checkout");
    let away = r.tmp.join("overnight/wt");
    r.add(&away, "night");
    commit(&away, "night");
    assert_eq!(r.why(&away), "it's outside the project's worktree folder");
    // Nor through a link inside the folder.
    let link = r.home.join("code/shop-worktrees/night");
    std::os::unix::fs::symlink(&away, &link).unwrap();
    assert_eq!(r.why(&link), "it's outside the project's worktree folder");
}

#[test]
fn a_branch_goes_only_at_the_commit_that_landed() {
    let r = Repo::new("branch");
    let landed = sh(&r.wt, &["rev-parse", "HEAD"]);
    let drop = |b: &str, at: &str| drop_branch(&r.repo, b, at);
    assert_eq!(
        drop("fix", &landed).unwrap_err(),
        "it's checked out elsewhere"
    );
    commit(&r.wt, "more");
    sh(&r.wt, &["checkout", "-q", "--detach"]);
    assert_eq!(
        drop("fix", &landed).unwrap_err(),
        "it has commits that aren't in what merged"
    );
    assert!(r.tip("fix").is_some());
    let tip = r.tip("fix").unwrap();
    assert_eq!(drop("fix", tip.trim()), Ok(()));
    assert_eq!(r.tip("fix"), None);
    sh(&r.repo, &["checkout", "-q", "-b", "other"]);
    let main = r.tip("main").unwrap();
    assert_eq!(
        drop("main", main.trim()).unwrap_err(),
        "it's the default branch"
    );
}
