//! Whether the work in a checkout has landed (leadLanded.ts): the commit it's
//! at, held against the default branch and the pull requests that have it,
//! on GitHub. For a lead's REMOVE when the app's own record doesn't say; it
//! only reads.

use super::gh;
use super::lead::project_repo;
use super::review::graphql;
use crate::git::git;
use serde::Serialize;
use std::path::{Path, PathBuf};

const QUERY: &str =
    "query($owner: String!, $repo: String!, $oid: GitObjectID!, $branch: String!) {
  repository(owner: $owner, name: $repo) {
    nameWithOwner
    defaultBranchRef { name }
    object(oid: $oid) { ... on Commit { oid associatedPullRequests(first: 20) { nodes { ...pr } } } }
    pullRequests(headRefName: $branch, first: 10, orderBy: { field: CREATED_AT, direction: DESC }) { nodes { ...pr } }
  }
}
fragment pr on PullRequest { number state headRefOid baseRepository { nameWithOwner } }";

#[derive(Serialize, Debug, PartialEq)]
pub struct Pr {
    number: u64,
    state: String,
    /// Its final head has the commit.
    holds: bool,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Landed {
    head: String,
    known: bool,
    in_main: bool,
    prs: Vec<Pr>,
}

/// The facts in GitHub's answer about `head`. `has(to)` says whether `to` (a
/// commit or the default branch) contains it.
fn facts(
    repo: &serde_json::Value,
    head: &str,
    has: impl Fn(&str) -> Result<bool, String>,
) -> Result<Landed, String> {
    let known = repo["object"]["oid"].as_str() == Some(head);
    let name = repo["nameWithOwner"].as_str().unwrap_or_default();
    let mut prs: Vec<Pr> = Vec::new();
    for pr in [
        &repo["object"]["associatedPullRequests"],
        &repo["pullRequests"],
    ]
    .into_iter()
    .filter_map(|l| l["nodes"].as_array())
    .flatten()
    {
        let number = pr["number"].as_u64().unwrap_or(0);
        let ours = pr["baseRepository"]["nameWithOwner"].as_str() == Some(name);
        if !ours || number == 0 || prs.iter().any(|p| p.number == number) {
            continue;
        }
        let last = pr["headRefOid"].as_str().unwrap_or_default();
        let holds = known && !last.is_empty() && (last == head || has(last)?);
        prs.push(Pr {
            number,
            state: pr["state"].as_str().unwrap_or_default().into(),
            holds,
        });
    }
    let landed = prs.iter().any(|p| p.holds && p.state == "MERGED");
    let in_main = match repo["defaultBranchRef"]["name"].as_str() {
        Some(main) if known && !landed => has(main)?,
        _ => false,
    };
    Ok(Landed {
        head: head.into(),
        known,
        in_main,
        prs,
    })
}

/// Whether comparing a commit with what might contain it says it does:
/// nothing of the commit's is missing there.
fn contains(status: &str) -> bool {
    matches!(status.trim(), "ahead" | "identical")
}

fn look(path: &Path) -> Result<Landed, String> {
    let head = git(path, &["rev-parse", "HEAD"])?.trim().to_string();
    // On no branch this is "HEAD", which no pull request's branch is called.
    let branch = git(path, &["rev-parse", "--abbrev-ref", "HEAD"])?;
    let (host, owner, name) = project_repo(path)?;
    let answer = graphql(
        path,
        &format!("https://{host}/{owner}/{name}/pull/0"),
        QUERY,
        &[
            ("owner", &owner),
            ("repo", &name),
            ("oid", &head),
            ("branch", branch.trim()),
        ],
        &[],
    )?;
    facts(&super::lead::repository(&answer)?, &head, |to| {
        let to = to
            .replace('%', "%25")
            .replace('#', "%23")
            .replace('?', "%3F");
        let url = format!("repos/{owner}/{name}/compare/{head}...{to}");
        match gh(path, &["api", "--hostname", &host, &url, "--jq", ".status"]) {
            Ok(status) => Ok(contains(&status)),
            // No such commit, or no history in common.
            Err(e) if e.contains("HTTP 404") => Ok(false),
            Err(e) => Err(e),
        }
    })
}

/// What GitHub says of the commit checked out at `path`.
#[tauri::command]
pub async fn gh_worktree_landed(path: PathBuf) -> Result<Landed, String> {
    tauri::async_runtime::spawn_blocking(move || look(&path))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn pr(number: u64, state: &str, head: &str, repo: &str) -> serde_json::Value {
        json!({"number": number, "state": state, "headRefOid": head, "baseRepository": {"nameWithOwner": repo}})
    }

    fn answer(object: serde_json::Value, by_name: Vec<serde_json::Value>) -> serde_json::Value {
        json!({"nameWithOwner": "acme/shop", "defaultBranchRef": {"name": "main"}, "object": object, "pullRequests": {"nodes": by_name}})
    }

    #[test]
    fn a_commit_is_held_against_each_prs_final_head_and_main() {
        let object = json!({"oid": "c1", "associatedPullRequests": {"nodes": [pr(12, "MERGED", "c9", "acme/shop"), pr(3, "MERGED", "c1", "other/shop")]}});
        // An earlier commit of #12, whose head went on; another repo's PR doesn't count, nor the same one twice.
        let got = facts(
            &answer(object.clone(), vec![pr(12, "MERGED", "c9", "acme/shop")]),
            "c1",
            |to| Ok(to == "c9"),
        );
        let held = |holds| {
            vec![Pr {
                number: 12,
                state: "MERGED".into(),
                holds,
            }]
        };
        assert_eq!(
            got,
            Ok(Landed {
                head: "c1".into(),
                known: true,
                in_main: false,
                prs: held(true)
            })
        );
        // Force-pushed past it: the PR's final head doesn't have it, and main is asked.
        let got = facts(&answer(object, vec![]), "c1", |to| Ok(to == "main"));
        assert_eq!(
            got,
            Ok(Landed {
                head: "c1".into(),
                known: true,
                in_main: true,
                prs: held(false)
            })
        );
    }

    #[test]
    fn a_commit_github_never_got_is_held_by_nothing() {
        let by_name = vec![pr(12, "MERGED", "c9", "acme/shop")];
        let got = facts(&answer(json!(null), by_name), "c1", |_| Ok(true)).unwrap();
        assert!(!got.known && !got.in_main && !got.prs[0].holds);
    }

    #[test]
    fn a_comparison_that_fails_is_not_an_answer() {
        let object = json!({"oid": "c1", "associatedPullRequests": {"nodes": []}});
        let got = facts(&answer(object, vec![]), "c1", |_| Err("no network".into()));
        assert_eq!(got, Err("no network".into()));
        assert!(contains("ahead\n") && contains("identical"));
        assert!(!contains("behind") && !contains("diverged") && !contains(""));
    }
}
