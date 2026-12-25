//! checks.rs on real git repositories, in temporary folders of their own.

use super::checks::{drop_branch, local, touched};
use crate::cleanup::Places;
use crate::git::git;
use crate::test_merge::{merge, Merge};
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
    /// No folder for temporary files but one of its own.
    fn places(&self) -> Places {
        Places {
            home: self.home.clone(),
            temporary: vec![self.tmp.join("temp")],
        }
    }
    fn add(&self, at: &Path, branch: &str) {
        sh(
            &self.repo,
            &["worktree", "add", "-q", "-b", branch, at.to_str().unwrap()],
        );
    }
    fn why(&self, at: &Path) -> String {
        local(at, &self.repo, &self.places(), None).unwrap_err()
    }
    fn head(&self, at: &Path) -> Result<String, String> {
        local(at, &self.repo, &self.places(), None).map(|a| a.head)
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
    assert_eq!(r.head(&r.wt), Ok(head.clone()));
    std::fs::write(r.wt.join("new.txt"), "x").unwrap();
    assert_eq!(r.why(&r.wt), "it has uncommitted changes");
    commit(&r.wt, "new.txt");
    assert_eq!(
        local(&r.wt, &r.repo, &r.places(), Some(&head)).unwrap_err(),
        "it has new commits since it was checked"
    );
}

#[test]
fn a_file_git_ignores_keeps_it_unless_the_main_checkout_has_the_same() {
    let r = Repo::new("ignored");
    std::fs::write(r.wt.join(".env"), "KEY=1").unwrap();
    assert_eq!(r.why(&r.wt), "it has a file git ignores, .env");
    std::fs::write(r.repo.join(".env"), "KEY=1").unwrap();
    assert!(local(&r.wt, &r.repo, &r.places(), None).is_ok());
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
    assert!(local(&r.wt, &r.repo, &r.places(), None).is_ok());
    std::fs::create_dir_all(gen.join("apple")).unwrap();
    std::fs::write(gen.join("apple/App.swift"), "x").unwrap();
    assert_eq!(r.why(&r.wt), "it has a file git ignores, src-tauri/gen/");
}

/// Write files there, their folders too.
fn put(at: &Path, files: &[&str]) {
    for f in files {
        let f = at.join(f);
        std::fs::create_dir_all(f.parent().unwrap()).unwrap();
        std::fs::write(f, "x").unwrap();
    }
}

/// `main` with a list of what the project makes again, fetched as origin's.
fn listed(r: &Repo, list: &str) {
    std::fs::write(r.repo.join(".rebuildable"), list).unwrap();
    commit(&r.repo, "second");
    sh(&r.repo, &["update-ref", "refs/remotes/origin/main", "HEAD"]);
}

const IGNORES: &str = ".env\nnotes/\n.sandbox/\ndist-*/\ngen.ts\ntake/\n.expo/\n.claude/\n";

fn ignoring(name: &str) -> Repo {
    let r = Repo::new(name);
    std::fs::write(r.wt.join(".gitignore"), IGNORES).unwrap();
    // git names a folder with nothing of its own in it, not what's in that.
    put(&r.wt, &["src/shop.ts", "mobile/app.ts"]);
    commit(&r.wt, "ignores");
    r
}

#[test]
fn what_the_project_names_as_made_again_doesnt_keep_it() {
    let r = ignoring("named");
    let goes = || local(&r.wt, &r.repo, &r.places(), None).is_ok();
    put(
        &r.wt,
        &[".sandbox/repos/demo/.git/HEAD", ".sandbox/data/x.db"],
    );
    assert_eq!(r.why(&r.wt), "it has a file git ignores, .sandbox/");
    // Said by a branch of its own files, it counts for nothing.
    let list = "# made again\n.sandbox/\ndist-leads/\nsrc/gen.ts\n";
    std::fs::write(r.wt.join(".rebuildable"), list).unwrap();
    commit(&r.wt, "third");
    assert_eq!(r.why(&r.wt), "it has a file git ignores, .sandbox/");
    listed(&r, list);
    assert!(goes());
    put(&r.wt, &["dist-leads/leads.mjs", "src/gen.ts"]);
    assert!(goes());
    // What isn't on it stays, a name that only starts the same too.
    for other in ["dist-leads-old/a", "take/1.png", "notes/plan.md", "gen.ts"] {
        put(&r.wt, &[other]);
        let why = r.why(&r.wt);
        assert!(why.starts_with("it has a file git ignores, "), "{why}");
        let top = other.split('/').next().unwrap();
        let at = r.wt.join(top);
        let _ = std::fs::remove_dir_all(&at).or_else(|_| std::fs::remove_file(&at));
        assert!(goes(), "{other}");
    }
}

