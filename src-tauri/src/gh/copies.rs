//! What the checkouts on no branch are copies of, so the app can say it in
//! words (copyName.ts): the pull request each commit belongs to, and whether
//! it's on the main branch. One question to GitHub for all of a project's,
//! however many there are; it only reads, and nothing is removed on its word
//! (landed.rs decides that).

use super::lead::{project_repo, repository};
use crate::git::{default_base, git};
use crate::test_merge::{self, Merge};
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

/// How many commits one question asks about.
const BATCH: usize = 50;

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct CopyPr {
    number: u64,
    /// open, merged or closed.
    state: String,
}

#[derive(Serialize, Debug, Default, PartialEq)]
pub struct CopyOf {
    pr: Option<CopyPr>,
    /// The main branch's name, when the commit is on it.
    main: Option<String>,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Copies {
    /// Whether GitHub answered: without it, no `pr` says nothing.
    asked: bool,
    commits: BTreeMap<String, CopyOf>,
}

/// A commit's pull requests, and whether each ends at that commit.
type Prs = Vec<(CopyPr, bool)>;

/// The one to call a commit by: one that ends there, then one still open,
/// then a merged one.
fn pick(prs: &Prs) -> Option<&(CopyPr, bool)> {
    let rank = |state: &str| match state {
        "open" => 0,
        "merged" => 1,
        _ => 2,
    };
    prs.iter()
        .min_by_key(|(pr, tip)| (!tip, rank(&pr.state), std::cmp::Reverse(pr.number)))
}

/// `on_main`, `sides` (of a merge that adds nothing of its own) and `ask`
/// (None for a commit GitHub doesn't have) are git and GitHub.
fn copies_of(
    commits: &[String],
    main: Option<&str>,
    on_main: impl Fn(&str) -> bool,
    sides: impl Fn(&str) -> Option<[String; 2]>,
    ask: impl Fn(&[String]) -> Result<BTreeMap<String, Prs>, String>,
) -> Copies {
    let mut out: BTreeMap<String, CopyOf> = BTreeMap::new();
    // Each commit, with the ones to look for it under.
    let mut look: Vec<(String, Vec<String>)> = Vec::new();
    for c in commits {
        let of = CopyOf {
            main: main.filter(|_| on_main(c)).map(Into::into),
            pr: None,
        };
        out.insert(c.clone(), of);
        look.push((c.clone(), vec![c.clone()]));
    }
    // A reviewer merges main into a pull request to try the two together, and
    // never pushes that: it's a copy of the side that isn't main.
    for _ in 0..test_merge::DEEP {
        let todo: BTreeSet<String> = look.iter().flat_map(|(_, at)| at.clone()).collect();
        if todo.is_empty() {
            break;
        }
        let Ok(known) = ask(&todo.into_iter().collect::<Vec<_>>()) else {
            out.values_mut().for_each(|of| of.pr = None);
            return Copies {
                asked: false,
                commits: out,
            };
        };
        let mut next = Vec::new();
        for (c, at) in look {
            let of = out.get_mut(&c).expect("put in above");
            let found: Prs = at
                .iter()
                .filter_map(|a| known.get(a))
                .flatten()
                .cloned()
                .collect();
            if let Some((pr, tip)) = pick(&found) {
                // The pull request that brought a commit to main isn't what a
                // copy of main is of.
                if *tip || of.main.is_none() {
                    of.pr = Some(pr.clone());
                }
                continue;
            }
            let unknown = at.iter().filter(|a| !known.contains_key(*a));
            let more: Vec<String> = unknown
                .filter_map(|a| sides(a))
                .flatten()
                .filter(|s| !on_main(s))
                .collect();
            // Two sides off main are two pieces of work: neither names it.
            if more.len() == 1 {
                next.push((c, more));
            }
        }
        look = next;
    }
    Copies {
        asked: true,
        commits: out,
    }
}

fn query(commits: &[String]) -> String {
    let each: String = commits
        .iter()
        .enumerate()
        .map(|(i, c)| format!("c{i}: object(expression: \"{c}\") {{ ...copy }}\n"))
        .collect();
    format!(
        "query($owner: String!, $repo: String!) {{
  repository(owner: $owner, name: $repo) {{ nameWithOwner {each} }}
}}
fragment copy on Commit {{ associatedPullRequests(first: 20) {{ nodes {{ number state headRefOid baseRepository {{ nameWithOwner }} }} }} }}"
    )
}

