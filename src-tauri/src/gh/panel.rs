//! The reads and writes behind a thread's PR panel (PrPanel.tsx), asked for
//! when it's opened rather than on every poll: each review thread with the
//! diff it was left on and who wrote it (a person or a bot), a reply to one,
//! and the log of a failed Actions job. prPanel.ts folds and trims them.

use crate::gh::gh;
use crate::gh::review::{graphql, pr_repo, repository_of};
use std::path::PathBuf;

/// Every thread with its comments in order. The diff hunk is asked of the
/// first comment only (`hunk`): each reply carries the same one again.
const THREADS_QUERY: &str = "query($owner: String!, $repo: String!, $pr: Int!) {
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $pr) {
      reviewThreads(first: 100) {
        nodes {
          id isResolved isOutdated path line originalLine
          hunk: comments(first: 1) { nodes { diffHunk } }
          comments(first: 50) { nodes { author { __typename login } body url createdAt } }
        }
      }
    }
  }
}";

/// Pull request `number` at `url`'s review threads, resolved ones included,
/// as GraphQL's `repository` for prPanel.ts to fold.
#[tauri::command]
pub async fn gh_pr_threads(
    path: PathBuf,
    url: String,
    number: u64,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (_, owner, repo) =
            pr_repo(&url).ok_or("That pull request's address isn't one gh can ask about")?;
        let answer = graphql(
            &path,
            &url,
            THREADS_QUERY,
            &[("owner", &owner), ("repo", &repo)],
            &[("pr", number)],
        )?;
        repository_of(&answer).ok_or_else(|| {
            let said = answer.pointer("/errors/0/message").and_then(|m| m.as_str());
            said.unwrap_or("GitHub didn't send the review threads")
                .to_string()
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

const REPLY: &str = "mutation($thread: ID!, $body: String!) { addPullRequestReviewThreadReply(input: { pullRequestReviewThreadId: $thread, body: $body }) { comment { url } } }";

/// Reply `body` on review thread `thread` of the PR at `url`, as you (gh's
/// account). Only ever from the Reply box. Resolves with the reply's URL.
#[tauri::command]
pub async fn gh_pr_reply(
    path: PathBuf,
    url: String,
    thread: String,
    body: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if body.trim().is_empty() {
            return Err("A reply needs some text".into());
        }
        let answer = graphql(
            &path,
            &url,
            REPLY,
            &[("thread", &thread), ("body", body.trim())],
            &[],
        )?;
        answer
            .pointer("/data/addPullRequestReviewThreadReply/comment/url")
            .and_then(|u| u.as_str())
            .map(str::to_string)
            .ok_or_else(|| {
                let said = answer.pointer("/errors/0/message").and_then(|m| m.as_str());
                said.unwrap_or("GitHub didn't take the reply").to_string()
            })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Raw log lines sent on to the webview, which keeps the last 80 once
/// they're cleaned: a failed job can log megabytes.
const LOG_KEEP: usize = 2000;

/// `gh run view`'s arguments for a failed job's log (or every failed job
/// in the run, with no job), in `repo` as `-R` takes it
/// (`github.com/acme/shop`).
fn log_args(repo: &str, run: u64, job: Option<u64>) -> Result<Vec<String>, String> {
    let parts: Vec<&str> = repo.split('/').collect();
    let ok = (2..=3).contains(&parts.len())
        && parts.iter().all(|p| {
            !p.is_empty()
                && !p.starts_with('-')
                && !p.chars().all(|c| c == '.')
                && p.chars()
                    .all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
        });
    if !ok {
        return Err(format!(
            "“{repo}” isn't a repository gh can read a log from"
        ));
    }
    let mut args = vec!["run".to_string(), "view".to_string()];
    match job {
        Some(job) => args.extend(["--job".to_string(), job.to_string()]),
        None => args.push(run.to_string()),
    }
    args.extend(["--log-failed".into(), "-R".into(), repo.into()]);
    Ok(args)
}

/// The last `keep` lines of `text`.
fn last_lines(text: &str, keep: usize) -> String {
    let lines: Vec<&str> = text.lines().collect();
    lines[lines.len().saturating_sub(keep)..].join("\n")
}

/// The failed steps' log of Actions job `job` (or of run `run`'s failed
/// jobs), its last lines as gh prints them.
#[tauri::command]
pub async fn gh_run_log(
    path: PathBuf,
    repo: String,
    run: u64,
    job: Option<u64>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let args = log_args(&repo, run, job)?;
        let args: Vec<&str> = args.iter().map(String::as_str).collect();
        Ok(last_lines(&gh(&path, &args)?, LOG_KEEP))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_jobs_log_is_asked_for_by_job_in_its_own_repo() {
        assert_eq!(
            log_args("github.com/acme/shop", 123, Some(456)).unwrap(),
            [
                "run",
                "view",
                "--job",
                "456",
                "--log-failed",
                "-R",
                "github.com/acme/shop"
            ]
        );
        assert_eq!(
            log_args("acme/shop.js", 123, None).unwrap(),
            ["run", "view", "123", "--log-failed", "-R", "acme/shop.js"]
        );
    }

    #[test]
    fn a_repo_that_could_be_read_as_a_flag_or_a_path_is_refused() {
        for bad in [
            "--web",
            "github.com/-x/shop",
            "acme",
            "a/b/c/d",
            "acme/../shop",
            "acme/sh op",
            "",
        ] {
            assert!(log_args(bad, 1, None).is_err(), "{bad}");
        }
    }

    #[test]
    fn only_the_logs_last_lines_are_kept() {
        assert_eq!(last_lines("a\nb\nc\nd\n", 2), "c\nd");
        assert_eq!(last_lines("a\nb", 5), "a\nb");
        assert_eq!(last_lines("", 5), "");
    }
}
