//! The last checks before the cleanup policy (cleanupPolicy.ts) removes a
//! worktree on its own: path guards that refuse the home folder, the main
//! checkout, anything holding the repo or outside the project's worktree
//! folder; git's own list, which must have the folder as a linked (not
//! main) worktree with nothing nested in it; the orphan check, that its
//! `.git` file points into the repo's `worktrees/` and back; and the files
//! git ignores that aren't regenerated build output, like a `.env`, which
//! keep it when the policy says to. Removal itself still goes through
//! nebula's DeleteWorktree without force, so git refuses a dirty checkout.
//!
//! Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
//! src/main/workspaces/removal/worktree-removal-safety.ts,
//! src/main/workspaces/removal/worktree-removal-home-guard.ts

use crate::git::git;
use crate::scope_guard::lexical;
use serde::Serialize;
use std::path::{Path, PathBuf};

/// Folders of build output and caches that come back on their own, so an
/// ignored file inside one doesn't keep a worktree.
const REGENERABLE: &[&str] = &[
    "node_modules",
    "dist",
    "build",
    "target",
    ".venv",
    "venv",
    "__pycache__",
    ".next",
    ".nuxt",
    ".turbo",
    ".cache",
    ".parcel-cache",
    "coverage",
    ".pytest_cache",
    ".mypy_cache",
    ".gradle",
    "DerivedData",
    ".DS_Store",
];

/// Why `path` may never be removed by the policy, or None. `roots` are the
/// folders the project's worktrees live in.
pub fn path_refusal(path: &Path, repo: &Path, home: &Path, roots: &[PathBuf]) -> Option<String> {
    if path.as_os_str().is_empty() || !path.is_absolute() {
        return Some("its path isn't absolute".into());
    }
    let path = lexical(path);
    let repo = lexical(repo);
    let home = lexical(home);
    if path.parent().is_none() {
        return Some("it's the root folder".into());
    }
    if path == repo {
        return Some("it's the project's main checkout".into());
    }
    if repo.starts_with(&path) {
        return Some("it holds the project's main checkout".into());
    }
    if home.starts_with(&path) {
        return Some("it holds your home folder".into());
    }
    // `/home/x`, `/Users/x`, `/root` and their parents: someone's home.
    let parts: Vec<_> = path.components().collect();
    let first = parts
        .get(1)
        .map(|c| c.as_os_str().to_string_lossy().into_owned());
    if matches!(first.as_deref(), Some("home" | "Users")) && parts.len() <= 3 {
        return Some("it's a home folder".into());
    }
    if first.as_deref() == Some("root") && parts.len() <= 2 {
        return Some("it's a home folder".into());
    }
    if !roots.iter().any(|r| {
        let r = lexical(r);
        path.starts_with(&r) && path != r
    }) {
        return Some("it's outside the project's worktree folder".into());
    }
    None
}

/// A path as git names it: with any symlinks on the way resolved (macOS's
/// `/var` is one, to `/private/var`), so the folder the app knows and the
/// one git lists compare equal. A path that's gone is only tidied.
fn real(path: &Path) -> PathBuf {
    std::fs::canonicalize(path).unwrap_or_else(|_| lexical(path))
}

/// The linked worktrees git lists for the repo, main first, by path.
fn listed(repo: &Path) -> Result<Vec<PathBuf>, String> {
    let out = git(repo, &["worktree", "list", "--porcelain"])?;
    Ok(out
        .lines()
        .filter_map(|l| l.strip_prefix("worktree "))
        .map(|p| real(Path::new(p)))
        .collect())
}