/// GitHub's answer to `query(commits)`, by commit.
fn fold(repo: &Value, commits: &[String]) -> BTreeMap<String, Prs> {
    let name = repo["nameWithOwner"].as_str();
    let mut out = BTreeMap::new();
    for (i, c) in commits.iter().enumerate() {
        let Some(nodes) = repo[format!("c{i}")]["associatedPullRequests"]["nodes"].as_array()
        else {
            continue;
        };
        let prs = nodes
            .iter()
            .filter(|p| p["baseRepository"]["nameWithOwner"].as_str() == name)
            .filter_map(|p| {
                let pr = CopyPr {
                    number: p["number"].as_u64()?,
                    state: p["state"].as_str()?.to_lowercase(),
                };
                let tip = p["headRefOid"].as_str().is_some_and(|h| h.starts_with(c));
                Some((pr, tip))
            })
            .collect();
        out.insert(c.clone(), prs);
    }
    out
}

/// A commit id, short or whole: it goes into the question as it is.
fn commit(s: &str) -> bool {
    (7..=64).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_hexdigit())
}

fn look(path: &Path, commits: Vec<String>) -> Copies {
    let commits: Vec<String> = commits.into_iter().filter(|c| commit(c)).collect();
    let base = default_base(path, "main");
    let on_main = |c: &str| {
        base.as_ref()
            .is_some_and(|(_, r)| git(path, &["merge-base", "--is-ancestor", c, r]).is_ok())
    };
    let sides = |c: &str| match test_merge::merge(path, c) {
        Ok(Merge::Plain(sides)) => Some(sides),
        _ => None,
    };
    let place = project_repo(path);
    let ask = |commits: &[String]| {
        let (host, owner, name) = place.clone()?;
        let mut all = BTreeMap::new();
        for some in commits.chunks(BATCH) {
            let url = format!("https://{host}/{owner}/{name}/pull/0");
            let vars = [("owner", owner.as_str()), ("repo", name.as_str())];
            let answer = super::review::graphql(path, &url, &query(some), &vars, &[])?;
            all.extend(fold(&repository(&answer)?, some));
        }
        Ok(all)
    };
    let main = base.as_ref().map(|(name, _)| name.as_str());
    copies_of(&commits, main, on_main, sides, ask)
}

