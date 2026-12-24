//! Whether the work in a checkout has landed: the commit it's
//! at, held against the default branch and the pull requests that have it,
//! on GitHub. The one place that's decided, for a machine's clean up
//! (autoclean/) and for a lead's REMOVE when the app's own record doesn't say;
//! it only reads.

use super::gh;
use super::lead::project_repo;
use super::review::graphql;
use crate::git::git;
use crate::test_merge::{self, Merge};
use serde::Serialize;
use std::path::{Path, PathBuf};

const QUERY: &str =
    "query($owner: String!, $repo: String!, $oid: GitObjectID!, $branch: String!) {
  repository(owner: $owner, name: $repo) {
    nameWithOwner
    defaultBranchRef { name }
    object(oid: $oid) { ... on Commit { oid associatedPullRequests(first: 20) { nodes { ...pr } } } }
    pullRequests(headRefName: $branch, first: 10, orderBy: { field: CREATED_AT, direction: DESC }) { nodes { ...pr } }
    parent { pullRequests(headRefName: $branch, states: OPEN, first: 20) { nodes { ...pr } } }
  }
}
fragment pr on PullRequest { number state headRefOid baseRefName baseRepository { nameWithOwner } headRepository { nameWithOwner } }";

#[derive(Debug, PartialEq)]
pub struct Pr {
    number: u64,
    state: String,
    /// Its final head has the commit.
    holds: bool,
    /// It's into the default branch, not stacked on another's.
    into_main: bool,
}

#[derive(Debug, PartialEq)]
pub struct Landed {
    head: String,
    known: bool,
    in_main: bool,
    prs: Vec<Pr>,
    /// An open pull request from here into another repo, a fork's into the
    /// one it's of: "#5 in acme/shop".
    elsewhere: Option<String>,
}

/// The first open pull request from the repo `name` into another.
fn open_elsewhere(repo: &serde_json::Value, name: &str) -> Option<String> {
    [
        &repo["object"]["associatedPullRequests"],
        &repo["parent"]["pullRequests"],
    ]
    .into_iter()
    .filter_map(|l| l["nodes"].as_array())
    .flatten()
    .find_map(|pr| {
        let base = pr["baseRepository"]["nameWithOwner"].as_str()?;
        let ours = pr["headRepository"]["nameWithOwner"].as_str() == Some(name);
        let open = pr["state"].as_str() == Some("OPEN");
        (ours && open && base != name).then(|| format!("#{} in {base}", pr["number"]))
    })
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
    let main = repo["defaultBranchRef"]["name"].as_str();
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
            into_main: main.is_some() && pr["baseRefName"].as_str() == main,
        });
    }
    let landed = prs
        .iter()
        .any(|p| p.holds && p.into_main && p.state == "MERGED");
    let in_main = match main {
        Some(main) if known && !landed => has(main)?,
        _ => false,
    };
    Ok(Landed {
        head: head.into(),
        known,
        in_main,
        prs,
        elsewhere: open_elsewhere(repo, name),
    })
}

/// Whether comparing a commit with what might contain it says it does:
/// nothing of the commit's is missing there.
fn contains(status: &str) -> bool {
    matches!(status.trim(), "ahead" | "identical")
}

/// The facts about the commit checked out at `path`.
fn look(path: &Path) -> Result<Landed, String> {
    let head = git(path, &["rev-parse", "HEAD"])?;
    let merge = |c: &str| test_merge::merge(path, c);
    let look = |c: &str| look_at(path, c);
    past_merges(look(head.trim())?, test_merge::DEEP, &merge, &look)
}

