//! Where a checkout's code stands: changed files, lines, and commits not yet
//! pushed. The daemon doesn't report any of this (the TUI shells out to git
//! too), so the app asks git directly, off the async runtime.

use serde::Serialize;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// A git that hangs (a stuck fsmonitor, a lock) is killed rather than left
/// holding the checkout's poll slot forever.
const GIT_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GitStatus {
    /// None on a detached HEAD.
    branch: Option<String>,
    /// The commit checked out; None in a repo with no commits yet.
    head: Option<String>,
    /// e.g. `origin/feature`; None when the branch was never pushed.
    upstream: Option<String>,
    /// The upstream is configured but gone from the remote — usually a
    /// merged PR's branch, deleted on merge. git reports no ahead/behind then.
    upstream_gone: bool,
    /// Commits the upstream lacks, and the upstream's commits this lacks.
    ahead: u32,
    behind: u32,
    staged: u32,
    unstaged: u32,
    untracked: u32,
    conflicted: u32,
    /// Tracked lines changed against HEAD (untracked files not counted).
    insertions: u32,
    deletions: u32,
    /// Commits on HEAD that `base` lacks, when a base was given — on a
    /// detached HEAD too.
    base_ahead: Option<u32>,
    last_commit: Option<LastCommit>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LastCommit {
    subject: String,
    /// Unix seconds.
    time: i64,
}

/// What `git_status` fails with when the checkout's folder is gone — deleted
/// outside nebula, which still lists it. The app offers to drop it then.
const MISSING: &str = "missing";

pub(crate) fn git(dir: &Path, args: &[&str]) -> Result<String, String> {
    run_git(dir, args, GIT_TIMEOUT, &[])
}

/// `git -C dir args…`, killed after `timeout`, with `env` set on top.
pub(crate) fn run_git(
    dir: &Path,
    args: &[&str],
    timeout: Duration,
    env: &[(&str, &str)],
) -> Result<String, String> {
    let mut child = Command::new("git")
        .arg("-C")
        .arg(dir)
        // Read-only status must never take the index lock from an agent
        // that is committing in the same checkout.
        .env("GIT_OPTIONAL_LOCKS", "0")
        .envs(env.iter().copied())
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("couldn't run git: {e}"))?;
    // Drain the pipes off-thread so a large output can't stall the child
    // while this thread waits on it.
    let drain = |mut pipe: Box<dyn Read + Send>| {
        std::thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = pipe.read_to_end(&mut buf);
            buf
        })
    };
    let out = drain(Box::new(child.stdout.take().expect("piped")));
    let err = drain(Box::new(child.stderr.take().expect("piped")));
    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait().map_err(|e| e.to_string())? {
            Some(status) => break status,
            None if Instant::now() >= deadline => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("git {} timed out", args.first().unwrap_or(&"")));
            }
            None => std::thread::sleep(Duration::from_millis(15)),
        }
    };
    let stdout = out.join().unwrap_or_default();
    if !status.success() {
        let stderr = err.join().unwrap_or_default();
        return Err(String::from_utf8_lossy(&stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&stdout).into_owned())
}

/// `git status --porcelain=v2 --branch -z`: `# branch.*` headers, then one
/// entry per path. A rename (`2`) carries its original path as an extra
/// NUL-separated field, which is skipped.
fn parse_status(out: &str, s: &mut GitStatus) {
    let mut saw_ab = false;
    let mut fields = out.split('\0');
    while let Some(entry) = fields.next() {
        if let Some(o) = entry.strip_prefix("# branch.oid ") {
            s.head = (o != "(initial)").then(|| o.to_string());
        } else if let Some(h) = entry.strip_prefix("# branch.head ") {
            s.branch = (h != "(detached)").then(|| h.to_string());
        } else if let Some(u) = entry.strip_prefix("# branch.upstream ") {
            s.upstream = Some(u.to_string());
        } else if let Some(ab) = entry.strip_prefix("# branch.ab ") {
            saw_ab = true;
            let mut it = ab.split(' ');
            s.ahead = it
                .next()
                .and_then(|a| a.trim_start_matches('+').parse().ok())
                .unwrap_or(0);
            s.behind = it
                .next()
                .and_then(|b| b.trim_start_matches('-').parse().ok())
                .unwrap_or(0);
        } else if entry.starts_with("1 ") || entry.starts_with("2 ") {
            let xy = entry.as_bytes().get(2..4).unwrap_or(b"..");
            if xy[0] != b'.' {
                s.staged += 1;
            }
            if xy[1] != b'.' {
                s.unstaged += 1;
            }
            if entry.starts_with("2 ") {
                fields.next();
            }
        } else if entry.starts_with("u ") {
            s.conflicted += 1;
        } else if entry.starts_with("? ") {
            s.untracked += 1;
        }
    }
    s.upstream_gone = s.upstream.is_some() && !saw_ab;
}

