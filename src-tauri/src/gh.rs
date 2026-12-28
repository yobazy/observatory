//! The pull request on a checkout's branch, through the GitHub CLI, as the
//! TUI finds it (`nebula-tui/src/pull_request.rs`): `gh pr view` in the
//! checkout. `gh` missing, signed out or pointed at a repo with no GitHub
//! remote is an ordinary "couldn't ask", not an error to flash.

pub mod copies;
pub mod issues;
pub mod landed;
pub mod lead;
pub mod panel;
pub mod review;

use crate::git::rebased_head;
use review::review_state;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

/// `gh` retries and can hang on a stalled network; a band's PR line isn't
/// worth a lookup that never ends.
const TIMEOUT: Duration = Duration::from_secs(20);

/// The `gh` a login shell would run, else one in the usual places: an app
/// opened from Finder has almost no PATH of its own. Resolved once.
fn gh_path() -> Option<&'static Path> {
    static GH: OnceLock<Option<PathBuf>> = OnceLock::new();
    GH.get_or_init(|| {
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
        Command::new(shell)
            .args(["-l", "-c", "command -v gh"])
            .stdin(Stdio::null())
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| PathBuf::from(String::from_utf8_lossy(&o.stdout).trim()))
            .filter(|p| p.is_absolute() && p.exists())
            .or_else(|| {
                ["/opt/homebrew/bin/gh", "/usr/local/bin/gh"]
                    .into_iter()
                    .map(PathBuf::from)
                    .find(|p| p.exists())
            })
    })
    .as_deref()
}

/// Run `gh` in `dir`: stdout, or stderr on a bad exit.
pub(crate) fn gh(dir: &Path, args: &[&str]) -> Result<String, String> {
    let bin = gh_path().ok_or("The GitHub CLI (gh) isn't installed")?;
    let mut child = Command::new(bin)
        .args(args)
        .current_dir(dir)
        // Never stop to ask: there's no terminal to answer it in.
        .env("GH_PROMPT_DISABLED", "1")
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("couldn't run gh: {e}"))?;
    let drain = |mut pipe: Box<dyn std::io::Read + Send>| {
        std::thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = pipe.read_to_end(&mut buf);
            buf
        })
    };
    let out = drain(Box::new(child.stdout.take().expect("piped")));
    let err = drain(Box::new(child.stderr.take().expect("piped")));
    let deadline = Instant::now() + TIMEOUT;
    let status = loop {
        match child.try_wait().map_err(|e| e.to_string())? {
            Some(status) => break status,
            None if Instant::now() >= deadline => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("gh took too long to answer".into());
            }
            None => std::thread::sleep(Duration::from_millis(50)),
        }
    };
    let stdout = String::from_utf8_lossy(&out.join().unwrap_or_default()).into_owned();
    if !status.success() {
        let stderr = String::from_utf8_lossy(&err.join().unwrap_or_default())
            .trim()
            .to_string();
        return Err(if stderr.is_empty() {
            stdout.trim().to_string()
        } else {
            stderr
        });
    }
    Ok(stdout)
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum PrLookup {
    /// `gh pr view`'s JSON, folded in the webview (prs.ts).
    Found { pr: serde_json::Value },
    /// The branch has no pull request.
    None,
    /// gh can't say: not installed, signed out, no network, no GitHub remote.
    Unavailable { reason: String },
}

/// What `gh pr view` is asked for.
const FIELDS: &str = "number,url,title,state,isDraft,mergeable,statusCheckRollup,reviewDecision,headRefName,headRefOid,baseRefName,isCrossRepository,autoMergeRequest,additions,deletions,mergedAt";

/// The branch's pull request, or the one at `url` (a PR a thread opened,
/// for its row in the Read view: no review threads or rebase check, which
/// only the branch's own PR line uses).
fn lookup(dir: &Path, url: Option<&str>) -> PrLookup {
    let mut args = vec!["pr", "view"];
    args.extend(url);
    args.extend(["--json", FIELDS]);
    match gh(dir, &args) {
        Ok(out) => match serde_json::from_str(&out) {
            Ok(pr) if url.is_some() => PrLookup::Found { pr },
            Ok(pr) => PrLookup::Found {
                pr: with_review(dir, with_rebased_head(dir, pr)),
            },
            Err(e) => PrLookup::Unavailable {
                reason: e.to_string(),
            },
        },
        Err(e) if e.contains("no pull requests found") => PrLookup::None,
        Err(reason) => PrLookup::Unavailable { reason },
    }
}

/// A merged PR's branch may have been rebased here since, which changes its
/// commit but not its work: say so, or the PR line calls it new commits.
fn with_rebased_head(dir: &Path, mut pr: serde_json::Value) -> serde_json::Value {
    let field = |key: &str| pr[key].as_str().unwrap_or_default().to_string();
    if field("state") == "MERGED" {
        if let Some(head) = rebased_head(dir, &field("baseRefName"), &field("headRefOid")) {
            pr["rebasedHead"] = head.into();
        }
    }
    pr
}

/// An open PR's review threads, comments and merge settings (gh/review.rs),
/// as `review`, and its place in the check runner's queue as `runnerLine`; a merged or closed one has nothing left to review or merge.
fn with_review(dir: &Path, mut pr: serde_json::Value) -> serde_json::Value {
    if pr["state"].as_str() == Some("OPEN") {
        let url = pr["url"].as_str().unwrap_or_default().to_string();
        let number = pr["number"].as_u64().unwrap_or(0);
        if let Some(review) = review_state(dir, &url, number) {
            pr["review"] = review;
        }
        if let Some(place) = review::runner_line(dir, &pr) {
            pr["runnerLine"] = place.into();
        }
    }
    pr
}

