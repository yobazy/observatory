//! Moving a project's main branch up to origin's (S87), as Orca's
//! `local-base-branch-fast-forward.ts` does: fetch the default branch, look
//! at where the local branch is checked out, and move it only when that's a
//! pure fast-forward. Checked out nowhere, it's moved with a compare-and-swap
//! `update-ref`; checked out in one checkout, that checkout runs
//! `merge --ff-only` with its hooks off, and only while it has no tracked
//! changes, no rebase, merge, cherry-pick or bisect under way, and its HEAD is
//! still the branch at the commit that was checked. Anything else is refused,
//! and the refusal says why.
//!
//! `inspect` looks and `apply` moves, so a checkout that changes in between
//! (the user switching branch, an agent committing) is caught by `apply`'s
//! second look, and the tests can make that happen.

use crate::git::run_git;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::time::Duration;

pub(super) const GIT: Duration = Duration::from_secs(20);
pub(super) const FETCH: Duration = Duration::from_secs(60);
/// Every git that writes runs with these: no hooks (a `reference-transaction`
/// or `post-merge` hook is the repo's code), no auto-GC, no autostash.
const QUIET: &[&str] = &[
    "-c",
    "core.hooksPath=/dev/null",
    "-c",
    "gc.auto=0",
    "-c",
    "maintenance.auto=false",
];

pub(super) fn git(dir: &Path, args: &[&str]) -> Result<String, String> {
    run_git(dir, args, GIT, &[])
}

pub(super) fn quiet(dir: &Path, args: &[&str], timeout: Duration) -> Result<String, String> {
    let all: Vec<&str> = QUIET.iter().chain(args).copied().collect();
    run_git(dir, &all, timeout, &[("GIT_TERMINAL_PROMPT", "0")])
}

pub(super) fn first_line(e: &str) -> String {
    let line = e
        .lines()
        .map(|l| {
            l.trim()
                .trim_start_matches("fatal: ")
                .trim_start_matches("error: ")
        })
        .find(|l| !l.is_empty())
        .unwrap_or("git failed");
    line.chars().take(200).collect()
}

/// Why a project's main branch wasn't moved, as a code the apps key on and a
/// sentence they show.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Refusal {
    /// "no-origin", "shallow", "fetch", "diverged", "shared", "dirty",
    /// "rebase", "merge", "cherry-pick", "revert", "bisect", "off-branch",
    /// "head-moved", "checked-out", "in-the-way" or "error".
    pub code: &'static str,
    pub reason: String,
}

pub(super) fn refuse(code: &'static str, reason: impl Into<String>) -> Refusal {
    Refusal {
        code,
        reason: reason.into(),
    }
}

/// What one sync of a project came to.
#[derive(Clone, Debug, PartialEq)]
pub enum Outcome {
    /// Fast-forwarded `behind` commits, from `from` to `to`.
    Moved {
        branch: String,
        from: String,
        to: String,
        behind: u32,
    },
    /// Nothing to move: in step with origin, only ahead of it, or no local
    /// branch of that name.
    Current { branch: String, ahead: u32 },
    Refused {
        branch: Option<String>,
        behind: u32,
        ahead: u32,
        why: Refusal,
    },
}

/// A branch found behind origin and free to move, as it was when looked at.
#[derive(Clone, Debug, PartialEq)]
pub struct Plan {
    pub branch: String,
    /// The local branch's commit, and origin's.
    pub local: String,
    pub remote: String,
    pub behind: u32,
    /// The one checkout that has it, None when none does.
    pub owner: Option<PathBuf>,
}

pub enum Look {
    Current {
        ahead: u32,
    },
    Behind(Plan),
    Refused {
        behind: u32,
        ahead: u32,
        why: Refusal,
    },
}

/// Whether `repo` is a git checkout at all; a project that isn't is left be.
pub fn is_repo(repo: &Path) -> bool {
    repo.is_dir() && git(repo, &["rev-parse", "--git-dir"]).is_ok()
}

fn has_ref(repo: &Path, full: &str) -> bool {
    git(repo, &["show-ref", "--verify", "--quiet", full]).is_ok()
}