/// `git diff --shortstat HEAD`: " 3 files changed, 10 insertions(+), 2 deletions(-)".
fn parse_shortstat(out: &str, s: &mut GitStatus) {
    for part in out.split(',') {
        let part = part.trim();
        let n = part
            .split(' ')
            .next()
            .and_then(|n| n.parse().ok())
            .unwrap_or(0);
        if part.contains("insertion") {
            s.insertions = n;
        } else if part.contains("deletion") {
            s.deletions = n;
        }
    }
}

fn status(dir: &Path, base: Option<&str>) -> Result<GitStatus, String> {
    // git would only say "cannot change to …", once per poll.
    if !dir.is_dir() {
        return Err(MISSING.to_string());
    }
    let mut s = GitStatus::default();
    let read = || git(dir, &["status", "--porcelain=v2", "--branch", "-z"]);
    let mut out = read()?;
    if crate::local_settings::keep_out(dir, &out) {
        out = read()?;
    }
    parse_status(&out, &mut s);
    // A repo with no commits has no HEAD to diff or log against.
    if let Ok(out) = git(dir, &["diff", "--shortstat", "HEAD"]) {
        parse_shortstat(&out, &mut s);
    }
    if let Ok(out) = git(dir, &["log", "-1", "--format=%ct%x00%s"]) {
        if let Some((time, subject)) = out.trim_end().split_once('\0') {
            s.last_commit = Some(LastCommit {
                subject: subject.to_string(),
                time: time.parse().unwrap_or(0),
            });
        }
    }
    // `base` only asks for the count: it's taken against the repo's default
    // branch, not whatever the main checkout happens to be on. A detached
    // HEAD is counted too: 0 says the checkout holds nothing main lacks, as
    // when a merged PR's thread leaves its worktree on the merge commit.
    if let (Some(hint), Some(_)) = (base, s.head.as_deref()) {
        if let Some((name, base_ref)) = default_base(dir, hint) {
            if s.branch.as_deref() != Some(name.as_str()) {
                let range = format!("{base_ref}..HEAD");
                s.base_ahead = git(dir, &["rev-list", "--count", &range])
                    .ok()
                    .and_then(|n| n.trim().parse().ok());
            }
        }
    }
    Ok(s)
}

/// The repo's default branch, as (name, ref to compare against): origin's
/// default (`origin/HEAD`), else `origin/main`, else a local `main` or
/// `master`, else `fallback`. The remote's ref comes first so a local main
/// that's fallen behind doesn't count merged work as the branch's own.
pub(crate) fn default_base(dir: &Path, fallback: &str) -> Option<(String, String)> {
    let exists = |r: &str| git(dir, &["rev-parse", "--verify", "--quiet", r]).is_ok();
    if let Ok(out) = git(
        dir,
        &["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"],
    ) {
        let r = out.trim();
        if let Some(name) = r.strip_prefix("refs/remotes/origin/") {
            if exists(r) {
                return Some((name.to_string(), r.to_string()));
            }
        }
    }
    let candidates = [
        ("main", "refs/remotes/origin/main"),
        ("master", "refs/remotes/origin/master"),
        ("main", "refs/heads/main"),
        ("master", "refs/heads/master"),
    ];
    if let Some((name, r)) = candidates.into_iter().find(|(_, r)| exists(r)) {
        return Some((name.to_string(), r.to_string()));
    }
    let r = format!("refs/heads/{fallback}");
    exists(&r).then(|| (fallback.to_string(), r))
}