/// The same facts, but for a merge that was never pushed and adds nothing of
/// its own, as a reviewer merges main into a pull request to try the two
/// together: it has landed when both sides have, and else it's where the side
/// that hasn't is.
fn past_merges(
    mut f: Landed,
    deep: usize,
    merge: &dyn Fn(&str) -> Result<Merge, String>,
    look: &dyn Fn(&str) -> Result<Landed, String>,
) -> Result<Landed, String> {
    if f.known || deep == 0 {
        return Ok(f);
    }
    // One git can't make again is taken to have work of its own.
    let Ok(Merge::Plain(sides)) = merge(&f.head) else {
        return Ok(f);
    };
    let mut prs: Vec<Pr> = Vec::new();
    for side in &sides {
        let s = past_merges(look(side)?, deep - 1, merge, look)?;
        let merged = landed_in(&s, side);
        f.elsewhere = f.elsewhere.or(s.elsewhere);
        let Ok(merged) = merged else {
            (f.known, f.in_main, f.prs) = (s.known, false, s.prs);
            return Ok(f);
        };
        for p in s.prs {
            // An open one keeps it from the rules that go by age.
            let counts = merged.contains(&p.number) || p.state == "OPEN";
            if counts && prs.iter().all(|q| q.number != p.number) {
                prs.push(p);
            }
        }
    }
    let in_main = prs.iter().all(|p| p.state != "MERGED");
    (f.known, f.in_main, f.prs) = (true, in_main, prs);
    Ok(f)
}