/// Why git's records rule the folder out, or None: it must be a linked
/// worktree of `repo` (not its main one), hold no other worktree, and its
/// `.git` file must point into the repo's `worktrees/` folder whose
/// `gitdir` points back.
pub fn git_refusal(path: &Path, repo: &Path) -> Result<Option<String>, String> {
    let path = real(path);
    let all = listed(repo)?;
    let Some(main) = all.first() else {
        return Ok(Some("git lists no worktrees for the project".into()));
    };
    if &path == main {
        return Ok(Some("git says it's the main checkout".into()));
    }
    if !all.contains(&path) {
        return Ok(Some(
            "git doesn't list it as one of the project's worktrees".into(),
        ));
    }
    if all.iter().any(|w| w != &path && w.starts_with(&path)) {
        return Ok(Some("another worktree is inside it".into()));
    }
    let dot_git = path.join(".git");
    let Ok(text) = std::fs::read_to_string(&dot_git) else {
        return Ok(Some("its .git isn't a worktree's link file".into()));
    };
    let Some(admin) = text.trim().strip_prefix("gitdir: ") else {
        return Ok(Some("its .git file has no gitdir".into()));
    };
    let admin = real(&path.join(admin.trim()));
    let common = git(
        repo,
        &["rev-parse", "--path-format=absolute", "--git-common-dir"],
    )?;
    let common = real(Path::new(common.trim()));
    if admin.parent() != Some(common.join("worktrees").as_path()) {
        return Ok(Some(
            "its .git file points outside the repo's worktrees".into(),
        ));
    }
    let back = std::fs::read_to_string(admin.join("gitdir")).unwrap_or_default();
    if real(Path::new(back.trim())) != dot_git {
        return Ok(Some("the repo's record of it points somewhere else".into()));
    }
    Ok(None)
}

/// Files the app and nebula put in every worktree themselves: losing them
/// loses nothing of yours.
pub fn app_owned(rel: &str) -> bool {
    rel == ".claude/settings.local.json"
        || rel == ".observatory/"
        || rel.starts_with(".observatory/")
}

const IGNORED: &[&str] = &[
    "ls-files",
    "--others",
    "--ignored",
    "--exclude-standard",
    "--directory",
    "--no-empty-directory",
];

/// Files git ignores in the checkout that aren't regenerable output or the
/// app's own: what `keepWhen: any-local-files` keeps a worktree for. At most `cap`.
pub fn local_files(path: &Path, cap: usize) -> Result<Vec<String>, String> {
    let out = git(path, IGNORED)?;
    let mut files = Vec::new();
    for l in out.lines().filter(|l| !l.is_empty()) {
        // A whole ignored `.claude/` folder: look inside, since nebula's
        // settings file lives there.
        if l == ".claude/" {
            // Without `--directory`, or git names the folder again instead
            // of the files in it.
            let inner = git(
                path,
                &[
                    "ls-files",
                    "--others",
                    "--ignored",
                    "--exclude-standard",
                    "--",
                    ".claude",
                ],
            )?;
            files.extend(inner.lines().filter(|f| !f.is_empty()).map(String::from));
        } else {
            files.push(l.to_string());
        }
    }
    Ok(files
        .into_iter()
        .filter(|l| {
            !app_owned(l)
                && !l
                    .trim_end_matches('/')
                    .split('/')
                    .any(|part| REGENERABLE.contains(&part))
        })
        .take(cap)
        .collect())
}

/// What git is in the middle of in the checkout, if anything. Its work can
/// then be somewhere HEAD doesn't show: a paused rebase leaves the branch's
/// commits only on the branch, with a clean checkout on main's.
fn under_way(path: &Path) -> Result<Option<&'static str>, String> {
    let dir = git(path, &["rev-parse", "--absolute-git-dir"])?;
    let dir = Path::new(dir.trim());
    Ok([
        ("rebase-merge", "a rebase"),
        ("rebase-apply", "a rebase"),
        ("MERGE_HEAD", "a merge"),
        ("CHERRY_PICK_HEAD", "a cherry-pick"),
        ("REVERT_HEAD", "a revert"),
        ("BISECT_LOG", "a bisect"),
    ]
    .into_iter()
    .find(|(file, _)| dir.join(file).exists())
    .map(|(_, what)| what))
}