/// Status of the checkout at `path`. Give `base` (the main checkout's branch,
/// still sent by older clients) for "N commits not on main": they're counted
/// against the repo's default branch, and `base` is used only when it has none.
#[tauri::command]
pub async fn git_status(path: PathBuf, base: Option<String>) -> Result<GitStatus, String> {
    tauri::async_runtime::spawn_blocking(move || status(&path, base.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

/// The commit checked out, if it isn't `pr_head` but changes exactly what
/// `pr_head` does over `origin/<base>`: the same branch, rebased. Only the
/// line numbers and blob ids of the two diffs may differ. A rebase that had
/// to resolve a conflict can differ for real, so it doesn't count.
pub(crate) fn rebased_head(dir: &Path, base: &str, pr_head: &str) -> Option<String> {
    let head = git(dir, &["rev-parse", "HEAD"]).ok()?.trim().to_string();
    if head == pr_head {
        return None;
    }
    let base = format!("origin/{base}");
    let work = |commit: &str| -> Option<String> {
        let fork = git(dir, &["merge-base", commit, &base]).ok()?;
        let diff = git(dir, &["diff", "--binary", fork.trim(), commit]).ok()?;
        Some(
            diff.lines()
                .filter(|l| !l.starts_with("index ") && !l.starts_with("@@ "))
                .collect::<Vec<_>>()
                .join("\n"),
        )
    };
    (work(&head)? == work(pr_head)?).then_some(head)
}

/// Past this, a diff is cut off: the review pane would choke on it long
/// before anyone read it all.
const MAX_PATCH: usize = 4 * 1024 * 1024;
const MAX_UNTRACKED: usize = 200;
const MAX_UNTRACKED_BYTES: u64 = 256 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UntrackedFile {
    path: String,
    /// None for a binary file or one too big to show.
    text: Option<String>,
    size: u64,
    /// Over the size cap: not read, so not known to be binary.
    too_big: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Diff {
    /// `git diff` output: tracked files only, renames detected.
    patch: String,
    untracked: Vec<UntrackedFile>,
    /// The patch or the untracked list was cut short.
    truncated: bool,
    /// What the patch is against: HEAD, or the merge base with `base`.
    against: String,
}

fn untracked(dir: &Path) -> (Vec<UntrackedFile>, bool) {
    let Ok(out) = git(dir, &["ls-files", "--others", "--exclude-standard", "-z"]) else {
        return (vec![], false);
    };
    let paths: Vec<&str> = out.split('\0').filter(|p| !p.is_empty()).collect();
    let truncated = paths.len() > MAX_UNTRACKED;
    let files = paths
        .into_iter()
        .take(MAX_UNTRACKED)
        .map(|p| {
            let full = dir.join(p);
            let size = std::fs::metadata(&full).map(|m| m.len()).unwrap_or(0);
            let text = (size <= MAX_UNTRACKED_BYTES)
                .then(|| std::fs::read(&full).ok())
                .flatten()
                .filter(|b| !b[..b.len().min(8192)].contains(&0))
                .map(|b| String::from_utf8_lossy(&b).into_owned());
            UntrackedFile {
                path: p.to_string(),
                text,
                size,
                too_big: size > MAX_UNTRACKED_BYTES,
            }
        })
        .collect();
    (files, truncated)
}

/// Where the branch left `base`: its merge base with the local branch or
/// with `origin/<base>`, whichever is newer — a worktree cut from a fresher
/// origin than the local branch would otherwise count origin's commits as
/// its own.
fn fork_point(dir: &Path, base: &str) -> Result<String, String> {
    let local = git(dir, &["merge-base", base, "HEAD"]).map(|s| s.trim().to_string());
    let remote_ref = format!("refs/remotes/origin/{base}");
    let remote = git(dir, &["rev-parse", "--verify", "--quiet", &remote_ref])
        .and_then(|_| git(dir, &["merge-base", &remote_ref, "HEAD"]))
        .map(|s| s.trim().to_string());
    match (local, remote) {
        (Ok(l), Ok(r)) => {
            // The later of the two: the one the other is an ancestor of.
            let r_newer = git(dir, &["merge-base", "--is-ancestor", &l, &r]).is_ok();
            Ok(if r_newer { r } else { l })
        }
        (Ok(l), Err(_)) => Ok(l),
        (Err(_), Ok(r)) => Ok(r),
        (Err(e), Err(_)) => Err(format!("couldn't find where this branch left {base}: {e}")),
    }
}

/// HEAD, or in a repo with no commits yet git's empty tree, so everything
/// staged there still shows as added.
fn head_or_empty(dir: &Path) -> Result<String, String> {
    if git(dir, &["rev-parse", "--verify", "--quiet", "HEAD"]).is_ok() {
        return Ok("HEAD".to_string());
    }
    git(dir, &["hash-object", "-t", "tree", "/dev/null"]).map(|s| s.trim().to_string())
}

fn diff(dir: &Path, base: Option<&str>) -> Result<Diff, String> {
    // The whole branch: everything since it left `base`, committed or not.
    let against = match base {
        Some(b) => fork_point(dir, b)?,
        None => head_or_empty(dir)?,
    };
    let mut patch = git(
        dir,
        &[
            // Paths as they are, not octal-escaped, so the view can show them.
            "-c",
            "core.quotePath=false",
            "diff",
            "--no-color",
            "--no-ext-diff",
            "-M",
            "--src-prefix=a/",
            "--dst-prefix=b/",
            &against,
        ],
    )?;
    let mut truncated = false;
    if patch.len() > MAX_PATCH {
        let mut cut = MAX_PATCH;
        while !patch.is_char_boundary(cut) {
            cut -= 1;
        }
        patch.truncate(cut);
        truncated = true;
    }
    let (untracked, more) = untracked(dir);
    Ok(Diff {
        patch,
        untracked,
        truncated: truncated || more,
        against,
    })
}

/// The changes in the checkout at `path`: uncommitted ones against HEAD, or
/// with `base` the branch's whole change since it forked from it.
#[tauri::command]
pub async fn git_diff(path: PathBuf, base: Option<String>) -> Result<Diff, String> {
    tauri::async_runtime::spawn_blocking(move || diff(&path, base.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

/// The repo's local branch names, so new ones can steer clear of them.
#[tauri::command]
pub async fn local_branches(repo: PathBuf) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        git(
            &repo,
            &["for-each-ref", "--format=%(refname:short)", "refs/heads"],
        )
        .map(|out| out.lines().map(str::to_string).collect())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Delete a local branch after its worktree is gone, as Clean up does.
/// `force` (`-D`) only when the caller knows its work landed — a squash
/// merge leaves it "unmerged" to git; otherwise `-d`, which refuses to lose
/// commits. `at` is the commit that landed: a branch that isn't there (a
/// rebase paused in its checkout leaves HEAD somewhere else) isn't forced.
#[tauri::command]
pub async fn delete_branch(
    repo: PathBuf,
    branch: String,
    force: bool,
    at: Option<String>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        remove_branch(&repo, &branch, force, at.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn remove_branch(repo: &Path, branch: &str, force: bool, at: Option<&str>) -> Result<(), String> {
    if branch.starts_with('-') {
        return Err(format!("refusing to delete a branch named {branch}"));
    }
    let there = |at: &str| {
        git(repo, &["rev-parse", &format!("refs/heads/{branch}")]).is_ok_and(|t| t.trim() == at)
    };
    let flag = if force && at.is_none_or(there) {
        "-D"
    } else {
        "-d"
    };
    git(repo, &["branch", flag, branch]).map(|_| ())
}

/// A push can wait on the network and the remote's hooks for longer than a
/// status read, but not forever.
const PUSH_TIMEOUT: Duration = Duration::from_secs(60);

/// What `git_push_ff` fails with when the remote has commits the branch
/// lacks. The push is left at that: no retry, no rebase, never a force.
const NOT_FAST_FORWARD: &str = "not a fast-forward";

/// Where a branch pushes to: its upstream's remote and branch, or none yet.
struct Upstream {
    remote: String,
    merge: String,
}

/// The arguments for pushing `branch`: always `HEAD` to the remote branch
/// of the same name. With its own upstream (that same-named branch), on the
/// upstream's remote; otherwise on `origin` with `-u`, which points the
/// upstream there. Never to whatever `branch.<b>.merge` names: a branch made
/// from `origin/main` tracks main, and would otherwise land on it. The
/// refspec names the remote side in full and carries no `+`, and no force
/// flag is ever added, so the remote only takes a fast-forward.
fn push_args(branch: &str, upstream: Option<&Upstream>) -> Vec<String> {
    let refspec = format!("HEAD:refs/heads/{branch}");
    match upstream {
        Some(u) => vec!["push".into(), u.remote.clone(), refspec],
        None => vec!["push".into(), "-u".into(), "origin".into(), refspec],
    }
}

/// The branch's upstream when it's the remote branch of the same name. One
/// of another name (a branch made from `origin/main` tracks main) counts as
/// none: the push goes to `origin/<branch>` and re-points it there.
fn own_upstream(branch: &str, upstream: Option<Upstream>) -> Option<Upstream> {
    upstream.filter(|u| u.merge.strip_prefix("refs/heads/") == Some(branch))
}

fn upstream_of(dir: &Path, branch: &str) -> Option<Upstream> {
    let get = |key: &str| {
        git(dir, &["config", "--get", &format!("branch.{branch}.{key}")])
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
    };
    Some(Upstream {
        remote: get("remote")?,
        merge: get("merge")?,
    })
}

fn push_ff(dir: &Path, main: Option<&str>) -> Result<(), String> {
    if !dir.exists() {
        return Err(MISSING.to_string());
    }
    let branch = git(dir, &["symbolic-ref", "--quiet", "--short", "HEAD"])
        .map(|s| s.trim().to_string())
        .map_err(|_| "HEAD is detached, so there's no branch to push".to_string())?;
    // A `+` would make the refspec a forced one, and a `-` an option.
    if branch.is_empty() || branch.starts_with(['+', '-']) {
        return Err(format!("refusing to push a branch named {branch}"));
    }
    let upstream = own_upstream(&branch, upstream_of(dir, &branch));
    let remote = upstream.as_ref().map_or("origin", |u| u.remote.as_str());
    // The main branch gets there by merging PRs, never from here.
    let remote_default = git(
        dir,
        &[
            "symbolic-ref",
            "--quiet",
            "--short",
            &format!("refs/remotes/{remote}/HEAD"),
        ],
    )
    .ok()
    .and_then(|s| s.trim().split_once('/').map(|(_, b)| b.to_string()));
    let mains: Vec<&str> = ["main", "master"]
        .into_iter()
        .chain(main)
        .chain(remote_default.as_deref())
        .collect();
    if mains.contains(&branch.as_str()) {
        return Err(format!("refusing to push the main branch, {branch}"));
    }
    let args = push_args(&branch, upstream.as_ref());
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    run_git(dir, &args, PUSH_TIMEOUT, &[("GIT_TERMINAL_PROMPT", "0")])
        .map(|_| ())
        .map_err(|e| {
            if e.contains("[rejected]")
                && (e.contains("non-fast-forward") || e.contains("fetch first"))
            {
                NOT_FAST_FORWARD.to_string()
            } else {
                e
            }
        })
}

/// Push the checkout's branch after an agent's turn, fast-forward only, to
/// the remote branch of the same name: on its upstream's remote, or on
/// `origin` with `-u` when it was never pushed. Detached HEADs, the main
/// branch (`main`, or the remote's default) and a branch whose upstream is
/// another branch (one made from `origin/main`) are refused, and only commits go; uncommitted changes stay where they are.
#[tauri::command]
pub async fn git_push_ff(path: PathBuf, main: Option<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || push_ff(&path, main.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

/// The untracked and unstaged files `status` counts, for other files' tests.
#[cfg(test)]
pub(crate) fn run_status(dir: &Path) -> (u32, u32) {
    let s = status(dir, None).unwrap();
    (s.untracked, s.unstaged)
}

#[cfg(test)]
#[path = "git_tests.rs"]
mod tests;