/// The default branch: origin's HEAD, else `main`, else `master`.
pub fn default_branch(repo: &Path) -> Result<String, Refusal> {
    if git(repo, &["remote", "get-url", "origin"]).is_err() {
        return Err(refuse("no-origin", "It has no origin remote."));
    }
    if let Ok(head) = git(
        repo,
        &["symbolic-ref", "-q", "--short", "refs/remotes/origin/HEAD"],
    ) {
        if let Some(b) = head
            .trim()
            .strip_prefix("origin/")
            .filter(|b| !b.is_empty())
        {
            return Ok(b.to_string());
        }
    }
    for b in ["main", "master"] {
        if has_ref(repo, &format!("refs/heads/{b}"))
            || has_ref(repo, &format!("refs/remotes/origin/{b}"))
        {
            return Ok(b.to_string());
        }
    }
    Ok("main".into())
}

/// `git fetch` of just the default branch, without prompts, for a minute at most.
pub fn fetch(repo: &Path, branch: &str) -> Result<(), Refusal> {
    if git(repo, &["rev-parse", "--is-shallow-repository"]).is_ok_and(|s| s.trim() == "true") {
        return Err(refuse(
            "shallow",
            "It's a shallow clone, so git can't tell whether main fast-forwards.",
        ));
    }
    let spec = format!("+refs/heads/{branch}:refs/remotes/origin/{branch}");
    quiet(
        repo,
        &["fetch", "--no-tags", "--prune", "--quiet", "origin", &spec],
        FETCH,
    )
    .map(|_| ())
    .map_err(|e| {
        refuse(
            "fetch",
            format!("Couldn't fetch origin: {}", first_line(&e)),
        )
    })
}

pub(super) fn oid(repo: &Path, full: &str) -> Option<String> {
    git(
        repo,
        &["rev-parse", "--verify", "-q", &format!("{full}^{{commit}}")],
    )
    .ok()
    .map(|s| s.trim().to_string())
}

/// Commits `a` has that `b` lacks, and the other way.
pub(super) fn counts(repo: &Path, a: &str, b: &str) -> Option<(u32, u32)> {
    let out = git(
        repo,
        &["rev-list", "--left-right", "--count", &format!("{a}...{b}")],
    )
    .ok()?;
    let mut n = out.split_whitespace().map(|x| x.parse::<u32>().ok());
    Some((n.next()??, n.next()??))
}

/// One entry of `git worktree list --porcelain`.
struct Checkout {
    path: PathBuf,
    /// `refs/heads/…`, None when detached.
    branch: Option<String>,
}

fn checkouts(repo: &Path) -> Result<Vec<Checkout>, Refusal> {
    let out = git(repo, &["worktree", "list", "--porcelain"]).map_err(|e| {
        refuse(
            "error",
            format!("Couldn't list its checkouts: {}", first_line(&e)),
        )
    })?;
    let mut list = Vec::new();
    for block in out.split("\n\n") {
        let mut path = None;
        let mut branch = None;
        let mut gone = false;
        for l in block.lines() {
            if let Some(p) = l.strip_prefix("worktree ") {
                path = Some(PathBuf::from(p));
            } else if let Some(b) = l.strip_prefix("branch ") {
                branch = Some(b.to_string());
            } else if l == "prunable" || l.starts_with("prunable ") {
                gone = true;
            }
        }
        if let (Some(path), false) = (path, gone) {
            list.push(Checkout { path, branch });
        }
    }
    Ok(list)
}

/// A checkout's own git folder: `.git` itself, or where its `.git` file points.
fn git_dir(checkout: &Path) -> Option<PathBuf> {
    let dot = checkout.join(".git");
    if dot.is_dir() {
        return Some(dot);
    }
    let text = std::fs::read_to_string(&dot).ok()?;
    let p = PathBuf::from(text.trim().strip_prefix("gitdir:")?.trim());
    Some(if p.is_absolute() { p } else { checkout.join(p) })
}

fn read_trim(p: PathBuf) -> Option<String> {
    std::fs::read_to_string(p)
        .ok()
        .map(|s| s.trim().to_string())
}

/// A rebase or bisect that started from `full` (`refs/heads/main`) in any
/// checkout: git shows that checkout detached, but the branch is still its.
fn reserved(list: &[Checkout], full: &str) -> Option<Refusal> {
    let short = full.trim_start_matches("refs/heads/");
    for c in list {
        let Some(dir) = git_dir(&c.path) else {
            continue;
        };
        for r in ["rebase-merge", "rebase-apply"] {
            if read_trim(dir.join(r).join("head-name")).as_deref() == Some(full) {
                return Some(refuse(
                    "rebase",
                    format!("A rebase of {short} is under way in {}.", c.path.display()),
                ));
            }
        }
        if read_trim(dir.join("BISECT_START")).as_deref() == Some(short) {
            return Some(refuse(
                "bisect",
                format!("A bisect is under way in {}.", c.path.display()),
            ));
        }
    }
    None
}

