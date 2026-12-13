//! What New task's From can start from (S89, startFrom.ts): origin's
//! branches as last fetched, with origin's default, and the repo's open pull
//! requests with their head branches. Reads only: nebula fetches and cuts the
//! worktree when the task starts.

use crate::gh::gh;
use crate::git::git;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// Branches listed at most, the most recently committed to first.
const MAX_BRANCHES: usize = 200;
/// Open pull requests listed at most, the newest first.
const MAX_PRS: &str = "50";
const PR_FIELDS: &str =
    "number,title,url,headRefName,isCrossRepository,headRepositoryOwner,isDraft";
const REMOTE: &str = "refs/remotes/origin/";

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OriginBranches {
    /// What `origin/HEAD` points at (`main`); None when it isn't set.
    pub default: Option<String>,
    pub branches: Vec<String>,
}

/// `git for-each-ref --format=%(refname)` under `refs/remotes/origin/` as
/// branch names: the prefix taken off, `HEAD` left out.
fn branch_names(out: &str) -> Vec<String> {
    out.lines()
        .filter_map(|l| l.trim().strip_prefix(REMOTE))
        .filter(|name| !name.is_empty() && *name != "HEAD")
        .take(MAX_BRANCHES)
        .map(str::to_string)
        .collect()
}

fn read_origin(repo: &Path) -> Result<OriginBranches, String> {
    let out = git(
        repo,
        &[
            "for-each-ref",
            "--sort=-committerdate",
            "--format=%(refname)",
            REMOTE,
        ],
    )?;
    let default = git(repo, &["symbolic-ref", "-q", "refs/remotes/origin/HEAD"])
        .ok()
        .and_then(|r| r.trim().strip_prefix(REMOTE).map(str::to_string))
        .filter(|b| !b.is_empty());
    Ok(OriginBranches {
        default,
        branches: branch_names(&out),
    })
}

/// Origin's branches in `repo`, as last fetched.
#[tauri::command]
pub async fn origin_branches(repo: PathBuf) -> Result<OriginBranches, String> {
    tauri::async_runtime::spawn_blocking(move || read_origin(&repo))
        .await
        .map_err(|e| e.to_string())?
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OpenPr {
    pub number: u64,
    pub title: String,
    pub url: String,
    /// The head branch's name in the repo it comes from.
    pub head: String,
    /// From a fork: its branch isn't on origin, and the thread's branch
    /// here is `<owner>/<head>` (startFrom.ts `prBranch`).
    pub fork: bool,
    pub owner: String,
    pub is_draft: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawPr {
    number: u64,
    #[serde(default)]
    title: String,
    #[serde(default)]
    url: String,
    #[serde(default)]
    head_ref_name: String,
    #[serde(default)]
    is_cross_repository: bool,
    #[serde(default)]
    head_repository_owner: Option<RawOwner>,
    #[serde(default)]
    is_draft: bool,
}

#[derive(Deserialize)]
struct RawOwner {
    #[serde(default)]
    login: String,
}

/// `gh pr list --json` as open pull requests; one without a head branch
/// (its fork deleted) has nothing to start on, so it's left out.
fn parse_prs(json: &str) -> Result<Vec<OpenPr>, String> {
    let raw: Vec<RawPr> = serde_json::from_str(json).map_err(|e| e.to_string())?;
    Ok(raw
        .into_iter()
        .filter(|r| !r.head_ref_name.trim().is_empty())
        .map(|r| OpenPr {
            number: r.number,
            title: r.title.trim().to_string(),
            url: r.url,
            head: r.head_ref_name.trim().to_string(),
            fork: r.is_cross_repository,
            owner: r.head_repository_owner.map(|o| o.login).unwrap_or_default(),
            is_draft: r.is_draft,
        })
        .collect())
}

/// The open pull requests of the repo `gh` sees from `path`.
#[tauri::command]
pub async fn gh_open_prs(path: PathBuf) -> Result<Vec<OpenPr>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let out = gh(
            &path,
            &[
                "pr", "list", "--state", "open", "--limit", MAX_PRS, "--json", PR_FIELDS,
            ],
        )?;
        parse_prs(&out)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    #[test]
    fn a_pr_list_reads_same_repo_and_fork_heads() {
        let json = r#"[
            {"number": 42, "title": " Fix the cart total ", "url": "https://github.com/acme/shop/pull/42", "headRefName": "fix-cart", "isCrossRepository": false, "headRepositoryOwner": {"login": "acme"}, "isDraft": false},
            {"number": 7, "title": "Dark mode", "url": "https://github.com/acme/shop/pull/7", "headRefName": "main", "isCrossRepository": true, "headRepositoryOwner": {"login": "givemeurhats"}, "isDraft": true},
            {"number": 3, "title": "Gone fork", "url": "https://github.com/acme/shop/pull/3", "headRefName": "", "isCrossRepository": true, "headRepositoryOwner": null}
        ]"#;
        assert_eq!(
            parse_prs(json).unwrap(),
            vec![
                OpenPr {
                    number: 42,
                    title: "Fix the cart total".into(),
                    url: "https://github.com/acme/shop/pull/42".into(),
                    head: "fix-cart".into(),
                    fork: false,
                    owner: "acme".into(),
                    is_draft: false,
                },
                OpenPr {
                    number: 7,
                    title: "Dark mode".into(),
                    url: "https://github.com/acme/shop/pull/7".into(),
                    head: "main".into(),
                    fork: true,
                    owner: "givemeurhats".into(),
                    is_draft: true,
                },
            ]
        );
        assert!(parse_prs("not json").is_err());
    }

    fn run(dir: &Path, args: &[&str]) {
        let ok = Command::new("git")
            .args(args)
            .current_dir(dir)
            .env("GIT_AUTHOR_NAME", "t")
            .env("GIT_AUTHOR_EMAIL", "t@t")
            .env("GIT_COMMITTER_NAME", "t")
            .env("GIT_COMMITTER_EMAIL", "t@t")
            .output()
            .unwrap()
            .status
            .success();
        assert!(ok, "git {args:?}");
    }

    #[test]
    fn origins_branches_and_default_are_read_from_a_clone() {
        let tmp = std::env::temp_dir().join(format!("observatory-start-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        let (origin, clone) = (tmp.join("origin"), tmp.join("clone"));
        std::fs::create_dir_all(&origin).unwrap();
        run(&origin, &["init", "-q", "-b", "main"]);
        run(&origin, &["commit", "-q", "--allow-empty", "-m", "one"]);
        run(&origin, &["branch", "release"]);
        run(&tmp, &["clone", "-q", origin.to_str().unwrap(), "clone"]);
        let read = read_origin(&clone).unwrap();
        assert_eq!(read.default.as_deref(), Some("main"));
        let mut names = read.branches.clone();
        names.sort();
        assert_eq!(names, ["main", "release"]);
        // A repo with no origin lists nothing, and has no default.
        assert_eq!(
            read_origin(&origin).unwrap(),
            OriginBranches {
                default: None,
                branches: vec![]
            }
        );
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn branch_names_leave_out_head_and_other_remotes() {
        let out = "refs/remotes/origin/HEAD\nrefs/remotes/origin/main\nrefs/remotes/origin/feat/x\nrefs/remotes/upstream/main\n";
        assert_eq!(branch_names(out), ["main", "feat/x"]);
    }
}