fn look_at(path: &Path, head: &str) -> Result<Landed, String> {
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
            ("oid", head),
            ("branch", branch.trim()),
        ],
        &[],
    )?;
    facts(&super::lead::repository(&answer)?, head, |to| {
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

/// Why the commit isn't known to have landed, or the merged pull requests that have it: none when the
/// default branch does without one. One merged into another branch hasn't
/// landed yet: its work is still on its way.
fn landed_in(f: &Landed, head: &str) -> Result<Vec<u64>, String> {
    if f.head != head {
        return Err("it has new commits since it was checked".into());
    }
    let commit = format!("its last commit ({})", &head[..head.len().min(7)]);
    if !f.known {
        return Err(format!("{commit} isn't on GitHub"));
    }
    let merged: Vec<u64> = f
        .prs
        .iter()
        .filter(|p| p.holds && p.into_main && p.state == "MERGED")
        .map(|p| p.number)
        .collect();
    if f.in_main || !merged.is_empty() {
        return Ok(merged);
    }
    let held = f.prs.iter().find(|p| p.holds);
    Err(match held {
        Some(p) if p.state == "OPEN" => {
            format!("{commit} is in #{}, which is still open", p.number)
        }
        Some(p) if p.state == "MERGED" => {
            format!(
                "{commit} is in #{}, which merged into a branch that isn't main",
                p.number
            )
        }
        Some(p) => format!(
            "{commit} is in #{}, which was closed without merging",
            p.number
        ),
        None => match f.prs.iter().find(|p| p.state == "MERGED") {
            Some(p) => format!("{commit} isn't in what #{} merged", p.number),
            None => format!("{commit} isn't in main or in a merged pull request"),
        },
    })
}

/// Where a commit's work is, for a machine's clean up (autoclean/).
#[derive(Clone, Debug, PartialEq)]
pub struct Fate {
    /// The merged pull requests that have it in main (none when main does
    /// without one), or why it isn't known to have landed.
    pub landed: Result<Vec<u64>, String>,
    /// The commit or its branch has an open pull request, in words.
    pub open: Option<String>,
}

fn fate_in(f: &Landed, head: &str) -> Result<Fate, String> {
    let landed = landed_in(f, head);
    if f.head != head {
        // About another commit: no answer to what was asked.
        return landed.map(|_| Fate {
            landed: Ok(vec![]),
            open: None,
        });
    }
    let own = f.prs.iter().find(|p| p.state == "OPEN");
    let open = own.map(|p| format!("#{}", p.number));
    Ok(Fate {
        landed,
        open: open
            .or_else(|| f.elsewhere.clone())
            .map(|pr| format!("its branch has {pr} open")),
    })
}

/// Where the work at `head`, the commit checked out at `path`, is by GitHub;
/// an error when GitHub can't say.
pub(crate) fn fate(path: &Path, head: &str) -> Result<Fate, String> {
    let facts = look(path).map_err(|e| format!("GitHub couldn't be asked: {e}"))?;
    fate_in(&facts, head)
}

/// What a lead's REMOVE hears.
#[derive(Serialize, Debug)]
pub struct Answer {
    head: String,
    /// Why its work isn't known to have landed; null when it has.
    refusal: Option<String>,
}

/// Whether the commit checked out at `path` has landed, by GitHub.
#[tauri::command]
pub async fn gh_worktree_landed(path: PathBuf) -> Result<Answer, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let facts = look(&path)?;
        Ok(Answer {
            refusal: landed_in(&facts, &facts.head).err(),
            head: facts.head,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn pr(number: u64, state: &str, head: &str, repo: &str) -> serde_json::Value {
        json!({"number": number, "state": state, "headRefOid": head, "baseRefName": "main", "baseRepository": {"nameWithOwner": repo}})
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
                into_main: true,
            }]
        };
        assert_eq!(
            got,
            Ok(Landed {
                head: "c1".into(),
                known: true,
                in_main: false,
                prs: held(true),
                elsewhere: None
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
                prs: held(false),
                elsewhere: None
            })
        );
    }

    #[test]
    fn a_forks_open_pr_into_the_repo_its_of_counts_and_another_forks_doesnt() {
        let up = |number, state: &str, from: &str| {
            let mut p = pr(number, state, "c1", "acme/shop");
            p["headRepository"] = json!({ "nameWithOwner": from });
            p
        };
        let mut repo = answer(json!({"oid": "c1"}), vec![]);
        repo["nameWithOwner"] = json!("me/shop");
        let mut ask = |prs: Vec<serde_json::Value>| {
            repo["parent"] = json!({"pullRequests": {"nodes": prs}});
            let f = facts(&repo, "c1", |_| Ok(false)).unwrap();
            fate_in(&f, "c1").unwrap().open
        };
        assert_eq!(
            ask(vec![up(4, "OPEN", "you/shop"), up(5, "OPEN", "me/shop")]).unwrap(),
            "its branch has #5 in acme/shop open"
        );
        assert_eq!(ask(vec![up(4, "OPEN", "you/shop")]), None);
        assert_eq!(ask(vec![up(5, "MERGED", "me/shop")]), None);
    }

    #[test]
    fn a_commit_github_never_got_is_held_by_nothing() {
        let by_name = vec![pr(12, "MERGED", "c9", "acme/shop")];
        let got = facts(&answer(json!(null), by_name), "c1", |_| Ok(true)).unwrap();
        assert!(!got.known && !got.in_main && !got.prs[0].holds);
    }

    #[test]
    fn only_a_commit_main_or_a_merged_pr_has_counts_as_landed() {
        let facts = |known, in_main, prs: &[(u64, &str, bool)]| Landed {
            head: "c123456789".into(),
            known,
            in_main,
            prs: prs
                .iter()
                .map(|&(number, state, holds)| Pr {
                    number,
                    state: state.into(),
                    holds,
                    into_main: number != 14,
                })
                .collect(),
            elsewhere: None,
        };
        let ask = |f: Landed| landed_in(&f, "c123456789");
        assert_eq!(
            ask(facts(true, false, &[(12, "MERGED", true)])),
            Ok(vec![12])
        );
        assert_eq!(ask(facts(true, true, &[])), Ok(vec![]));
        let no = |f| ask(f).unwrap_err();
        assert_eq!(
            no(facts(false, true, &[(12, "MERGED", true)])),
            "its last commit (c123456) isn't on GitHub"
        );
        assert_eq!(
            no(facts(true, false, &[(12, "MERGED", false)])),
            "its last commit (c123456) isn't in what #12 merged"
        );
        assert_eq!(
            no(facts(true, false, &[(13, "OPEN", true)])),
            "its last commit (c123456) is in #13, which is still open"
        );
        assert_eq!(
            no(facts(true, false, &[(13, "CLOSED", true)])),
            "its last commit (c123456) is in #13, which was closed without merging"
        );
        // Stacked on another branch: only main having it counts.
        assert_eq!(
            no(facts(true, false, &[(14, "MERGED", true)])),
            "its last commit (c123456) is in #14, which merged into a branch that isn't main"
        );
        assert_eq!(ask(facts(true, true, &[(14, "MERGED", true)])), Ok(vec![]));
        assert!(landed_in(&facts(true, true, &[]), "c2").is_err());

        // An open one is said whether or not it has the commit, or main does;
        // an answer about another commit is none.
        let open = |f: Landed| fate_in(&f, "c123456789").unwrap().open;
        assert_eq!(open(facts(true, false, &[(12, "MERGED", true)])), None);
        for (holds, in_main) in [(true, false), (false, false), (false, true)] {
            let f = facts(true, in_main, &[(9, "CLOSED", true), (13, "OPEN", holds)]);
            assert_eq!(open(f).unwrap(), "its branch has #13 open");
        }
        assert_eq!(open(facts(true, false, &[(13, "CLOSED", true)])), None);
        assert!(fate_in(&facts(true, true, &[]), "c2").is_err());
    }

    #[test]
    fn a_comparison_that_fails_is_not_an_answer() {
        let object = json!({"oid": "c1", "associatedPullRequests": {"nodes": []}});
        let got = facts(&answer(object, vec![]), "c1", |_| Err("no network".into()));
        assert_eq!(got, Err("no network".into()));
        assert!(contains("ahead\n") && contains("identical"));
        assert!(!contains("behind") && !contains("diverged") && !contains(""));
    }

    /// GitHub, as the test below has it: `m1`, `m2` and `mine` were never pushed.
    fn github(c: &str) -> Result<Landed, String> {
        let prs = match c {
            "main1" => vec![],
            "head12" => vec![pr(12, "MERGED", c, "acme/shop")],
            "head13" => vec![pr(13, "OPEN", c, "acme/shop")],
            "head14" => vec![
                pr(14, "MERGED", c, "acme/shop"),
                pr(15, "OPEN", "c9", "acme/shop"),
            ],
            "off" => return Err("no network".into()),
            _ => return facts(&answer(json!(null), vec![]), c, |_| Ok(false)),
        };
        let object = json!({"oid": c, "associatedPullRequests": {"nodes": prs}});
        facts(&answer(object, vec![]), c, |_| Ok(c == "main1"))
    }

    #[test]
    fn a_merge_never_pushed_goes_by_what_it_merged() {
        let ask = |head: &str, made: &[(&str, Option<[&str; 2]>)]| {
            let merge = |c: &str| {
                Ok(match made.iter().find(|(m, _)| *m == c) {
                    Some((_, Some(p))) => Merge::Plain(p.map(String::from)),
                    Some((_, None)) => Merge::Own,
                    None => Merge::No,
                })
            };
            landed_in(&past_merges(github(head)?, 8, &merge, &github)?, head)
        };
        let one = |a, b| ask("m1", &[("m1", Some([a, b]))]);
        assert_eq!(one("head12", "main1"), Ok(vec![12]));
        assert_eq!(one("main1", "main1"), Ok(vec![]));
        // main merged in a second time.
        let first = ("m1", Some(["head12", "main1"]));
        let twice = ("m2", Some(["m1", "main1"]));
        assert_eq!(ask("m2", &[twice, first]), Ok(vec![12]));
        // Work of its own in the merge, in the one before, or in a side of it.
        let unpushed = |c: &str| Err(format!("its last commit ({c}) isn't on GitHub"));
        assert_eq!(ask("m1", &[]), unpushed("m1"));
        assert_eq!(ask("m1", &[("m1", None)]), unpushed("m1"));
        assert_eq!(ask("m2", &[twice, ("m1", None)]), unpushed("m2"));
        assert_eq!(one("mine", "main1"), unpushed("m1"));
        assert_eq!(one("head12", "mine"), unpushed("m1"));
        assert_eq!(
            one("head13", "main1").unwrap_err(),
            "its last commit (m1) is in #13, which is still open"
        );
        assert_eq!(one("head12", "off"), Err("no network".into()));
    }

    #[test]
    fn a_merge_never_pushed_keeps_the_open_pr_of_what_it_merged() {
        let ask = |side: &str| {
            let merge = |c: &str| {
                Ok(match c {
                    "m1" => Merge::Plain([side.into(), "main1".into()]),
                    _ => Merge::No,
                })
            };
            let f = past_merges(github("m1").unwrap(), 8, &merge, &github).unwrap();
            fate_in(&f, "m1").unwrap()
        };
        let both = ask("head14");
        assert_eq!(both.landed, Ok(vec![14]));
        assert_eq!(both.open.unwrap(), "its branch has #15 open");
        assert_eq!(ask("head12").open, None);
        assert_eq!(ask("main1").landed, Ok(vec![]));
    }
}