#[test]
fn a_secret_in_a_named_folder_keeps_it() {
    let r = ignoring("secret");
    listed(&r, ".sandbox/\n.env\n");
    put(&r.wt, &[".sandbox/own/.env.example"]);
    assert!(local(&r.wt, &r.repo, &r.places(), None).is_ok());
    put(&r.wt, &[".sandbox/own/.env.local"]);
    assert_eq!(r.why(&r.wt), "it has a file git ignores, .sandbox/");
    std::fs::remove_dir_all(r.wt.join(".sandbox")).unwrap();
    // Nor can a list say a .env is made again.
    put(&r.wt, &[".env"]);
    assert_eq!(r.why(&r.wt), "it has a file git ignores, .env");
}

#[test]
fn a_removal_that_was_asked_for_stays_off_a_sandbox_still_running() {
    let r = ignoring("running");
    listed(&r, ".sandbox/\n");
    put(&r.wt, &[".sandbox/data/x.db"]);
    let keep = || {
        let roots = r.places().folders(&r.repo);
        let merged = crate::cleanup::Expect {
            head: None,
            merged: true,
        };
        crate::cleanup::check(&r.wt, &r.repo, &r.home, &roots, true, &merged).keep
    };
    let open = std::fs::File::open(r.wt.join(".sandbox/data/x.db")).unwrap();
    let mut job = std::process::Command::new("sleep")
        .arg("30")
        .current_dir("/")
        .stdin(open)
        .spawn()
        .unwrap();
    let why = keep();
    let runs = job.try_wait().unwrap().is_none();
    job.kill().unwrap();
    job.wait().unwrap();
    let pid = job.id();
    let uses = format!("a process that's still running (PID {pid}) uses its .sandbox/");
    assert_eq!((why, runs), (Some(uses), true));
    assert_eq!(keep(), None);
}

#[test]
fn what_every_projects_tools_make_and_nebulas_settings_dont_keep_it() {
    let r = ignoring("tools");
    put(
        &r.wt,
        &[
            "dist-web/index.html",
            "mobile/.expo/README.md",
            ".claude/settings.local.json",
        ],
    );
    assert!(local(&r.wt, &r.repo, &r.places(), None).is_ok());
    put(&r.wt, &[".claude/notes.md"]);
    assert_eq!(r.why(&r.wt), "it has a file git ignores, .claude/notes.md");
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
    assert!(local(&r.wt, &r.repo, &r.places(), None).is_ok());
}

#[test]
fn it_says_whether_anything_was_committed_there_and_is_only_here() {
    let r = Repo::new("unused");
    let at = r.home.join("code/shop-worktrees/idea");
    r.add(&at, "idea");
    let is = |at: &Path| {
        let a = local(at, &r.repo, &r.places(), None).unwrap();
        (a.worked, a.unpushed)
    };
    assert_eq!(is(&at), (false, false));
    assert_eq!(is(&r.wt), (true, true));
    sh(
        &r.repo,
        &["update-ref", "refs/remotes/origin/fix", "refs/heads/fix"],
    );
    assert_eq!(is(&r.wt), (true, false));
}

