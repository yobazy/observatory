//! What GitHub says of a project's pull requests, for outcomes: which merged
//! or closed and when, how its reviews went, and how its checks ran. Only
//! verdicts, times and counts leave this file.

use super::verdict::verdict;
use crate::gh::{gh, lead::project_repo, lead::repository, review::graphql};
use crate::health::context::parse_ms;
use crate::metrics::tasks::Checks;
use serde_json::Value;
use std::path::Path;

/// The pull requests that moved last: one asked about every few minutes is
/// among them.
const QUERY: &str = "query($owner: String!, $repo: String!) {
  repository(owner: $owner, name: $repo) {
    nameWithOwner defaultBranchRef { name }
    pullRequests(first: 50, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes {
      number state headRefName isCrossRepository createdAt mergedAt closedAt
      mergeCommit { oid } body baseRefName
      reviews(last: 30) { nodes { authorAssociation state submittedAt } }
      comments(last: 40) { nodes { authorAssociation createdAt body } }
    } }
  }
}";

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Pull {
    pub number: u64,
    pub branch: String,
    pub made: i64,
    /// When it merged or closed, and which; None while it's open.
    pub over: Option<(i64, bool)>,
    pub commit: Option<String>,
    /// Each review's time and whether it passed, the first first.
    pub reviews: Vec<(i64, bool)>,
    /// The weekly review's suggestion it says it fixes.
    pub fixes: Option<String>,
}

/// A project's name on GitHub, and what was asked.
pub struct Pulls {
    pub name: String,
    pub pulls: Vec<Pull>,
}

fn at(v: &Value) -> Option<i64> {
    parse_ms(v.as_str()?)
}

fn nodes(v: &Value) -> impl Iterator<Item = &Value> {
    v["nodes"].as_array().into_iter().flatten()
}

fn can_write(v: &Value) -> bool {
    let who = v["authorAssociation"].as_str().unwrap_or_default();
    ["OWNER", "MEMBER", "COLLABORATOR"].contains(&who)
}

fn pull(v: &Value) -> Option<Pull> {
    // A fork's branch can have the name of one here.
    if v["isCrossRepository"].as_bool() == Some(true) {
        return None;
    }
    let over = match v["state"].as_str()? {
        "MERGED" => Some((at(&v["mergedAt"])?, true)),
        "CLOSED" => Some((at(&v["closedAt"])?, false)),
        _ => None,
    };
    let said = nodes(&v["comments"])
        .filter(|c| can_write(c))
        .filter_map(|c| Some((at(&c["createdAt"])?, verdict(c["body"].as_str()?)?)));
    let reviewed = nodes(&v["reviews"])
        .filter(|r| can_write(r))
        .filter_map(|r| {
            let passed = match r["state"].as_str()? {
                "APPROVED" => true,
                "CHANGES_REQUESTED" => false,
                _ => return None,
            };
            Some((at(&r["submittedAt"])?, passed))
        });
    let mut reviews: Vec<(i64, bool)> = said.chain(reviewed).collect();
    reviews.sort_unstable();
    Some(Pull {
        number: v["number"].as_u64()?,
        branch: v["headRefName"].as_str()?.into(),
        made: at(&v["createdAt"])?,
        over,
        commit: v["mergeCommit"]["oid"].as_str().map(Into::into),
        reviews,
        fixes: v["body"].as_str().and_then(crate::week::check::named),
    })
}

/// Whether `host` is a GitHub: github.com, or one `gh` is signed in to. An
/// origin on GitLab looks the same and never answers.
fn on_github(repo: &Path, host: &str) -> bool {
    host == "github.com" || gh(repo, &["auth", "token", "--hostname", host]).is_ok()
}

pub fn pulls(repo: &Path) -> Result<Pulls, String> {
    // Not on GitHub: its work ends with no pull request.
    let none = || Pulls {
        name: repo.to_string_lossy().into_owned(),
        pulls: Vec::new(),
    };
    let Ok((host, owner, name)) = project_repo(repo) else {
        return Ok(none());
    };
    if !on_github(repo, &host) {
        return Ok(none());
    }
    let url = format!("https://{host}/{owner}/{name}/pull/0");
    let answer = graphql(
        repo,
        &url,
        QUERY,
        &[("owner", &owner), ("repo", &name)],
        &[],
    )?;
    let got = repository(&answer)?;
    // Merged into another branch, a fix isn't in yet.
    let main = got["defaultBranchRef"]["name"].as_str();
    let one = |v: &Value| {
        let mut p = pull(v)?;
        p.fixes = p.fixes.filter(|_| v["baseRefName"].as_str() == main);
        Some(p)
    };
    Ok(Pulls {
        name: format!("{host}/{owner}/{name}"),
        pulls: nodes(&got["pullRequests"]).filter_map(one).collect(),
    })
}

