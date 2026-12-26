//! What GitHub knows about an open pull request beyond `gh pr view`: its
//! review threads (the unresolved ones go to an agent, prReview.ts), whether
//! its repo allows auto-merge, and whether it merges through a queue. Plus the
//! writes that go with them: merge when checks pass, cancel that, and mark
//! threads resolved. All through `gh api graphql` on the PR's own host and
//! repo, read from its URL, so a fork checkout asks about the right one.

use crate::gh::{gh, merge_method};
use std::path::{Path, PathBuf};

// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.): src/main/github/client/fetch/pr-review-threads-query.ts
/// Threads, comments (a review's verdict is one, prVerdict.ts) and merge
/// settings in one round trip. A thread's first comments
/// are what it asks; later replies are the conversation under it.
const REVIEW_QUERY: &str = "query($owner: String!, $repo: String!, $pr: Int!) {
  repository(owner: $owner, name: $repo) {
    autoMergeAllowed
    pullRequest(number: $pr) {
      id isInMergeQueue isMergeQueueEnabled
      comments(last: 30) { nodes { authorAssociation createdAt body } }
      commits(last: 1) { nodes { commit { committedDate } } }
      reviewThreads(first: 100) {
        totalCount
        nodes {
          id isResolved isOutdated path line originalLine
          comments(first: 20) { nodes { author { login } body url } }
        }
      }
    }
  }
}";

/// The host, owner and repo of a pull request's URL
/// (`https://github.com/acme/shop/pull/12`).
pub(super) fn pr_repo(url: &str) -> Option<(String, String, String)> {
    let rest = url.strip_prefix("https://")?;
    let mut parts = rest.split('/');
    let (host, owner, repo, pull) = (parts.next()?, parts.next()?, parts.next()?, parts.next()?);
    if pull != "pull" || [host, owner, repo].iter().any(|p| p.is_empty()) {
        return None;
    }
    Some((host.into(), owner.into(), repo.into()))
}

/// `gh api graphql` against the host `url` is on, with string variables
/// and number ones.
pub(crate) fn graphql(
    dir: &Path,
    url: &str,
    query: &str,
    strings: &[(&str, &str)],
    ints: &[(&str, u64)],
) -> Result<serde_json::Value, String> {
    let (host, _, _) =
        pr_repo(url).ok_or("That pull request's address isn't one gh can ask about")?;
    let query = format!("query={query}");
    let strings: Vec<String> = strings.iter().map(|(k, v)| format!("{k}={v}")).collect();
    let ints: Vec<String> = ints.iter().map(|(k, v)| format!("{k}={v}")).collect();
    let mut args = vec!["api", "graphql", "--hostname", &host, "-f", &query];
    // `-f` sends a plain string, so nothing in one is read as a file; `-F`
    // is for the numbers GraphQL wants as an Int.
    args.extend(strings.iter().flat_map(|p| ["-f", p.as_str()]));
    args.extend(ints.iter().flat_map(|p| ["-F", p.as_str()]));
    let out = gh(dir, &args)?;
    serde_json::from_str(&out).map_err(|e| e.to_string())
}

/// The `repository` object REVIEW_QUERY answers with, for prReview.ts to
/// fold; None when the answer holds an error or no pull request.
pub(super) fn repository_of(answer: &serde_json::Value) -> Option<serde_json::Value> {
    if answer.get("errors").is_some_and(|e| !e.is_null()) {
        return None;
    }
    let repo = answer.pointer("/data/repository")?;
    repo.get("pullRequest")?.as_object()?;
    Some(repo.clone())
}

/// Review threads and merge settings for open PR `number` at `url`, or
/// None when GitHub can't say (an older GitHub Enterprise, a token without
/// the scope): the PR line then goes on without them.
pub(crate) fn review_state(dir: &Path, url: &str, number: u64) -> Option<serde_json::Value> {
    let (_, owner, repo) = pr_repo(url)?;
    let answer = graphql(
        dir,
        url,
        REVIEW_QUERY,
        &[("owner", &owner), ("repo", &repo)],
        &[("pr", number)],
    )
    .ok()?;
    repository_of(&answer)
}

/// What a review left on a pull request, and whose branch it's on.
const SAID: &str = "number,url,state,headRefName,isCrossRepository,comments,commits";

