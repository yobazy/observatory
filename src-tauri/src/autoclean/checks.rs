//! What git on this machine says of a worktree: whether anything there would
//! be lost with it. On top of cleanup.rs's checks (the folder is the
//! project's own linked worktree, nothing changed or half done in it), what
//! only matters when nobody is looking: commits left on no branch, a lock, a
//! file git ignores that's nowhere else, and that something was done there.

use crate::cleanup::{self, Expect, Places};
use crate::git::git;
use crate::load::procs;
use crate::rebuildable::{self, Named};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

/// How long nothing has to have happened in a worktree made outside the
/// project's own folder, as nebula's threads don't say who works there.
const QUIET: Duration = Duration::from_secs(super::rules::REST_MS as u64 / 1000);

/// Whether something is, or was lately, at work in it: a process in it or
/// with a file of it open, or a file or git's record of it that just changed.
fn at_work(path: &Path, admin: &Path) -> Result<Option<&'static str>, String> {
    let recent = |p: PathBuf| {
        let m = std::fs::symlink_metadata(&p).ok()?;
        let at = m.modified().ok()?;
        let since = SystemTime::now().duration_since(at).unwrap_or_default();
        (since < QUIET).then_some(())
    };
    let files = git(path, &["ls-files", "-z"])?;
    let own = ["HEAD", "logs/HEAD", "ORIG_HEAD", "COMMIT_EDITMSG"].map(|f| admin.join(f));
    let mut all = own
        .into_iter()
        .chain([path.to_path_buf()])
        .chain(files.split('\0').map(|f| path.join(f)));
    if all.any(|p| recent(p).is_some()) {
        return Ok(Some("something changed in it less than 30 minutes ago"));
    }
    Ok(None)
}

/// What git doesn't look at when asked what changed, or what it won't remove
/// however clean: files it was told to skip, and submodules.
fn blind_spot(path: &Path, admin: &Path) -> Result<Option<String>, String> {
    let marked = git(path, &["ls-files", "-v"])?;
    let skipped = |l: &&str| l.starts_with(|c: char| c == 'S' || c.is_ascii_lowercase());
    if let Some(l) = marked.lines().find(skipped) {
        return Ok(Some(format!("git was told not to look at {}", &l[2..])));
    }
    let staged = git(path, &["ls-files", "-s"])?;
    let submodule = staged.lines().any(|l| l.starts_with("160000"));
    if submodule || admin.join("modules").exists() {
        return Ok(Some("it has a submodule, which git won't remove".into()));
    }
    Ok(None)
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

/// The first ignored file there that isn't the same in the main checkout.
fn only_here(path: &Path, repo: &Path, named: &[Named]) -> Result<Option<String>, String> {
    Ok(cleanup::local_files(path, named, usize::MAX)?
        .into_iter()
        .find(|rel| {
            let here = path.join(rel);
            let link = std::fs::symlink_metadata(&here).is_ok_and(|m| m.is_symlink());
            let same = here.is_file()
                && matches!((std::fs::read(&here), std::fs::read(repo.join(rel))),
                    (Ok(a), Ok(b)) if a == b);
            !link && !same
        }))
}

/// The commit checked out at `path` when nothing there would be lost, or why
/// it stays. `head`: the commit that was judged, when one was.
pub fn local(
    path: &Path,
    repo: &Path,
    places: &Places,
    head: Option<&str>,
) -> Result<String, String> {
    if path == repo {
        return Err("it's the project's main checkout".into());
    }
    // Past any link on the way: the folder that would go is the real one.
    let path = &std::fs::canonicalize(path).map_err(|e| format!("its folder: {e}"))?;
    let (root, own) = places
        .root(path, repo)
        .ok_or("it's outside the project's worktree folder")?;
    let expect = Expect { head, merged: true };
    let c = cleanup::check(
        path,
        repo,
        &places.home,
        std::slice::from_ref(&root),
        false,
        &expect,
    );
    if let Some(why) = c.keep {
        return Err(why);
    }
    let asked = |e: String| format!("couldn't ask git: {e}");
    let admin = git(path, &["rev-parse", "--absolute-git-dir"]).map_err(asked)?;
    let admin = Path::new(admin.trim());
    if admin.join("locked").exists() {
        return Err("git has it locked".into());
    }
    if let Some(why) = blind_spot(path, admin).map_err(asked)? {
        return Err(why);
    }
    if !own {
        // Just before it goes, its archive script may have been at work there.
        let busy = match head {
            None => at_work(path, admin).map_err(asked)?,
            Some(_) => None,
        };
        let open = || procs::in_use(path).map(|y| y.then_some("a process is working in it"));
        if let Some(why) = busy.map_or_else(open, |b| Ok(Some(b)))? {
            return Err(why.into());
        }
    }
    let named = rebuildable::named(repo);
    if let Some(file) = only_here(path, repo, &named).map_err(asked)? {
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

/// The pull requests in the default branch as last fetched, by the names
/// GitHub gives their commits: "The subject (#12)", or "Merge pull request #12".
pub fn in_main(repo: &Path) -> Vec<u64> {
    let of = |s: &str| {
        let n = match s.strip_prefix("Merge pull request #") {
            Some(rest) => rest.split(' ').next()?,
            None => s.strip_suffix(')')?.rsplit_once("(#")?.1,
        };
        n.parse().ok()
    };
    let log = ["log", "--format=%s", "refs/remotes/origin/HEAD", "--"];
    let log = git(repo, &log).unwrap_or_default();
    log.lines().filter_map(of).collect()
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
