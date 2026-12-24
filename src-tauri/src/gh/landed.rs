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
  }
}
fragment pr on PullRequest { number state headRefOid baseRefName baseRepository { nameWithOwner } }";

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
    })
}

/// Whether comparing a commit with what might contain it says it does:
/// nothing of the commit's is missing there.
fn contains(status: &str) -> bool {
    matches!(status.trim(), "ahead" | "identical")
}

/// The facts about the commit checked out at `path`.
fn look(path: &Path) -> Result<Landed, String> {
    look_at(path, git(path, &["rev-parse", "HEAD"])?.trim())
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
/// landed yet: its work is still on its way. `which`: "its last commit".
fn landed_in(f: &Landed, head: &str, which: &str) -> Result<Vec<u64>, String> {
    if f.head != head {
        return Err("it has new commits since it was checked".into());
    }
    let commit = format!("{which} ({})", &head[..head.len().min(7)]);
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

/// `landed_in`, seeing past a merge that was never pushed and adds nothing of
/// its own, as a reviewer merges main into a pull request to try the two
/// together: nothing is lost with it once both sides have landed.
fn settled(
    f: &Landed,
    head: &str,
    which: &str,
    deep: usize,
    merge: &dyn Fn(&str) -> Result<Merge, String>,
    look: &dyn Fn(&str) -> Result<Landed, String>,
) -> Result<Vec<u64>, String> {
    let said = landed_in(f, head, which);
    let Err(why) = &said else { return said };
    if f.head != head || f.known || deep == 0 {
        return said;
    }
    match merge(head).map_err(|e| format!("couldn't ask git: {e}"))? {
        Merge::No => said,
        Merge::Own => Err(format!("{why}, and it's a merge with changes of its own")),
        Merge::Plain(sides) => {
            let mut prs = Vec::new();
            for side in &sides {
                let f = look(side).map_err(unasked)?;
                let which = "a commit merged there to try it";
                for n in settled(&f, side, which, deep - 1, merge, look)? {
                    if !prs.contains(&n) {
                        prs.push(n);
                    }
                }
            }
            Ok(prs)
        }
    }
}

fn unasked(e: String) -> String {
    format!("GitHub couldn't be asked: {e}")
}

fn settled_at(path: &Path, f: &Landed, head: &str) -> Result<Vec<u64>, String> {
    let merge = |c: &str| test_merge::merge(path, c);
    let look = |c: &str| look_at(path, c);
    settled(f, head, "its last commit", test_merge::DEEP, &merge, &look)
}

/// The merged pull requests that have `head`, the commit checked out at
/// `path`, or why it isn't known to have landed (autoclean/).
pub(crate) fn landed(path: &Path, head: &str) -> Result<Vec<u64>, String> {
    settled_at(path, &look(path).map_err(unasked)?, head)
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
            refusal: settled_at(&path, &facts, &facts.head).err(),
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
        };
        let ask = |f: Landed| landed_in(&f, "c123456789", "its last commit");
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
        assert!(landed_in(&facts(true, true, &[]), "c2", "its last commit").is_err());
    }

    #[test]
    fn a_comparison_that_fails_is_not_an_answer() {
        let object = json!({"oid": "c1", "associatedPullRequests": {"nodes": []}});
        let got = facts(&answer(object, vec![]), "c1", |_| Err("no network".into()));
        assert_eq!(got, Err("no network".into()));
        assert!(contains("ahead\n") && contains("identical"));
        assert!(!contains("behind") && !contains("diverged") && !contains(""));
    }

    /// GitHub, as the test below has it: `m1` and `m2` are unknown to it.
    fn github(c: &str) -> Result<Landed, String> {
        let pr = |number, state: &str| Pr {
            number,
            state: state.into(),
            holds: true,
            into_main: true,
        };
        let (known, in_main, prs) = match c {
            "main1" => (true, true, vec![]),
            "head12" => (true, false, vec![pr(12, "MERGED")]),
            "head13" => (true, false, vec![pr(13, "OPEN")]),
            "off" => return Err("no network".into()),
            _ => (false, false, vec![]),
        };
        Ok(Landed {
            head: c.into(),
            known,
            in_main,
            prs,
        })
    }

    #[test]
    fn a_merge_never_pushed_goes_by_what_it_merged() {
        let ask = |head: &str, made: &[(&str, Merge)]| {
            let merge = |c: &str| {
                let m = made.iter().find(|(m, _)| *m == c).map(|(_, m)| m);
                Ok(match m {
                    Some(Merge::Plain(p)) => Merge::Plain(p.clone()),
                    Some(Merge::Own) => Merge::Own,
                    _ => Merge::No,
                })
            };
            let f = github(head).unwrap();
            settled(&f, head, "its last commit", 8, &merge, &github)
        };
        let of = |a: &str, b: &str| Merge::Plain([a.into(), b.into()]);
        assert_eq!(ask("m1", &[("m1", of("head12", "main1"))]), Ok(vec![12]));
        assert_eq!(ask("m1", &[("m1", of("main1", "main1"))]), Ok(vec![]));
        // main merged in a second time.
        let twice = [("m2", of("m1", "main1")), ("m1", of("head12", "main1"))];
        assert_eq!(ask("m2", &twice), Ok(vec![12]));
        let no = |head, made: &[(&str, Merge)]| ask(head, made).unwrap_err();
        assert_eq!(no("m1", &[]), "its last commit (m1) isn't on GitHub");
        assert_eq!(
            no("m1", &[("m1", Merge::Own)]),
            "its last commit (m1) isn't on GitHub, and it's a merge with changes of its own"
        );
        assert_eq!(
            no("m1", &[("m1", of("head13", "main1"))]),
            "a commit merged there to try it (head13) is in #13, which is still open"
        );
        // Work of its own below the merge.
        assert_eq!(
            no("m1", &[("m1", of("mine", "main1"))]),
            "a commit merged there to try it (mine) isn't on GitHub"
        );
        let below = [("m2", of("m1", "main1")), ("m1", Merge::Own)];
        assert!(no("m2", &below).ends_with("a merge with changes of its own"));
        assert_eq!(
            no("m1", &[("m1", of("head12", "off"))]),
            "GitHub couldn't be asked: no network"
        );
    }
}
