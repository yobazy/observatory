//! A project lead's MERGE (leadMerge.ts): one pull request of the project's
//! own repo, looked up by number on GitHub and merged only at the commit it
//! was seen at. The repo is the checkout's `origin`, never the one `gh`
//! would pick: in a fork's checkout that's the parent, whose PRs aren't the
//! project's.

use super::gh;
use super::review::graphql;
use std::path::{Path, PathBuf};

/// Everything the merge is decided on, in one answer: the checks come with
/// the commit they're for, to hold against the branch's own.
const QUERY: &str = "query($owner: String!, $repo: String!, $pr: Int!) {
  repository(owner: $owner, name: $repo) {
    nameWithOwner
    pullRequest(number: $pr) {
      number url state isDraft isCrossRepository headRefOid mergeable mergeStateStatus isMergeQueueEnabled
      headRepository { nameWithOwner }
      labels(first: 50) { nodes { name } }
      commits(last: 1) { nodes { commit {
        oid
        statusCheckRollup { state contexts(first: 100) { nodes {
          __typename
          ... on CheckRun { name status conclusion }
          ... on StatusContext { context state }
        } } }
      } } }
    }
  }
}";

/// The host, owner and name in an `origin` URL: https, ssh:// or
/// `git@host:owner/name`. None for anything else (a folder, say).
fn origin_repo(url: &str) -> Option<(String, String, String)> {
    let url = url.trim();
    let (place, path) = match url.split_once("://") {
        Some(("https" | "http" | "ssh" | "git", rest)) => rest.split_once('/')?,
        Some(_) => return None,
        None => url.split_once(':')?,
    };
    let host = place.rsplit('@').next()?.split(':').next()?;
    let path = path.trim_matches('/');
    let (owner, name) = path.strip_suffix(".git").unwrap_or(path).split_once('/')?;
    let plain = |s: &str| {
        !s.is_empty()
            && !s.starts_with('-')
            && s.chars()
                .all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))
    };
    [host, owner, name]
        .into_iter()
        .all(plain)
        .then(|| (host.to_lowercase(), owner.into(), name.into()))
}

/// The host an ssh alias from `~/.ssh/config` stands for (`github-work`);
/// as given when ssh doesn't know better.
fn real_host(host: String) -> String {
    if host == "github.com" {
        return host;
    }
    let known = std::process::Command::new("ssh")
        .args(["-G", &host])
        .stdin(std::process::Stdio::null())
        .output()
        .ok()
        .and_then(|o| {
            String::from_utf8_lossy(&o.stdout)
                .lines()
                .find_map(|l| l.strip_prefix("hostname ").map(|h| h.trim().to_lowercase()))
        })
        .filter(|h| !h.is_empty())
        .unwrap_or(host);
    match known.as_str() {
        "ssh.github.com" => "github.com".into(),
        _ => known,
    }
}

pub(super) fn project_repo(path: &Path) -> Result<(String, String, String), String> {
    let origin = crate::serve::clone::origin_of(path)
        .ok_or("this project has no origin remote, so there's no GitHub repo to look in")?;
    let (host, owner, name) =
        origin_repo(&origin).ok_or("this project's origin remote isn't a GitHub repo")?;
    let ssh = !origin.trim().starts_with("http");
    Ok((if ssh { real_host(host) } else { host }, owner, name))
}