#[test]
fn a_changed_file_is_when_it_was_last_touched() {
    let r = Repo::new("touched");
    let was = touched(&r.wt, false).unwrap();
    let now = chrono::Utc::now().timestamp_millis();
    assert!((now - was).abs() < 60_000, "{was} against {now}");
    let ahead = std::time::SystemTime::now() + std::time::Duration::from_secs(3600);
    let f = std::fs::File::options().write(true).open(r.wt.join("cart"));
    f.unwrap().set_modified(ahead).unwrap();
    assert!(touched(&r.wt, false).unwrap() > now + 3_500_000);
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

/// Every file there and git's record of it as if last touched an hour ago.
fn rested(r: &Repo, at: &Path) {
    let admin = sh(at, &["rev-parse", "--absolute-git-dir"]);
    for dir in [at, Path::new(&admin)] {
        let ok = std::process::Command::new("find")
            .arg(dir)
            .args(["-exec", "touch", "-h", "-t", "202601010000", "{}", "+"])
            .status()
            .unwrap();
        assert!(ok.success(), "{}", r.tmp.display());
    }
}

#[test]
fn an_agents_worktree_and_a_scratch_one_may_go_once_nothing_happens_there() {
    let r = Repo::new("scratch");
    for (n, at) in [
        r.repo.join(".claude/worktrees/agent-1"),
        r.tmp.join("temp/s/12/scratchpad/wt"),
    ]
    .into_iter()
    .enumerate()
    {
        r.add(&at, &format!("b{n}"));
        let head = commit(&at, "work");
        assert_eq!(
            r.why(&at),
            "something changed in it less than 30 minutes ago"
        );
        rested(&r, &at);
        assert_eq!(r.head(&at), Ok(head));
        // A process that works in it, whoever's it is.
        let mut job = std::process::Command::new("sleep")
            .arg("30")
            .current_dir(&at)
            .spawn()
            .unwrap();
        let why = r.why(&at);
        job.kill().unwrap();
        job.wait().unwrap();
        assert_eq!(why, "a process is working in it");
        std::fs::write(at.join("new"), "x").unwrap();
        assert_eq!(r.why(&at), "it has uncommitted changes");
    }
}

#[test]
fn a_folder_of_another_project_in_a_scratch_place_is_never_touched() {
    let (r, other) = (Repo::new("ours"), Repo::new("theirs"));
    let at = r.tmp.join("temp/wt");
    other.add(&at, "theirs");
    commit(&at, "work");
    assert_eq!(
        r.why(&at),
        "git doesn't list it as one of the project's worktrees"
    );
}

#[test]
fn what_git_doesnt_look_at_or_wont_remove_keeps_it() {
    let r = Repo::new("blind");
    sh(&r.wt, &["update-index", "--skip-worktree", "cart"]);
    std::fs::write(r.wt.join("cart"), "edited").unwrap();
    assert_eq!(r.why(&r.wt), "git was told not to look at cart");
    sh(&r.wt, &["update-index", "--no-skip-worktree", "cart"]);
    sh(&r.wt, &["checkout", "-q", "cart"]);
    let sub = format!("160000,{},lib", sh(&r.wt, &["rev-parse", "HEAD"]));
    sh(&r.wt, &["update-index", "--add", "--cacheinfo", &sub]);
    std::fs::create_dir_all(r.wt.join("lib")).unwrap();
    sh(&r.wt, &["commit", "-qm", "lib"]);
    assert_eq!(r.why(&r.wt), "it has a submodule, which git won't remove");
}

/// main with a commit of its own, as origin has it.
fn main_moves(r: &Repo, file: &str) -> String {
    let at = commit(&r.repo, file);
    sh(&r.repo, &["update-ref", "refs/remotes/origin/main", "HEAD"]);
    at
}

#[test]
fn a_merge_is_told_from_one_with_work_of_its_own() {
    let r = Repo::new("merge");
    let fix = sh(&r.wt, &["rev-parse", "HEAD"]);
    let main = main_moves(&r, "second");
    sh(&r.wt, &["checkout", "-q", "--detach"]);
    let at = |c: &str| merge(&r.wt, c).unwrap();
    assert_eq!(at(&fix), Merge::No);
    sh(&r.wt, &["merge", "-q", "--no-edit", "origin/main"]);
    let plain = sh(&r.wt, &["rev-parse", "HEAD"]);
    assert_eq!(at(&plain), Merge::Plain([fix, main]));
    // Something changed along with it.
    std::fs::write(r.wt.join("cart"), "more").unwrap();
    sh(&r.wt, &["commit", "-qa", "--amend", "--no-edit"]);
    assert_eq!(at("HEAD"), Merge::Own);
    // A conflict someone settled.
    sh(&r.wt, &["checkout", "-q", "-B", "fix", &plain]);
    commit(&r.wt, "clash");
    std::fs::write(r.repo.join("clash"), "main's").unwrap();
    sh(&r.repo, &["add", "."]);
    sh(&r.repo, &["commit", "-qm", "clash"]);
    let merged = git(
        &r.wt,
        &[
            "-c",
            "user.name=t",
            "-c",
            "user.email=t@t",
            "merge",
            "-q",
            "main",
        ],
    );
    assert!(merged.is_err());
    commit(&r.wt, "clash");
    assert_eq!(at("HEAD"), Merge::Own);
}

#[test]
fn a_reviewers_merge_left_behind_doesnt_keep_it_and_work_in_one_does() {
    let r = Repo::new("left-merge");
    main_moves(&r, "second");
    let review = || {
        sh(&r.wt, &["checkout", "-q", "--detach", "fix"]);
        sh(&r.wt, &["merge", "-q", "--no-edit", "origin/main"]);
    };
    review();
    // The next round, from the pull request's branch again.
    sh(&r.wt, &["checkout", "-q", "fix"]);
    commit(&r.wt, "round two");
    review();
    assert!(local(&r.wt, &r.repo, &r.places(), None).is_ok());
    std::fs::write(r.wt.join("cart"), "a fix of the reviewer's").unwrap();
    sh(&r.wt, &["commit", "-qa", "--amend", "--no-edit"]);
    sh(&r.wt, &["checkout", "-q", "fix"]);
    assert_eq!(r.why(&r.wt), "it has commits on no branch");
}