/// Pull request `number` of the checkout's repo with every comment on it, for
/// reviewFailed.ts to read a review's verdict from.
#[tauri::command]
pub async fn gh_pr_comments(path: PathBuf, number: u64) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let out = gh(&path, &["pr", "view", &number.to_string(), "--json", SAID])?;
        serde_json::from_str(&out).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Whether every check still to finish is waiting for a runner to take it.
fn waits_for_runner(pr: &serde_json::Value) -> bool {
    let words = |c: &serde_json::Value| c["status"].as_str().unwrap_or_default().to_string();
    let open: Vec<String> = pr["statusCheckRollup"]
        .as_array()
        .into_iter()
        .flatten()
        .map(words)
        .filter(|w| !w.is_empty() && w != "COMPLETED")
        .collect();
    !open.is_empty() && open.iter().all(|w| w == "QUEUED")
}

/// Where the run of commit `head` stands among the repo's queued runs, the
/// oldest first: 1 is next. 0 when it isn't among them.
fn place_in_line(answer: &serde_json::Value, head: &str) -> u64 {
    let runs = answer["workflow_runs"].as_array();
    let mut runs: Vec<(&str, &str)> = runs
        .into_iter()
        .flatten()
        .filter_map(|r| Some((r["created_at"].as_str()?, r["head_sha"].as_str()?)))
        .collect();
    runs.sort_unstable();
    let at = runs.iter().position(|(_, sha)| *sha == head);
    at.map_or(0, |i| i as u64 + 1)
}

/// How far down the runner's queue an open pull request's checks are, or None
/// when they aren't waiting for one.
pub(super) fn runner_line(dir: &Path, pr: &serde_json::Value) -> Option<u64> {
    if !waits_for_runner(pr) {
        return None;
    }
    let (host, owner, repo) = pr_repo(pr["url"].as_str()?)?;
    let route = format!("repos/{owner}/{repo}/actions/runs?status=queued&per_page=100");
    let answer = gh(dir, &["api", "--hostname", &host, &route])
        .ok()
        .and_then(|out| serde_json::from_str(&out).ok())
        .unwrap_or_default();
    Some(place_in_line(
        &answer,
        pr["headRefOid"].as_str().unwrap_or_default(),
    ))
}

// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.): src/main/github/client/merge/pr-auto-merge.ts
/// Asks GitHub for auto-merge itself. `gh pr merge --auto` isn't used for
/// this: it merges on the spot whenever GitHub would let the PR merge now,
/// which includes checks still running (or failed) that the base branch
/// doesn't require. The mutation can only arm auto-merge or be refused.
const ENABLE_AUTO: &str = "mutation($id: ID!, $method: PullRequestMergeMethod!, $head: GitObjectID) { enablePullRequestAutoMerge(input: { pullRequestId: $id, mergeMethod: $method, expectedHeadOid: $head }) { pullRequest { id } } }";

/// GitHub refuses auto-merge on a PR it has nothing to wait for ("Pull
/// request is in clean status", or unstable: its checks aren't required).
/// Say that plainly; anything else is passed on as GitHub put it.
fn auto_merge_error(message: String) -> String {
    let lower = message.to_lowercase();
    if ["clean status", "unstable status", "has_hooks status"]
        .iter()
        .any(|s| lower.contains(s))
    {
        return "GitHub has nothing to wait for on this pull request: its checks have finished, or its base branch doesn't require them. Merge it yourself once its checks pass.".into();
    }
    message
}