/// Pull request `number` of the project's repo, as GitHub has it now: the
/// `repository` leadMerge.ts folds, or null when the repo has no such PR.
#[tauri::command]
pub async fn gh_repo_pr(path: PathBuf, number: u64) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (host, owner, name) = project_repo(&path)?;
        let url = format!("https://{host}/{owner}/{name}/pull/{number}");
        let vars = [("owner", owner.as_str()), ("repo", name.as_str())];
        match graphql(&path, &url, QUERY, &vars, &[("pr", number)]) {
            Ok(answer) => repository(&answer),
            Err(e) if no_such_pr(&e) => Ok(serde_json::Value::Null),
            Err(e) => Err(e),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

fn no_such_pr(error: &str) -> bool {
    error.contains("Could not resolve to a PullRequest")
}

/// The answer's `repository`. One that came with an error isn't trusted:
/// what's missing from it could be what would have stopped the merge.
pub(super) fn repository(answer: &serde_json::Value) -> Result<serde_json::Value, String> {
    if let Some(e) = answer.get("errors").filter(|e| !e.is_null()) {
        let said = e[0]["message"].as_str().unwrap_or("it gave an error");
        return Err(format!("GitHub couldn't say: {said}"));
    }
    match answer.pointer("/data/repository") {
        Some(r) if r.is_object() => Ok(r.clone()),
        _ => Err("GitHub couldn't find this project's repo".into()),
    }
}

/// A whole commit id. An empty or partial one would merge whatever is there.
fn commit_id(s: &str) -> bool {
    matches!(s.len(), 40 | 64) && s.bytes().all(|b| b.is_ascii_hexdigit())
}

/// What `gh` is asked to merge pull request `number` of `repo` with: only
/// at `head`, and never past the base branch's rules (no `--admin`) or later
/// (no `--auto`).
fn merge_args<'a>(repo: &'a str, number: &'a str, flag: &'a str, head: &'a str) -> [&'a str; 8] {
    [
        "pr",
        "merge",
        number,
        "-R",
        repo,
        flag,
        "--match-head-commit",
        head,
    ]
}

/// Merge pull request `number` of the project's repo the way the repo
/// allows, only while its branch on GitHub is still at `head`. Resolves
/// with the method used.
#[tauri::command]
pub async fn gh_repo_pr_merge(path: PathBuf, number: u64, head: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !commit_id(&head) {
            return Err("that isn't a whole commit id, so nothing was merged".into());
        }
        let (host, owner, name) = project_repo(&path)?;
        let repo = format!("{host}/{owner}/{name}");
        let flag = super::merge_method_of(&path, Some(&repo))?;
        gh(&path, &merge_args(&repo, &number.to_string(), flag, &head))?;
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
    fn the_projects_repo_is_read_from_each_kind_of_origin() {
        let shop = |host: &str| Some((host.to_string(), "acme".to_string(), "shop".to_string()));
        for url in [
            "https://github.com/acme/shop.git",
            "https://github.com/acme/shop/",
            "https://token@github.com/acme/shop",
            "git@github.com:acme/shop.git",
            "ssh://git@github.com/acme/shop.git",
            "ssh://git@GitHub.com:22/acme/shop",
        ] {
            assert_eq!(origin_repo(url), shop("github.com"), "{url}");
        }
        assert_eq!(
            origin_repo("github-work:acme/shop.git"),
            shop("github-work")
        );
        for url in [
            "",
            "/srv/git/shop.git",
            "file:///srv/git/shop.git",
            "https://github.com/shop",
            "https://github.com/acme/shop/extra",
            "git@github.com:acme/--repo=x",
            "-oProxyCommand=x:acme/shop",
            "git@github.com:ac me/shop",
        ] {
            assert_eq!(origin_repo(url), None, "{url}");
        }
    }

    #[test]
    fn an_answer_with_an_error_in_it_is_not_one_to_merge_on() {
        let repo = json!({"nameWithOwner": "acme/shop", "pullRequest": {"number": 1}});
        assert_eq!(
            repository(&json!({"data": {"repository": repo}})),
            Ok(repo.clone())
        );
        let partial = json!({"data": {"repository": repo}, "errors": [{"message": "timeout"}]});
        assert_eq!(
            repository(&partial),
            Err("GitHub couldn't say: timeout".into())
        );
        assert!(repository(&json!({"data": {"repository": null}})).is_err());
        assert!(no_such_pr(
            "gh: Could not resolve to a PullRequest with the number of 999."
        ));
        assert!(!no_such_pr(
            "gh: Could not resolve to a Repository with the name 'acme/shop'."
        ));
    }

    #[test]
    fn a_merge_names_the_repo_and_the_exact_commit() {
        let head = "a".repeat(40);
        assert_eq!(
            merge_args("github.com/acme/shop", "428", "--squash", &head).join(" "),
            format!("pr merge 428 -R github.com/acme/shop --squash --match-head-commit {head}")
        );
        assert!(commit_id(&head));
        for bad in ["", "abc1234", &"g".repeat(40), &"a".repeat(41), "--admin"] {
            assert!(!commit_id(bad), "{bad}");
        }
    }
}