/// How a branch's checks ran while its pull request was open. A check run
/// again keeps only its last result, so a rerun counts by itself.
fn checks_of(answer: &Value, pull: &Pull) -> Checks {
    let mut out = Checks::default();
    let over = pull.over.map_or(i64::MAX, |(t, _)| t);
    for r in answer["workflow_runs"].as_array().into_iter().flatten() {
        let made = at(&r["created_at"]).unwrap_or(0);
        let ours = r["event"].as_str() == Some("pull_request");
        if !ours || made < pull.made - 60_000 || made > over {
            continue;
        }
        out.runs += 1;
        out.reruns += r["run_attempt"].as_u64().unwrap_or(1).saturating_sub(1) as u32;
        let failed = ["failure", "timed_out", "startup_failure"];
        out.failed += failed.contains(&r["conclusion"].as_str().unwrap_or_default()) as u32;
    }
    out
}

pub fn checks(repo: &Path, pull: &Pull) -> Result<Checks, String> {
    let (host, owner, name) = project_repo(repo)?;
    let plain = |c: u8| c.is_ascii_alphanumeric() || b"-._~/".contains(&c);
    let branch: String = pull
        .branch
        .bytes()
        .map(|c| match plain(c) {
            true => (c as char).to_string(),
            false => format!("%{c:02X}"),
        })
        .collect();
    let url = format!("repos/{owner}/{name}/actions/runs?branch={branch}&per_page=100");
    let text = gh(repo, &["api", "--hostname", &host, &url])?;
    let answer = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    Ok(checks_of(&answer, pull))
}

/// Whether the default branch has a commit undoing this merge, by the words
/// git and GitHub write in one.
pub fn undone(repo: &Path, number: u64, commit: &str) -> Result<bool, String> {
    let (_, owner, name) = project_repo(repo)?;
    let by_git = format!("This reverts commit {commit}");
    let by_github = format!("Reverts {owner}/{name}#{number}");
    let args = |line: &str| {
        let greps = ["--fixed-strings".to_string(), format!("--grep={line}")];
        let shape = ["log", "origin/HEAD", "--since=30.days", "--format=%B%x00"];
        let args: Vec<String> = shape.into_iter().map(String::from).chain(greps).collect();
        args
    };
    for line in [by_git, by_github] {
        let args = args(&line);
        let args: Vec<&str> = args.iter().map(String::as_str).collect();
        // "#12" is in "#123" too.
        let whole = |rest: &str| !rest.starts_with(|c: char| c.is_ascii_alphanumeric());
        let log = crate::git::git(repo, &args)?;
        if log
            .match_indices(&line)
            .any(|(i, m)| whole(&log[i + m.len()..]))
        {
            return Ok(true);
        }
    }
    Ok(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const T: &str = "2026-12-24T07:00:00Z";
    const LATER: &str = "2026-12-24T09:00:00Z";

    #[test]
    fn only_people_who_can_write_review_and_a_forks_branch_is_not_ours() {
        let who =
            |by: &str, said: &str| json!({"authorAssociation": by, "createdAt": T, "body": said});
        let mut v = json!({
            "number": 12, "state": "MERGED", "headRefName": "fix", "isCrossRepository": false,
            "body": "Fixes it.\n\nWeekly review: 1798100000000-1\n",
            "createdAt": T, "mergedAt": LATER, "closedAt": LATER, "mergeCommit": {"oid": "c1"},
            "reviews": {"nodes": [
                {"authorAssociation": "MEMBER", "state": "APPROVED", "submittedAt": LATER},
                {"authorAssociation": "MEMBER", "state": "COMMENTED", "submittedAt": LATER},
            ]},
            "comments": {"nodes": [who("OWNER", "Review: FAIL, one bug"), who("NONE", "Review: PASS"), who("OWNER", "Thanks")]},
        });
        let t = parse_ms(T).unwrap();
        let later = parse_ms(LATER).unwrap();
        let got = pull(&v).unwrap();
        assert_eq!(got.over, Some((later, true)));
        assert_eq!(got.fixes.as_deref(), Some("1798100000000-1"));
        assert_eq!(got.reviews, [(t, false), (later, true)]);
        v["isCrossRepository"] = json!(true);
        assert_eq!(pull(&v), None);
    }

    #[test]
    fn checks_are_the_pull_requests_own_and_a_rerun_counts() {
        let run = |event: &str, made: &str, attempt: u64, end: &str| json!({"event": event, "created_at": made, "run_attempt": attempt, "conclusion": end});
        let answer = json!({"workflow_runs": [
            run("pull_request", T, 2, "success"),
            run("pull_request", T, 1, "failure"),
            run("push", T, 1, "failure"),
            run("pull_request", "2026-12-20T07:00:00Z", 3, "failure"),
        ]});
        let p = Pull {
            made: parse_ms(T).unwrap(),
            over: parse_ms(LATER).map(|t| (t, true)),
            ..Pull::default()
        };
        let is = Checks {
            runs: 2,
            failed: 1,
            reruns: 1,
        };
        assert_eq!(checks_of(&answer, &p), is);
    }
}