/// Merge pull request `number` once its required checks pass (and reviews,
/// where the repo asks for them), only while its branch on GitHub is still
/// at `head`. It never merges at once: where GitHub has nothing to wait
/// for, this fails saying so. With `queue` (its base branch has a merge
/// queue) gh adds it to the queue, or arms that for when it's ready. `id`
/// is the PR's node id, looked up here when the app doesn't have it.
/// Resolves with the method.
#[tauri::command]
pub async fn gh_pr_auto_merge(
    path: PathBuf,
    url: String,
    number: u64,
    id: Option<String>,
    head: String,
    queue: bool,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let flag = merge_method(&path)?;
        let method = flag.trim_start_matches('-');
        let number = number.to_string();
        if queue {
            gh(
                &path,
                &[
                    "pr",
                    "merge",
                    &number,
                    flag,
                    "--auto",
                    "--match-head-commit",
                    &head,
                ],
            )?;
            return Ok(method.to_string());
        }
        let id = match id.filter(|id| !id.is_empty()) {
            Some(id) => id,
            None => {
                let out = gh(&path, &["pr", "view", &number, "--json", "id"])?;
                let pr: serde_json::Value =
                    serde_json::from_str(&out).map_err(|e| e.to_string())?;
                pr["id"]
                    .as_str()
                    .filter(|id| !id.is_empty())
                    .ok_or("GitHub didn't say which pull request that is")?
                    .to_string()
            }
        };
        graphql(
            &path,
            &url,
            ENABLE_AUTO,
            &[
                ("id", &id),
                ("method", &method.to_uppercase()),
                ("head", &head),
            ],
            &[],
        )
        .map_err(auto_merge_error)?;
        Ok(method.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.): src/main/github/client/merge/pr-auto-merge.ts
/// Adds a PR to its merge queue as it stands at `$head`.
const ENQUEUE: &str = "mutation($id: ID!, $head: GitObjectID) { enqueuePullRequest(input: { pullRequestId: $id, expectedHeadOid: $head }) { mergeQueueEntry { id } } }";

/// Add pull request `id` (its node id) to its base branch's merge queue,
/// only while its branch is still at `head`. For a repo with auto-merge
/// turned off, where `gh pr merge` can't: it asks for auto-merge to queue.
#[tauri::command]
pub async fn gh_pr_enqueue(
    path: PathBuf,
    url: String,
    id: String,
    head: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        graphql(&path, &url, ENQUEUE, &[("id", &id), ("head", &head)], &[])
            .map(|_| "queue".to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

const DEQUEUE: &str =
    "mutation($id: ID!) { dequeuePullRequest(input: { id: $id }) { mergeQueueEntry { id } } }";

/// Stop pull request `number` merging on its own: take it out of the merge
/// queue when `queued` (its node id) says it's in one, else turn off
/// auto-merge.
#[tauri::command]
pub async fn gh_pr_cancel_merge(
    path: PathBuf,
    url: String,
    number: u64,
    queued: Option<String>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || match queued {
        Some(id) => graphql(&path, &url, DEQUEUE, &[("id", &id)], &[]).map(|_| ()),
        None => gh(
            &path,
            &["pr", "merge", &number.to_string(), "--disable-auto"],
        )
        .map(|_| ()),
    })
    .await
    .map_err(|e| e.to_string())?
}

// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.): src/main/github/client/update/resolve-review-thread.ts
/// One mutation resolving every thread in `count`, each its own aliased
/// field taking its id as `$t0`, `$t1`…
fn resolve_mutation(count: usize) -> String {
    let vars: Vec<String> = (0..count).map(|i| format!("$t{i}: ID!")).collect();
    let fields: Vec<String> = (0..count)
        .map(|i| format!("t{i}: resolveReviewThread(input: {{ threadId: $t{i} }}) {{ thread {{ isResolved }} }}"))
        .collect();
    format!("mutation({}) {{ {} }}", vars.join(", "), fields.join(" "))
}

/// How many threads the mutation's answer says are now resolved.
fn resolved_count(answer: &serde_json::Value) -> usize {
    answer["data"]
        .as_object()
        .map(|d| {
            d.values()
                .filter(|v| v.pointer("/thread/isResolved").and_then(|b| b.as_bool()) == Some(true))
                .count()
        })
        .unwrap_or(0)
}

/// Mark these review threads resolved on the pull request at `url`. Only
/// ever from a click (Pr.tsx): which ones an agent addressed is yours to
/// say. Resolves with how many GitHub now shows resolved.
#[tauri::command]
pub async fn gh_pr_resolve_threads(
    path: PathBuf,
    url: String,
    ids: Vec<String>,
) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if ids.is_empty() {
            return Ok(0);
        }
        let names: Vec<String> = (0..ids.len()).map(|i| format!("t{i}")).collect();
        let vars: Vec<(&str, &str)> = names
            .iter()
            .map(String::as_str)
            .zip(ids.iter().map(String::as_str))
            .collect();
        let answer = graphql(&path, &url, &resolve_mutation(ids.len()), &vars, &[])?;
        Ok(resolved_count(&answer))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_pr_url_gives_its_host_owner_and_repo() {
        assert_eq!(
            pr_repo("https://github.com/acme/shop/pull/12"),
            Some(("github.com".into(), "acme".into(), "shop".into()))
        );
        assert_eq!(
            pr_repo("https://git.example.com/team/app/pull/3"),
            Some(("git.example.com".into(), "team".into(), "app".into()))
        );
        assert_eq!(pr_repo("https://github.com/acme/shop/issues/12"), None);
        assert_eq!(pr_repo("http://github.com/acme/shop/pull/12"), None);
        assert_eq!(pr_repo("https://github.com//shop/pull/12"), None);
        assert_eq!(pr_repo(""), None);
    }

    #[test]
    fn a_pr_whose_checks_are_all_queued_has_a_place_in_the_runners_line() {
        let checks = |statuses: &[&str]| {
            let of: Vec<_> = statuses.iter().map(|s| json!({"status": s})).collect();
            json!({"statusCheckRollup": of})
        };
        assert!(waits_for_runner(&checks(&["COMPLETED", "QUEUED"])));
        assert!(!waits_for_runner(&checks(&["IN_PROGRESS", "QUEUED"])));
        assert!(!waits_for_runner(&checks(&["COMPLETED"])));
        assert!(!waits_for_runner(
            &json!({"statusCheckRollup": [{"state": "PENDING"}]})
        ));
        let runs = json!({"workflow_runs": [
            {"created_at": "2026-12-21T10:03:00Z", "head_sha": "c"},
            {"created_at": "2026-12-21T10:02:00Z", "head_sha": "b"},
            {"created_at": "2026-12-21T10:01:00Z", "head_sha": "a"},
        ]});
        assert_eq!(place_in_line(&runs, "a"), 1);
        assert_eq!(place_in_line(&runs, "c"), 3);
        assert_eq!(place_in_line(&runs, "gone"), 0);
        assert_eq!(place_in_line(&json!(null), "a"), 0);
    }

    #[test]
    fn the_review_answer_is_its_repository_unless_it_errored() {
        let ok = json!({"data": {"repository": {"autoMergeAllowed": true, "pullRequest": {"id": "PR_1"}}}});
        assert_eq!(
            repository_of(&ok),
            Some(json!({"autoMergeAllowed": true, "pullRequest": {"id": "PR_1"}}))
        );
        let errored = json!({"data": {"repository": {"pullRequest": {"id": "PR_1"}}}, "errors": [{"message": "Field 'isInMergeQueue' doesn't exist"}]});
        assert_eq!(repository_of(&errored), None);
        let no_pr =
            json!({"data": {"repository": {"autoMergeAllowed": true, "pullRequest": null}}});
        assert_eq!(repository_of(&no_pr), None);
        assert_eq!(repository_of(&json!({})), None);
    }

    #[test]
    fn a_pr_github_has_nothing_to_wait_for_says_so_instead_of_merging() {
        // Merge when ready goes through the mutation, never a plain merge.
        assert!(ENABLE_AUTO.contains("enablePullRequestAutoMerge"));
        assert!(ENABLE_AUTO.contains("expectedHeadOid: $head"));
        for refused in [
            "gh: Pull request Pull request is in clean status",
            "gh: Pull request Pull request is in unstable status",
        ] {
            assert!(auto_merge_error(refused.into()).starts_with("GitHub has nothing to wait for"));
        }
        let other = "gh: Auto merge is not allowed for this repository";
        assert_eq!(auto_merge_error(other.into()), other);
    }

    #[test]
    fn resolving_asks_for_each_thread_by_its_own_variable() {
        assert_eq!(
            resolve_mutation(2),
            "mutation($t0: ID!, $t1: ID!) { t0: resolveReviewThread(input: { threadId: $t0 }) { thread { isResolved } } t1: resolveReviewThread(input: { threadId: $t1 }) { thread { isResolved } } }"
        );
    }

    #[test]
    fn only_threads_github_shows_resolved_are_counted() {
        let answer = json!({"data": {
            "t0": {"thread": {"isResolved": true}},
            "t1": {"thread": {"isResolved": false}},
            "t2": null,
        }});
        assert_eq!(resolved_count(&answer), 1);
        assert_eq!(resolved_count(&json!({"errors": []})), 0);
    }
}