/// A merge, rebase, cherry-pick, revert or bisect under way in `checkout`.
fn busy(checkout: &Path) -> Option<Refusal> {
    let dir = git_dir(checkout)?;
    let at = checkout.display();
    let ops: [(&str, &'static str, &str); 6] = [
        ("rebase-merge", "rebase", "A rebase"),
        ("rebase-apply", "rebase", "A rebase"),
        ("MERGE_HEAD", "merge", "A merge"),
        ("CHERRY_PICK_HEAD", "cherry-pick", "A cherry-pick"),
        ("REVERT_HEAD", "revert", "A revert"),
        ("BISECT_LOG", "bisect", "A bisect"),
    ];
    ops.iter()
        .find(|(f, _, _)| dir.join(f).exists())
        .map(|(_, code, what)| refuse(code, format!("{what} is under way in {at}.")))
}

/// Tracked files changed, staged or not; untracked files don't count.
fn dirty(checkout: &Path, branch: &str) -> Result<Option<Refusal>, Refusal> {
    let out = git(checkout, &["status", "--porcelain", "--untracked-files=no"]).map_err(|e| {
        refuse(
            "error",
            format!("Couldn't read its status: {}", first_line(&e)),
        )
    })?;
    let n = out.lines().filter(|l| !l.trim().is_empty()).count();
    Ok((n > 0).then(|| {
        refuse(
            "dirty",
            format!(
                "{branch} has uncommitted changes to {n} {} in {}.",
                if n == 1 { "file" } else { "files" },
                checkout.display()
            ),
        )
    }))
}

/// Where `full` is checked out: nowhere, one checkout, or refused.
pub(super) fn owner_of(repo: &Path, full: &str, branch: &str) -> Result<Option<PathBuf>, Refusal> {
    let list = checkouts(repo)?;
    if let Some(r) = reserved(&list, full) {
        return Err(r);
    }
    let owners: Vec<&Checkout> = list
        .iter()
        .filter(|c| c.branch.as_deref() == Some(full))
        .collect();
    match owners.as_slice() {
        [] => Ok(None),
        [one] => Ok(Some(one.path.clone())),
        many => Err(refuse(
            "shared",
            format!(
                "{branch} is checked out in {} places, so none of them can be moved alone.",
                many.len()
            ),
        )),
    }
}

/// Is the checkout that has `branch` fit to be moved: nothing under way, no
/// tracked changes, HEAD still the branch at `at`.
pub(super) fn owner_fit(
    checkout: &Path,
    full: &str,
    branch: &str,
    at: &str,
) -> Result<(), Refusal> {
    if let Some(r) = busy(checkout) {
        return Err(r);
    }
    let head = git(checkout, &["symbolic-ref", "-q", "HEAD"]).unwrap_or_default();
    if head.trim() != full {
        return Err(refuse(
            "off-branch",
            format!("{} isn't on {branch} any more.", checkout.display()),
        ));
    }
    if oid(checkout, "HEAD").as_deref() != Some(at) {
        return Err(refuse(
            "head-moved",
            format!("{branch} moved while it was being checked."),
        ));
    }
    match dirty(checkout, branch)? {
        Some(r) => Err(r),
        None => Ok(()),
    }
}

/// Look at `branch` against `origin/branch` (as last fetched): current,
/// behind and free to move, or refused.
pub fn inspect(repo: &Path, branch: &str) -> Look {
    let full = format!("refs/heads/{branch}");
    let refused = |behind, ahead, why| Look::Refused { behind, ahead, why };
    // `branch.<name>.mergeOptions=` couldn't be pinned for such a name.
    if branch.contains('=') || branch.starts_with('-') {
        return refused(
            0,
            0,
            refuse("error", format!("Can't sync a branch named {branch}.")),
        );
    }
    let Some(remote) = oid(repo, &format!("refs/remotes/origin/{branch}")) else {
        return refused(0, 0, refuse("fetch", format!("origin has no {branch}.")));
    };
    let Some(local) = oid(repo, &full) else {
        return Look::Current { ahead: 0 };
    };
    if local == remote {
        return Look::Current { ahead: 0 };
    }
    let Some((ahead, behind)) = counts(repo, &local, &remote) else {
        return refused(0, 0, refuse("error", "Couldn't compare it with origin."));
    };
    if behind == 0 {
        return Look::Current { ahead };
    }
    if ahead > 0 {
        let s = |n: u32| if n == 1 { "commit" } else { "commits" };
        return refused(
            behind,
            ahead,
            refuse(
                "diverged",
                format!(
                    "{branch} has {ahead} {} origin doesn't, and origin has {behind} new {}.",
                    s(ahead),
                    s(behind)
                ),
            ),
        );
    }
    let owner = match owner_of(repo, &full, branch) {
        Ok(o) => o,
        Err(why) => return refused(behind, 0, why),
    };
    if let Some(w) = &owner {
        if let Err(why) = owner_fit(w, &full, branch, &local) {
            return refused(behind, 0, why);
        }
    }
    Look::Behind(Plan {
        branch: branch.to_string(),
        local,
        remote,
        behind,
        owner,
    })
}

/// Move the branch as `plan` says, after looking again at everything that
/// could have changed since.
pub fn apply(repo: &Path, plan: &Plan) -> Outcome {
    let Plan {
        branch,
        local,
        remote,
        behind,
        ..
    } = plan;
    let full = format!("refs/heads/{branch}");
    let refused = |why| Outcome::Refused {
        branch: Some(branch.clone()),
        behind: *behind,
        ahead: 0,
        why,
    };
    let owner = match owner_of(repo, &full, branch) {
        Ok(o) => o,
        Err(why) => return refused(why),
    };
    if owner != plan.owner {
        let why = match &plan.owner {
            Some(w) => refuse(
                "off-branch",
                format!("{} isn't on {branch} any more.", w.display()),
            ),
            None => refuse(
                "checked-out",
                format!("{branch} was checked out while it was being checked."),
            ),
        };
        return refused(why);
    }
    let moved = match &owner {
        None => quiet(
            repo,
            &[
                "update-ref",
                "-m",
                &format!("observatory: fast-forward to origin/{branch}"),
                &full,
                remote,
                local,
            ],
            GIT,
        )
        .map(|_| ())
        .or_else(|_| {
            // Another sync (a pull, the serve) may have got there first.
            if oid(repo, &full).as_deref() == Some(remote.as_str()) {
                return Ok(());
            }
            Err(refuse(
                "head-moved",
                format!("{branch} moved while it was being checked."),
            ))
        }),
        Some(w) => owner_fit(w, &full, branch, local).and_then(|()| {
            let opts = format!("branch.{branch}.mergeOptions=");
            quiet(
                w,
                &[
                    "-c",
                    "merge.autoStash=false",
                    "-c",
                    &opts,
                    "merge",
                    "--ff-only",
                    "--no-verify-signatures",
                    "--no-overwrite-ignore",
                    "--no-stat",
                    "-q",
                    remote,
                ],
                GIT,
            )
            .map(|_| ())
            .map_err(|e| {
                refuse(
                    "in-the-way",
                    format!("git wouldn't fast-forward: {}", first_line(&e)),
                )
            })
        }),
    };
    match moved {
        Ok(_) => Outcome::Moved {
            branch: branch.clone(),
            from: local.clone(),
            to: remote.clone(),
            behind: *behind,
        },
        Err(why) => refused(why),
    }
}

/// One whole sync of the project at `repo`: find its default branch, fetch
/// it, and move it if it may be. None when `repo` isn't a git checkout.
pub fn sync_repo(repo: &Path) -> Option<Outcome> {
    if !is_repo(repo) {
        return None;
    }
    let refused = |branch: Option<&str>, why| Outcome::Refused {
        branch: branch.map(String::from),
        behind: 0,
        ahead: 0,
        why,
    };
    let branch = match default_branch(repo) {
        Ok(b) => b,
        Err(why) => return Some(refused(None, why)),
    };
    if let Err(why) = fetch(repo, &branch) {
        return Some(refused(Some(&branch), why));
    }
    Some(match inspect(repo, &branch) {
        Look::Current { ahead } => Outcome::Current { branch, ahead },
        Look::Refused { behind, ahead, why } => Outcome::Refused {
            branch: Some(branch),
            behind,
            ahead,
            why,
        },
        Look::Behind(plan) => apply(repo, &plan),
    })
}
