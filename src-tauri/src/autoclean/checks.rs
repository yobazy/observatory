//! What git on this machine says of a worktree: whether anything there would
//! be lost with it. On top of cleanup.rs's checks (the folder is the
//! project's own linked worktree, nothing changed or half done in it), what
//! only matters when nobody is looking: commits left on no branch, a lock, a
//! file git ignores that's nowhere else, and that something was done there.

use crate::cleanup::{self, Expect};
use crate::git::git;
use std::path::{Path, PathBuf};

/// Where nebula makes a project's worktrees: `<repo>-worktrees`, beside it.
/// Not the folder its worktrees happen to share, which one made elsewhere
/// (`/data/overnight`) would widen to the whole disk.
pub fn own_folder(repo: &Path) -> Option<PathBuf> {
    let name = repo.file_name()?.to_str()?;
    Some(repo.parent()?.join(format!("{name}-worktrees")))
}

fn default_branch(repo: &Path) -> Option<String> {
    let out = git(
        repo,
        &["symbolic-ref", "--short", "refs/remotes/origin/HEAD"],
    )
    .ok()?;
    out.trim().strip_prefix("origin/").map(String::from)
}

/// Commits the checkout was on, on no branch, that nothing holds any more:
/// only its own record of where it's been knows them, and that goes too.
fn left_behind(path: &Path) -> Result<bool, String> {
    let log = git(path, &["log", "-g", "--format=%gs", "HEAD", "--"])?;
    let mut seen = std::collections::HashSet::new();
    for l in log.lines() {
        let Some(from) = l
            .strip_prefix("checkout: moving from ")
            .and_then(|r| r.split(' ').next())
        else {
            continue;
        };
        let commit = matches!(from.len(), 40 | 64) && from.bytes().all(|b| b.is_ascii_hexdigit());
        if !commit || !seen.insert(from.to_string()) {
            continue;
        }
        let held = git(
            path,
            &[
                "for-each-ref",
                "--count=1",
                "--contains",
                from,
                "--format=x",
            ],
        )?;
        if held.trim().is_empty() && !within(path, from, "HEAD")? {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Whether `a` is part of `b`'s history.
fn within(path: &Path, a: &str, b: &str) -> Result<bool, String> {
    let left = git(path, &["rev-list", "--count", a, "--not", b, "--"])?;
    Ok(left.trim() == "0")
}

/// Whether anything was committed there, or its commit isn't simply one of
/// the default branch's: else nothing merged, and it may be about to start.
fn worked(path: &Path) -> Result<bool, String> {
    let log = git(path, &["log", "-g", "--format=%gs", "HEAD", "--"])?;
    let own = ["commit", "cherry-pick", "revert", "am:", "rebase (pick)"];
    if log.lines().any(|l| own.iter().any(|o| l.starts_with(o))) {
        return Ok(true);
    }
    Ok(!within(path, "HEAD", "refs/remotes/origin/HEAD")?)
}

/// Tauri's schemas, which every build of a Tauri app writes again. Anything
/// else under `gen/` is an app's own project for a phone.
fn tauri_schemas(path: &Path, rel: &str) -> bool {
    rel.trim_end_matches('/').ends_with("src-tauri/gen")
        && std::fs::read_dir(path.join(rel))
            .is_ok_and(|d| d.flatten().all(|e| e.file_name() == "schemas"))
}

/// The first ignored file there that isn't the same in the main checkout.
fn only_here(path: &Path, repo: &Path) -> Result<Option<String>, String> {
    Ok(cleanup::local_files(path, usize::MAX)?
        .into_iter()
        .find(|rel| {
            let here = path.join(rel);
            let link = std::fs::symlink_metadata(&here).is_ok_and(|m| m.is_symlink());
            let same = here.is_file()
                && matches!((std::fs::read(&here), std::fs::read(repo.join(rel))),
                    (Ok(a), Ok(b)) if a == b);
            !link && !same && !tauri_schemas(path, rel)
        }))
}

/// The commit checked out at `path` when nothing there would be lost, or why
/// it stays. `head`: the commit that was judged, when one was.
pub fn local(path: &Path, repo: &Path, home: &Path, head: Option<&str>) -> Result<String, String> {
    let root = own_folder(repo).ok_or("its project has no folder of its own")?;
    let expect = Expect { head, merged: true };
    let c = cleanup::check(
        path,
        repo,
        home,
        std::slice::from_ref(&root),
        false,
        &expect,
    );
    if let Some(why) = c.keep {
        return Err(why);
    }
    // Past any link on the way: the folder that would go is the real one.
    let real = |p: &Path| std::fs::canonicalize(p).map_err(|e| format!("{}: {e}", p.display()));
    if !real(path)?.starts_with(real(&root)?) {
        return Err("it's outside the project's worktree folder".into());
    }
    let asked = |e: String| format!("couldn't ask git: {e}");
    let admin = git(path, &["rev-parse", "--absolute-git-dir"]).map_err(asked)?;
    if Path::new(admin.trim()).join("locked").exists() {
        return Err("git has it locked".into());
    }
    if let Some(file) = only_here(path, repo).map_err(asked)? {
        return Err(format!("it has a file git ignores, {file}"));
    }
    if left_behind(path).map_err(asked)? {
        return Err("it has commits on no branch".into());
    }
    if !worked(path).map_err(asked)? {
        return Err("nothing was committed in it".into());
    }
    Ok(git(path, &["rev-parse", "HEAD"])
        .map_err(asked)?
        .trim()
        .into())
}

/// Delete the branch the worktree was on, only while its tip is `head`, the
/// commit that landed: git checks that as it deletes, so a commit made since
/// keeps it. Never the default branch, nor one checked out elsewhere.
pub fn drop_branch(repo: &Path, branch: &str, head: &str) -> Result<(), String> {
    let main = default_branch(repo).ok_or("the default branch isn't known")?;
    if branch == main || branch == "main" || branch == "master" {
        return Err("it's the default branch".into());
    }
    let name = format!("refs/heads/{branch}");
    let trees = git(repo, &["worktree", "list", "--porcelain"])?;
    if trees.lines().any(|l| l == format!("branch {name}")) {
        return Err("it's checked out elsewhere".into());
    }
    let tip = git(repo, &["rev-parse", "--verify", "--quiet", &name])?;
    if tip.trim() != head {
        return Err("it has commits that aren't in what merged".into());
    }
    git(repo, &["update-ref", "-d", &name, head])?;
    let _ = git(
        repo,
        &["config", "--remove-section", &format!("branch.{branch}")],
    );
    Ok(())
}