/// Why the checkout as it is now must stay, read from git itself right
/// before removal rather than from the app's last poll: HEAD moved from
/// `head` (the commit the policy judged), a rebase or merge half done there,
/// changes git would lose (other than the app's own files), or, unless its PR merged that commit, commits
/// no remote has.
pub fn state_refusal(
    path: &Path,
    head: Option<&str>,
    merged: bool,
) -> Result<Option<String>, String> {
    let now = git(path, &["rev-parse", "HEAD"])?.trim().to_string();
    if let Some(h) = head.filter(|h| !h.is_empty()) {
        if now != h {
            return Ok(Some("it has new commits since it was checked".into()));
        }
    }
    if let Some(what) = under_way(path)? {
        return Ok(Some(format!("{what} is half done there")));
    }
    let status = git(path, &["status", "--porcelain=v1", "--untracked-files=all"])?;
    if status
        .lines()
        .any(|l| l.len() > 3 && !app_owned(l[3..].trim_matches('"')))
    {
        return Ok(Some("it has uncommitted changes".into()));
    }
    if !merged {
        let unpushed = git(path, &["rev-list", "--count", "HEAD", "--not", "--remotes"])?;
        if unpushed.trim().parse::<u64>().unwrap_or(1) > 0 {
            return Ok(Some("it has commits that aren't pushed".into()));
        }
    }
    Ok(None)
}

#[derive(Serialize, Debug)]
pub struct Check {
    /// Why it stays, or None when it may go.
    pub keep: Option<String>,
    /// Ignored files it holds (first few), when asked for.
    pub local: Vec<String>,
}

pub struct Expect<'a> {
    /// The commit the policy judged; removal is refused if HEAD moved.
    pub head: Option<&'a str>,
    /// Its PR merged that commit, so commits no remote has are fine.
    pub merged: bool,
}

pub fn check(
    path: &Path,
    repo: &Path,
    home: &Path,
    roots: &[PathBuf],
    any_local_files: bool,
    expect: &Expect,
) -> Check {
    let keep = |why: String| Check {
        keep: Some(why),
        local: Vec::new(),
    };
    if let Some(why) = path_refusal(path, repo, home, roots) {
        return keep(why);
    }
    match git_refusal(path, repo) {
        Ok(Some(why)) => return keep(why),
        Err(e) => return keep(format!("couldn't ask git: {e}")),
        Ok(None) => {}
    }
    match state_refusal(path, expect.head, expect.merged) {
        Ok(Some(why)) => return keep(why),
        Err(e) => return keep(format!("couldn't ask git: {e}")),
        Ok(None) => {}
    }
    if !any_local_files {
        return Check {
            keep: None,
            local: Vec::new(),
        };
    }
    match local_files(path, 5) {
        Ok(local) if local.is_empty() => Check { keep: None, local },
        Ok(local) => Check {
            keep: Some(format!("it has files git ignores, like {}", local[0])),
            local,
        },
        Err(e) => keep(format!("couldn't list its ignored files: {e}")),
    }
}

/// The checks for one worktree the policy would remove.
#[tauri::command]
pub async fn cleanup_check(
    path: String,
    repo: String,
    roots: Vec<String>,
    any_local_files: bool,
    head: Option<String>,
    merged: bool,
) -> Check {
    let roots: Vec<PathBuf> = roots.into_iter().map(PathBuf::from).collect();
    let home = crate::scope_guard::home();
    tauri::async_runtime::spawn_blocking(move || {
        let expect = Expect {
            head: head.as_deref(),
            merged,
        };
        check(
            Path::new(&path),
            Path::new(&repo),
            &home,
            &roots,
            any_local_files,
            &expect,
        )
    })
    .await
    .unwrap_or_else(|e| Check {
        keep: Some(e.to_string()),
        local: Vec::new(),
    })
}

#[cfg(test)]
mod tests {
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
        assert_eq!(local_files(&wt, 5).unwrap(), Vec::<String>::new());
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
}