/// A PR's web address, the only thing besides the branch `gh_pr` asks about:
/// never a flag.
fn pr_address(url: &str) -> bool {
    url.starts_with("https://") && url.contains("/pull/") && !url.contains(char::is_whitespace)
}

#[tauri::command]
pub async fn gh_pr(path: PathBuf, pr: Option<String>) -> PrLookup {
    if let Some(url) = pr.as_deref().filter(|u| !pr_address(u)) {
        return PrLookup::Unavailable {
            reason: format!("{url} isn't a pull request's address"),
        };
    }
    tauri::async_runtime::spawn_blocking(move || lookup(&path, pr.as_deref()))
        .await
        .unwrap_or_else(|e| PrLookup::Unavailable {
            reason: e.to_string(),
        })
}

/// Open a pull request for the checkout's (pushed) branch, titled and
/// described from its commits, or with the title and body given (a draft
/// you edited, drafting.ts). Resolves with its URL.
#[tauri::command]
pub async fn gh_pr_create(
    path: PathBuf,
    draft: bool,
    title: Option<String>,
    body: Option<String>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let title = title.filter(|t| !t.trim().is_empty());
        let mut args = vec!["pr", "create"];
        match &title {
            Some(t) => {
                args.extend(["--title", t.trim(), "--body", body.as_deref().unwrap_or("")]);
            }
            None => args.push("--fill"),
        }
        if draft {
            args.push("--draft");
        }
        let out = gh(&path, &args)?;
        out.lines()
            .map(str::trim)
            .rev()
            .find(|l| l.starts_with("https://"))
            .map(String::from)
            .ok_or_else(|| format!("gh didn't say where the pull request is: {}", out.trim()))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The state gh gives each of these pull requests ("OPEN", "MERGED",
/// "CLOSED"), looked up from the checkout at `path`; ones it can't find are
/// left out.
#[tauri::command]
pub async fn gh_pr_states(path: PathBuf, numbers: Vec<u64>) -> Result<Vec<(u64, String)>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut out = Vec::new();
        for n in numbers {
            if let Ok(json) = gh(&path, &["pr", "view", &n.to_string(), "--json", "state"]) {
                if let Some(state) = pr_state(&json) {
                    out.push((n, state));
                }
            }
        }
        if out.is_empty() {
            return Err("gh found none of those pull requests".into());
        }
        Ok(out)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The `state` in `gh pr view --json state`'s answer.
fn pr_state(json: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(json).ok()?;
    v["state"].as_str().map(str::to_string)
}

/// Mark draft pull request `number` ready for review.
#[tauri::command]
pub async fn gh_pr_ready(path: PathBuf, number: u64) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        gh(&path, &["pr", "ready", &number.to_string()]).map(|_| ())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The merge `gh` should do, from `gh repo view`'s JSON: a squash where the
/// repo allows one, else a merge commit, else a rebase.
fn merge_flag(repo: &serde_json::Value) -> Option<&'static str> {
    [
        ("squashMergeAllowed", "--squash"),
        ("mergeCommitAllowed", "--merge"),
        ("rebaseMergeAllowed", "--rebase"),
    ]
    .into_iter()
    .find(|(key, _)| repo.get(key).and_then(|v| v.as_bool()) == Some(true))
    .map(|(_, flag)| flag)
}

/// The merge flag for the repo the checkout at `path` belongs to.
pub(crate) fn merge_method(path: &Path) -> Result<&'static str, String> {
    merge_method_of(path, None)
}

/// The same for `repo` (`host/owner/name`), when it's given.
fn merge_method_of(path: &Path, repo: Option<&str>) -> Result<&'static str, String> {
    let mut args = vec!["repo", "view"];
    args.extend(repo);
    args.extend([
        "--json",
        "squashMergeAllowed,mergeCommitAllowed,rebaseMergeAllowed",
    ]);
    let repo = gh(path, &args)?;
    let repo: serde_json::Value = serde_json::from_str(&repo).map_err(|e| e.to_string())?;
    merge_flag(&repo).ok_or_else(|| "This repository doesn't allow any kind of merge".into())
}

/// Merge pull request `number` the way its repo allows, but only while its
/// branch on GitHub is still at `head`: a commit pushed since you looked
/// stops it. The branches are left alone; Clean up handles the local ones.
/// Resolves with the method used ("squash", "merge" or "rebase").
#[tauri::command]
pub async fn gh_pr_merge(path: PathBuf, number: u64, head: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let flag = merge_method(&path)?;
        let number = number.to_string();
        gh(
            &path,
            &["pr", "merge", &number, flag, "--match-head-commit", &head],
        )?;
        Ok(flag.trim_start_matches('-').to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_pr_state_is_read_from_ghs_answer() {
        assert_eq!(pr_state(r#"{"state":"MERGED"}"#).as_deref(), Some("MERGED"));
        assert_eq!(pr_state("not json"), None);
        assert_eq!(pr_state("{}"), None);
    }

    #[test]
    fn a_merge_squashes_where_it_can() {
        let all = json!({"squashMergeAllowed": true, "mergeCommitAllowed": true, "rebaseMergeAllowed": true});
        assert_eq!(merge_flag(&all), Some("--squash"));
        let no_squash = json!({"squashMergeAllowed": false, "mergeCommitAllowed": true, "rebaseMergeAllowed": true});
        assert_eq!(merge_flag(&no_squash), Some("--merge"));
        let rebase = json!({"squashMergeAllowed": false, "mergeCommitAllowed": false, "rebaseMergeAllowed": true});
        assert_eq!(merge_flag(&rebase), Some("--rebase"));
        assert_eq!(merge_flag(&json!({})), None);
    }
}
