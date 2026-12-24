use super::*;
use std::process::Command;

fn sh_git(dir: &Path, args: &[&str]) {
    let ok = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args([
            "-c",
            "user.email=t@example.com",
            "-c",
            "user.name=t",
            "-c",
            "init.defaultBranch=main",
        ])
        .args(args)
        .output()
        .unwrap();
    assert!(
        ok.status.success(),
        "git {args:?}: {}",
        String::from_utf8_lossy(&ok.stderr)
    );
}

/// A repo at `<tmp>/home/code/shop` with a worktree at
/// `<tmp>/home/code/shop-worktrees/fix`.
fn fixture(name: &str) -> (PathBuf, PathBuf, PathBuf, PathBuf) {
    let tmp =
        std::env::temp_dir().join(format!("observatory-cleanup-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&tmp);
    let home = tmp.join("home");
    let repo = home.join("code/shop");
    std::fs::create_dir_all(&repo).unwrap();
    sh_git(&repo, &["init", "-q"]);
    std::fs::write(repo.join(".gitignore"), ".env\nnode_modules/\n").unwrap();
    sh_git(&repo, &["add", "."]);
    sh_git(&repo, &["commit", "-qm", "first"]);
    let wt = home.join("code/shop-worktrees/fix");
    sh_git(
        &repo,
        &["worktree", "add", "-q", "-b", "fix", wt.to_str().unwrap()],
    );
    (tmp, home, repo, wt)
}

/// The policy judged it merged at whatever HEAD is.
const MERGED: Expect = Expect {
    head: None,
    merged: true,
};

#[test]
fn a_linked_worktree_inside_the_root_may_go() {
    let (tmp, home, repo, wt) = fixture("ok");
    let roots = vec![home.join("code/shop-worktrees")];
    let c = check(&wt, &repo, &home, &roots, true, &MERGED);
    assert_eq!(c.keep, None);
    // Build output doesn't keep it; a .env does.
    std::fs::create_dir_all(wt.join("node_modules/x")).unwrap();
    std::fs::write(wt.join("node_modules/x/i.js"), "").unwrap();
    assert_eq!(check(&wt, &repo, &home, &roots, true, &MERGED).keep, None);
    std::fs::write(wt.join(".env"), "TOKEN=x").unwrap();
    let c = check(&wt, &repo, &home, &roots, true, &MERGED);
    assert_eq!(
        c.keep.as_deref(),
        Some("it has files git ignores, like .env")
    );
    assert_eq!(c.local, vec![".env".to_string()]);
    // keepWhen: uncommitted doesn't look at ignored files.
    assert_eq!(check(&wt, &repo, &home, &roots, false, &MERGED).keep, None);
    let _ = std::fs::remove_dir_all(&tmp);
}

/// macOS's temp folder is reached through a symlink (`/var` to
/// `/private/var`), and git lists worktrees by their resolved paths.
#[cfg(unix)]
#[test]
fn a_worktree_reached_through_a_symlinked_folder_is_the_one_git_lists() {
    let (tmp, _, _, _) = fixture("link");
    let link = tmp.with_extension("link");
    let _ = std::fs::remove_file(&link);
    std::os::unix::fs::symlink(&tmp, &link).unwrap();
    let home = link.join("home");
    let repo = home.join("code/shop");
    let wt = home.join("code/shop-worktrees/fix");
    let roots = vec![home.join("code/shop-worktrees")];
    assert_eq!(check(&wt, &repo, &home, &roots, true, &MERGED).keep, None);
    assert_eq!(
        git_refusal(&repo, &repo).unwrap().as_deref(),
        Some("git says it's the main checkout")
    );
    let _ = std::fs::remove_file(&link);
    let _ = std::fs::remove_dir_all(&tmp);
}

#[test]
fn the_checkout_is_judged_as_it_is_now_not_as_last_polled() {
    let (tmp, home, repo, wt) = fixture("state");
    let head = git(&wt, &["rev-parse", "HEAD"]).unwrap().trim().to_string();
    assert_eq!(state_refusal(&wt, Some(&head), true).unwrap(), None);
    // The app's own files don't count as changes.
    std::fs::create_dir_all(wt.join(".claude")).unwrap();
    std::fs::write(wt.join(".claude/settings.local.json"), "{}").unwrap();
    std::fs::create_dir_all(wt.join(".observatory")).unwrap();
    std::fs::write(wt.join(".observatory/setup.log"), "ok").unwrap();
    assert_eq!(state_refusal(&wt, Some(&head), true).unwrap(), None);
    assert_eq!(local_files(&wt, &[], 5).unwrap(), Vec::<String>::new());
    // Never pushed and not merged: kept.
    assert_eq!(
        state_refusal(&wt, Some(&head), false).unwrap().as_deref(),
        Some("it has commits that aren't pushed")
    );
    // Your own file: kept.
    std::fs::write(wt.join("notes.txt"), "mine").unwrap();
    assert_eq!(
        state_refusal(&wt, Some(&head), true).unwrap().as_deref(),
        Some("it has uncommitted changes")
    );
    // A commit made since the policy looked: kept, even when merged.
    sh_git(&wt, &["add", "notes.txt"]);
    sh_git(&wt, &["commit", "-qm", "more"]);
    assert_eq!(
        state_refusal(&wt, Some(&head), true).unwrap().as_deref(),
        Some("it has new commits since it was checked")
    );
    let roots = vec![home.join("code/shop-worktrees")];
    let expect = Expect {
        head: Some(&head),
        merged: true,
    };
    assert!(check(&wt, &repo, &home, &roots, true, &expect)
        .keep
        .is_some());
    let _ = std::fs::remove_dir_all(&tmp);
}

#[test]
fn a_paused_rebase_keeps_a_checkout_that_looks_clean_and_landed() {
    let (tmp, _home, repo, wt) = fixture("rebase");
    let main = git(&repo, &["rev-parse", "--abbrev-ref", "HEAD"]).unwrap();
    let commit = |dir: &Path, text: &str| {
        std::fs::write(dir.join("same.txt"), text).unwrap();
        sh_git(dir, &["add", "same.txt"]);
        sh_git(dir, &["commit", "-qm", text]);
    };
    commit(&wt, "theirs");
    commit(&repo, "ours");
    // It stops at the conflict; the agent then clears it away.
    let _ = std::process::Command::new("git")
        .args(["-c", "user.email=t@t", "-c", "user.name=t", "rebase"])
        .arg(main.trim())
        .current_dir(&wt)
        .output();
    sh_git(&wt, &["reset", "-q", "--hard"]);
    let head = git(&wt, &["rev-parse", "HEAD"]).unwrap().trim().to_string();
    assert_eq!(git(&repo, &["rev-parse", "HEAD"]).unwrap().trim(), head);
    assert_eq!(
        state_refusal(&wt, Some(&head), true).unwrap().as_deref(),
        Some("a rebase is half done there")
    );
    let _ = std::fs::remove_dir_all(&tmp);
}

#[test]
fn every_path_guard_refuses() {
    let home = PathBuf::from("/Users/me");
    let repo = PathBuf::from("/Users/me/code/shop");
    let roots = vec![PathBuf::from("/Users/me/code/shop-worktrees")];
    let why = |p: &str| path_refusal(Path::new(p), &repo, &home, &roots);
    assert_eq!(why("").as_deref(), Some("its path isn't absolute"));
    assert_eq!(why("rel/x").as_deref(), Some("its path isn't absolute"));
    assert_eq!(why("/").as_deref(), Some("it's the root folder"));
    assert_eq!(
        why("/Users/me/code/shop").as_deref(),
        Some("it's the project's main checkout")
    );
    assert_eq!(
        why("/Users/me/code").as_deref(),
        Some("it holds the project's main checkout")
    );
    assert_eq!(
        why("/Users/me/code/shop-worktrees/../shop").as_deref(),
        Some("it's the project's main checkout")
    );
    assert_eq!(
        why("/Users").as_deref(),
        Some("it holds the project's main checkout")
    );
    assert_eq!(
        path_refusal(
            Path::new("/Users/other"),
            &repo,
            &home,
            &[PathBuf::from("/Users")]
        )
        .as_deref(),
        Some("it's a home folder")
    );
    assert_eq!(
        path_refusal(Path::new("/root"), &repo, &home, &[PathBuf::from("/")]).as_deref(),
        Some("it's a home folder")
    );
    assert_eq!(
        why("/Users/me/elsewhere/fix").as_deref(),
        Some("it's outside the project's worktree folder")
    );
    assert_eq!(
        why("/Users/me/code/shop-worktrees").as_deref(),
        Some("it's outside the project's worktree folder")
    );
    assert_eq!(why("/Users/me/code/shop-worktrees/fix"), None);
    let home_inside = path_refusal(
        Path::new("/Users/me/code/shop-worktrees/fix"),
        &repo,
        Path::new("/Users/me/code/shop-worktrees/fix/h"),
        &roots,
    );
    assert_eq!(home_inside.as_deref(), Some("it holds your home folder"));
}

#[test]
fn git_must_list_it_as_a_linked_worktree_with_a_true_link() {
    let (tmp, home, repo, wt) = fixture("git");
    let roots = vec![home.join("code/shop-worktrees"), home.join("code")];
    // The main checkout, by git's list.
    assert_eq!(
        git_refusal(&repo, &repo).unwrap().as_deref(),
        Some("git says it's the main checkout")
    );
    // A plain folder in the root that git doesn't list.
    let stray = home.join("code/shop-worktrees/stray");
    std::fs::create_dir_all(&stray).unwrap();
    assert_eq!(
        check(&stray, &repo, &home, &roots, false, &MERGED)
            .keep
            .as_deref(),
        Some("git doesn't list it as one of the project's worktrees")
    );
    // A nested worktree inside it.
    let nested = wt.join("inner");
    sh_git(
        &repo,
        &[
            "worktree",
            "add",
            "-q",
            "-b",
            "inner",
            nested.to_str().unwrap(),
        ],
    );
    assert_eq!(
        git_refusal(&wt, &repo).unwrap().as_deref(),
        Some("another worktree is inside it")
    );
    sh_git(&repo, &["worktree", "remove", nested.to_str().unwrap()]);
    // Its admin record pointing elsewhere: an orphan, kept.
    let admin = repo.join(".git/worktrees/fix/gitdir");
    std::fs::write(&admin, "/somewhere/else/.git\n").unwrap();
    // The folder's link and the repo's record now disagree.
    let c = check(&wt, &repo, &home, &roots, false, &MERGED);
    assert!(c.keep.is_some(), "{c:?}");
    let _ = std::fs::remove_dir_all(&tmp);
}

/// As on pc on 2026-12-21: one worktree in the project's folder, one a thread
/// made in a folder for temporary files, and one somewhere else.
#[test]
fn where_the_others_are_doesnt_move_the_projects_folder() {
    let (tmp, home, repo, wt) = fixture("folders");
    let places = Places {
        home: home.clone(),
        temporary: vec![tmp.join("temp")],
    };
    let (scratch, away) = (tmp.join("temp/obs-pixel-live"), tmp.join("overnight/wt"));
    for (branch, at) in [("scratch", &scratch), ("away", &away)] {
        let at = at.to_str().unwrap();
        sh_git(&repo, &["worktree", "add", "-q", "-b", branch, at]);
    }
    let keep = |at: &Path, auto| {
        let roots = places.for_removal(at, &repo, auto);
        check(at, &repo, &home, &roots, false, &MERGED).keep
    };
    for at in [&wt, &scratch] {
        assert_eq!((keep(at, true), keep(at, false)), (None, None));
    }
    // Only when it's asked for by name.
    let outside = "it's outside the project's worktree folder";
    assert_eq!(keep(&away, true).as_deref(), Some(outside));
    assert_eq!(keep(&away, false), None);
    // Nor from an overnight run's folder among the temporary ones.
    let dated = tmp.join("temp/overnight-2026-10-31/wt");
    let at = dated.to_str().unwrap();
    sh_git(&repo, &["worktree", "add", "-q", "-b", "dated", at]);
    assert_eq!(keep(&dated, true).as_deref(), Some(outside));
    assert!(places.root(&dated, &repo).is_none());
    // Nor is a folder that isn't a worktree one because its parent is given.
    std::fs::create_dir_all(tmp.join("photos")).unwrap();
    assert!(keep(&tmp.join("photos"), false).is_some());
    assert!(keep(&repo, false).is_some() && keep(&home, false).is_some());
    let _ = std::fs::remove_dir_all(&tmp);
}

#[test]
fn the_pcs_build_folder_is_for_temporary_checkouts_and_the_rest_of_its_disk_isnt() {
    let here = Places::here();
    let repo = Path::new("/data/repos/shop");
    let may = |at: &str| {
        let roots = here.for_removal(Path::new(at), repo, true);
        path_refusal(Path::new(at), repo, &here.home, &roots).is_none()
    };
    assert!(may("/data2/build/fix") && may("/data2/build/later/tidy"));
    for at in [
        "/data2/build",
        "/data2/build-kept/fix",
        "/data2/models/fix",
        "/data2/build/overnight-2026-12-01/fix",
    ] {
        assert!(!may(at), "{at}");
    }
}