/// What these commits of the project at `path` are copies of.
#[tauri::command]
pub async fn gh_copies(path: PathBuf, commits: Vec<String>) -> Result<Copies, String> {
    tauri::async_runtime::spawn_blocking(move || look(&path, commits))
        .await
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn of(pr: Option<(u64, &str)>, main: Option<&str>) -> CopyOf {
        CopyOf {
            pr: pr.map(|(number, state)| CopyPr {
                number,
                state: state.into(),
            }),
            main: main.map(Into::into),
        }
    }

    fn pr(number: u64, state: &str, tip: bool) -> (CopyPr, bool) {
        let state = state.into();
        (CopyPr { number, state }, tip)
    }

    /// `main` has m1; t1 merges p1 and m1, and was never pushed.
    fn ask_with(commits: &[&str], known: &[(&str, Prs)]) -> Copies {
        let commits: Vec<String> = commits.iter().map(|c| c.to_string()).collect();
        copies_of(
            &commits,
            Some("main"),
            |c| c == "m1",
            |c| match c {
                "t1" => Some(["p1".into(), "m1".into()]),
                "t2" => Some(["p1".into(), "p2".into()]),
                _ => None,
            },
            |asked| {
                Ok(known
                    .iter()
                    .filter(|(c, _)| asked.iter().any(|a| a == c))
                    .map(|(c, prs)| (c.to_string(), prs.clone()))
                    .collect())
            },
        )
    }

    #[test]
    fn a_commit_is_a_copy_of_its_pull_request_or_of_main_or_of_neither() {
        let got = ask_with(
            &["p1", "m1", "x1"],
            &[
                ("p1", vec![pr(596, "merged", true)]),
                ("m1", vec![pr(590, "merged", false)]),
                ("x1", vec![]),
            ],
        );
        assert!(got.asked);
        assert_eq!(got.commits["p1"], of(Some((596, "merged")), None));
        assert_eq!(got.commits["m1"], of(None, Some("main")));
        assert_eq!(got.commits["x1"], of(None, None));
    }

    #[test]
    fn a_pull_request_that_ends_at_the_commit_names_it_then_an_open_one() {
        let ends = vec![pr(7, "closed", true), pr(9, "open", false)];
        let inside = vec![pr(7, "merged", false), pr(5, "open", false)];
        let got = ask_with(&["a1", "b1"], &[("a1", ends), ("b1", inside)]);
        assert_eq!(got.commits["a1"], of(Some((7, "closed")), None));
        assert_eq!(got.commits["b1"], of(Some((5, "open")), None));
    }

    #[test]
    fn a_test_merge_never_pushed_is_a_copy_of_the_pull_request_in_it() {
        let got = ask_with(&["t1"], &[("p1", vec![pr(621, "open", true)])]);
        assert_eq!(got.commits["t1"], of(Some((621, "open")), None));
    }

    #[test]
    fn a_merge_of_two_pull_requests_is_a_copy_of_neither() {
        let known = [
            ("p1", vec![pr(621, "open", true)]),
            ("p2", vec![pr(7, "merged", true)]),
        ];
        assert_eq!(ask_with(&["t2"], &known).commits["t2"], of(None, None));
    }

    #[test]
    fn without_github_only_what_git_knows_is_said() {
        let commits = ["m1".to_string(), "p1".to_string()];
        let got = copies_of(
            &commits,
            Some("main"),
            |c| c == "m1",
            |_| None,
            |_| Err("no network".into()),
        );
        assert!(!got.asked);
        assert_eq!(got.commits["m1"], of(None, Some("main")));
        assert_eq!(got.commits["p1"], of(None, None));
    }

    #[test]
    fn one_answer_is_read_for_every_commit_it_was_asked_about() {
        let node = |n: u64, state: &str, head: &str, repo: &str| json!({"number": n, "state": state, "headRefOid": head, "baseRepository": {"nameWithOwner": repo}});
        let repo = json!({
            "nameWithOwner": "acme/shop",
            "c0": {"associatedPullRequests": {"nodes": [node(615, "MERGED", "00663e60bf", "acme/shop"), node(3, "OPEN", "00663e60bf", "other/shop")]}},
            "c1": null,
        });
        let asked = ["00663e6".to_string(), "6e20c94".to_string()];
        let got = fold(&repo, &asked);
        assert_eq!(got["00663e6"], vec![pr(615, "merged", true)]);
        assert!(!got.contains_key("6e20c94"));
        assert_eq!(query(&asked).matches("object(expression").count(), 2);
    }

    #[test]
    fn only_a_commit_id_goes_into_the_question() {
        assert!(commit("00663e6"));
        for bad in ["", "HEAD", "00663e", "00663e6\") { x }", "main~1"] {
            assert!(!commit(bad), "{bad}");
        }
        let asked = vec!["00663e6".into(), "00663e6\") { x }".into()];
        let got = look(Path::new("/nowhere-at-all"), asked);
        assert_eq!(got.commits.keys().collect::<Vec<_>>(), ["00663e6"]);
    }
}
