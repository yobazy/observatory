use super::*;
use std::process::Command;

fn temp(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("obs-add-clone-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn git(dir: &Path, args: &[&str]) {
    let out = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(args)
        .env("GIT_AUTHOR_NAME", "T")
        .env("GIT_AUTHOR_EMAIL", "t@example.com")
        .env("GIT_COMMITTER_NAME", "T")
        .env("GIT_COMMITTER_EMAIL", "t@example.com")
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "git {args:?}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
}

/// A bare repo with one commit, at `root/shop.git`; its file:// URL.
fn bare_with_a_commit(root: &Path) -> String {
    let work = root.join("work");
    std::fs::create_dir_all(&work).unwrap();
    git(&work, &["init", "-q"]);
    std::fs::write(work.join("README.md"), "# shop\n").unwrap();
    git(&work, &["add", "."]);
    git(&work, &["commit", "-q", "-m", "first"]);
    git(root, &["clone", "-q", "--bare", "work", "shop.git"]);
    format!("file://{}", root.join("shop.git").display())
}

#[test]
fn the_target_folder_is_the_repos_name_however_its_given() {
    let cases = [
        ("yobazy/observatory", "observatory"),
        ("https://github.com/yobazy/observatory", "observatory"),
        ("https://github.com/yobazy/observatory.git", "observatory"),
        ("https://github.com/yobazy/observatory/", "observatory"),
        ("git@github.com:yobazy/observatory.git", "observatory"),
        ("ssh://git@pc/srv/git/tools.git", "tools"),
        ("/data/repos/shop.git", "shop"),
    ];
    for (input, want) in cases {
        assert_eq!(
            repo_folder(&clone_source(input)).as_deref(),
            Some(want),
            "{input}"
        );
    }
    assert_eq!(repo_folder(""), None);
}

#[test]
fn a_github_shorthand_clones_over_https_and_a_url_goes_as_it_is() {
    assert_eq!(
        clone_source(" yobazy/observatory "),
        "https://github.com/yobazy/observatory.git"
    );
    assert_eq!(
        clone_source("yobazy/observatory.git"),
        "https://github.com/yobazy/observatory.git"
    );
    assert_eq!(
        clone_source("git@github.com:yobazy/observatory.git"),
        "git@github.com:yobazy/observatory.git"
    );
    assert_eq!(clone_source("./repos/shop"), "./repos/shop");
    assert_eq!(clone_source("/srv/shop.git"), "/srv/shop.git");
}

#[test]
fn gits_progress_lines_read_as_a_phase_and_a_percent() {
    assert_eq!(
        parse_progress("Receiving objects:  45% (450/1000), 1.20 MiB | 2.00 MiB/s"),
        Some(("Receiving objects".into(), 45))
    );
    assert_eq!(
        parse_progress("remote: Counting objects: 100% (3/3), done."),
        Some(("Counting objects".into(), 100))
    );
    assert_eq!(
        parse_progress("Resolving deltas:   0% (0/12)"),
        Some(("Resolving deltas".into(), 0))
    );
    assert_eq!(parse_progress("Cloning into '/tmp/shop'..."), None);
    assert_eq!(parse_progress("fatal: repository 'x' does not exist"), None);
    assert_eq!(parse_progress("remote: Total 3 (delta 0), reused 0"), None);
}

#[test]
fn a_clone_reports_progress_and_lands_in_the_folder_named() {
    let root = temp("lands");
    let url = bare_with_a_commit(&root);
    // The parent is made when it's missing.
    let parent = root.join("Programming");
    let job = CloneJob::default();
    let got = clone_into(&url, &parent, "shop-2", &job).unwrap();
    assert_eq!(got, std::fs::canonicalize(parent.join("shop-2")).unwrap());
    assert_eq!(
        std::fs::read_to_string(got.join("README.md")).unwrap(),
        "# shop\n"
    );
    let state = job.state();
    assert!(state.done);
    assert_eq!(state.path, Some(got));
    assert_eq!(state.percent, Some(100));
    assert!(state.phase.is_some(), "{state:?}");
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn a_failed_clone_removes_the_folder_it_made_and_says_gits_reason() {
    let root = temp("failed");
    let job = CloneJob::default();
    let missing = format!("file://{}", root.join("missing.git").display());
    let err = clone_into(&missing, &root, "missing", &job).unwrap_err();
    assert!(
        err.starts_with(&format!(
            "'{}' does not appear to be a git repository",
            root.join("missing.git").display()
        )),
        "{err}"
    );
    assert!(!err.contains("fatal:"), "{err}");
    assert!(!root.join("missing").exists());
    assert_eq!(job.state().error.as_deref(), Some(err.as_str()));
    // An empty folder that was there before stays, still empty.
    std::fs::create_dir_all(root.join("kept")).unwrap();
    assert!(clone_into(&missing, &root, "kept", &CloneJob::default()).is_err());
    assert_eq!(std::fs::read_dir(root.join("kept")).unwrap().count(), 0);
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn a_cancelled_clone_stops_and_leaves_nothing() {
    let root = temp("cancel");
    let url = bare_with_a_commit(&root);
    let job = CloneJob::default();
    job.cancel();
    let err = clone_into(&url, &root, "shop", &job).unwrap_err();
    assert_eq!(err, "Clone cancelled.");
    assert!(!root.join("shop").exists());
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn an_existing_folder_with_something_in_it_is_refused_and_left_alone() {
    let root = temp("taken");
    let target = root.join("shop");
    std::fs::create_dir_all(&target).unwrap();
    std::fs::write(target.join("notes.txt"), "mine").unwrap();
    let err = clone_into("/nowhere/shop.git", &root, "shop", &CloneJob::default()).unwrap_err();
    assert_eq!(
        err,
        format!("{} already exists and isn't empty.", target.display())
    );
    assert_eq!(
        std::fs::read_to_string(target.join("notes.txt")).unwrap(),
        "mine"
    );
    for (name, why) in [
        ("a/b", "A name, not a path: no slashes."),
        ("..", ".. isn't a folder name."),
        ("", "Give it a name."),
    ] {
        assert_eq!(
            clone_into("/nowhere/shop.git", &root, name, &CloneJob::default()).unwrap_err(),
            why
        );
    }
    assert!(clone_into("--upload-pack=x", &root, "x", &CloneJob::default()).is_err());
    std::fs::remove_dir_all(root).unwrap();
}
