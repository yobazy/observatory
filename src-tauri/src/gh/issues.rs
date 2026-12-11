//! Issues and pull requests to start a task from (New task, issues.ts):
//! found by number, by link or by search, then read in full with their last
//! few comments. Through `gh` in the project's checkout, so it's the repo
//! `gh` would open a pull request against.

use super::gh;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// Results shown at most for a search.
const SEARCH_LIMIT: usize = 8;
/// Comments carried into the task: the last few say where things stand.
const LAST_COMMENTS: usize = 3;
const LIST_FIELDS: &str = "number,title,url,state,updatedAt";
const PR_LIST_FIELDS: &str = "number,title,url,state,updatedAt,isDraft";
const VIEW_FIELDS: &str = "number,title,url,state,updatedAt,body,comments";
const PR_VIEW_FIELDS: &str = "number,title,url,state,updatedAt,isDraft,body,comments,headRefName";

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ItemKind {
    Issue,
    Pr,
}

/// What New task asks for (issues.ts `parseIssueQuery`).
#[derive(Deserialize, Debug)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Find {
    /// `#123`: an issue or a pull request of this repo.
    Number { number: u64 },
    /// A pasted link: that item, in whichever repo it names.
    Link { url: String, item: ItemKind },
    /// Open issues and pull requests matching the words; with none, the latest.
    Search { text: String },
}

#[derive(Serialize, Debug, PartialEq, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GhItem {
    pub kind: ItemKind,
    pub number: u64,
    pub title: String,
    pub url: String,
    /// "OPEN", "CLOSED" or "MERGED", as gh says it.
    pub state: String,
    pub is_draft: bool,
    pub updated_at: String,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GhComment {
    pub author: String,
    pub body: String,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GhItemDetail {
    #[serde(flatten)]
    pub item: GhItem,
    pub body: String,
    /// The last few, oldest first.
    pub comments: Vec<GhComment>,
    /// How many there are in all.
    pub comment_count: usize,
}

/// One item as `gh issue|pr list|view --json` gives it.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Raw {
    number: u64,
    #[serde(default)]
    title: String,
    #[serde(default)]
    url: String,
    #[serde(default)]
    state: String,
    #[serde(default)]
    is_draft: bool,
    #[serde(default)]
    updated_at: String,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    comments: Vec<RawComment>,
}

#[derive(Deserialize)]
struct RawComment {
    #[serde(default)]
    author: Option<RawAuthor>,
    #[serde(default)]
    body: String,
}

#[derive(Deserialize)]
struct RawAuthor {
    #[serde(default)]
    login: String,
}

impl Raw {
    /// Of `kind`, unless its link says it's a pull request: `gh issue view`
    /// may answer for a pull request's number too.
    fn item(&self, kind: ItemKind) -> GhItem {
        GhItem {
            kind: if self.url.contains("/pull/") {
                ItemKind::Pr
            } else {
                kind
            },
            number: self.number,
            title: self.title.trim().to_string(),
            url: self.url.clone(),
            state: self.state.clone(),
            is_draft: self.is_draft,
            updated_at: self.updated_at.clone(),
        }
    }
}

/// A `gh … list --json` answer as items of `kind`.
fn parse_list(json: &str, kind: ItemKind) -> Result<Vec<GhItem>, String> {
    let raw: Vec<Raw> = serde_json::from_str(json).map_err(|e| e.to_string())?;
    Ok(raw.iter().map(|r| r.item(kind)).collect())
}

/// A `gh … view --json` answer: the item, its body and its last comments.
fn parse_detail(json: &str, kind: ItemKind) -> Result<GhItemDetail, String> {
    let raw: Raw = serde_json::from_str(json).map_err(|e| e.to_string())?;
    let count = raw.comments.len();
    let comments = raw.comments[count.saturating_sub(LAST_COMMENTS)..]
        .iter()
        .filter(|c| !c.body.trim().is_empty())
        .map(|c| GhComment {
            author: c
                .author
                .as_ref()
                .map(|a| a.login.clone())
                .filter(|l| !l.is_empty())
                .unwrap_or_else(|| "someone".into()),
            body: c.body.trim().to_string(),
        })
        .collect();
    Ok(GhItemDetail {
        item: raw.item(kind),
        body: raw.body.as_deref().unwrap_or_default().trim().to_string(),
        comments,
        comment_count: count,
    })
}

/// Issues and pull requests together, the most recently touched first.
fn merge_results(mut a: Vec<GhItem>, b: Vec<GhItem>, limit: usize) -> Vec<GhItem> {
    a.extend(b);
    // ISO 8601 times in one zone sort as text.
    a.sort_by(|x, y| y.updated_at.cmp(&x.updated_at));
    a.truncate(limit);
    a
}

const fn noun(kind: ItemKind) -> &'static str {
    match kind {
        ItemKind::Issue => "issue",
        ItemKind::Pr => "pr",
    }
}

const fn view_fields(kind: ItemKind) -> &'static str {
    match kind {
        ItemKind::Issue => VIEW_FIELDS,
        ItemKind::Pr => PR_VIEW_FIELDS,
    }
}

/// A number or a link, never something gh would read as a flag.
fn viewable(which: &str) -> bool {
    which.starts_with("https://")
        || which.starts_with("http://")
        || (!which.is_empty() && which.bytes().all(|b| b.is_ascii_digit()))
}

fn view(dir: &Path, kind: ItemKind, which: &str) -> Result<GhItemDetail, String> {
    if !viewable(which) {
        return Err(format!("Not an issue or pull request: {which}"));
    }
    let out = gh(
        dir,
        &[noun(kind), "view", which, "--json", view_fields(kind)],
    )?;
    parse_detail(&out, kind)
}

/// `#n` is an issue or a pull request, and gh's `issue view` won't say
/// which without failing: ask as an issue, then as a pull request.
fn view_number(dir: &Path, number: u64) -> Result<GhItemDetail, String> {
    let n = number.to_string();
    view(dir, ItemKind::Issue, &n).or_else(|issue_err| {
        view(dir, ItemKind::Pr, &n).map_err(|_| {
            if issue_err.contains("Could not resolve") {
                format!("No issue or pull request #{number} here")
            } else {
                issue_err
            }
        })
    })
}

/// What to search GitHub for: the words, or with none, the latest touched.
fn search_terms(text: &str) -> &str {
    match text.trim() {
        "" => "sort:updated-desc",
        t => t,
    }
}

fn search(dir: &Path, text: &str) -> Result<Vec<GhItem>, String> {
    let limit = SEARCH_LIMIT.to_string();
    let text = search_terms(text);
    let list = |kind: ItemKind, fields: &str| {
        gh(
            dir,
            &[
                noun(kind),
                "list",
                "--search",
                text,
                "--state",
                "open",
                "--limit",
                &limit,
                "--json",
                fields,
            ],
        )
        .and_then(|out| parse_list(&out, kind))
    };
    let (issues, prs) = std::thread::scope(|s| {
        let issues = s.spawn(|| list(ItemKind::Issue, LIST_FIELDS));
        let prs = list(ItemKind::Pr, PR_LIST_FIELDS);
        (
            issues.join().unwrap_or_else(|_| Err("gh stopped".into())),
            prs,
        )
    });
    match (issues, prs) {
        (Err(e), Err(_)) => Err(e),
        (issues, prs) => Ok(merge_results(
            issues.unwrap_or_default(),
            prs.unwrap_or_default(),
            SEARCH_LIMIT,
        )),
    }
}

fn find(dir: &Path, query: Find) -> Result<Vec<GhItem>, String> {
    match query {
        Find::Number { number } => view_number(dir, number).map(|d| vec![d.item]),
        Find::Link { url, item } => view(dir, item, &url).map(|d| vec![d.item]),
        Find::Search { text } => search(dir, &text),
    }
}

/// Issues and pull requests for New task's list, looked up from `path`.
#[tauri::command]
pub async fn gh_issue_find(path: PathBuf, query: Find) -> Result<Vec<GhItem>, String> {
    tauri::async_runtime::spawn_blocking(move || find(&path, query))
        .await
        .map_err(|e| e.to_string())?
}

/// The one picked: its text and last few comments, to fill the task with.
#[tauri::command]
pub async fn gh_issue_detail(
    path: PathBuf,
    url: String,
    kind: ItemKind,
) -> Result<GhItemDetail, String> {
    tauri::async_runtime::spawn_blocking(move || view(&path, kind, &url))
        .await
        .map_err(|e| e.to_string())?
}

/// The `owner/repo` gh opens pull requests against from `path`, so a PR's
/// "Closes #n" can say `#n` for its own issues. None when gh can't say.
#[tauri::command]
pub async fn gh_repo_slug(path: PathBuf) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || {
        gh(&path, &["repo", "view", "--json", "nameWithOwner"])
            .ok()
            .and_then(|out| repo_slug(&out))
    })
    .await
    .ok()
    .flatten()
}

fn repo_slug(json: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(json).ok()?;
    v["nameWithOwner"]
        .as_str()
        .filter(|s| s.contains('/'))
        .map(str::to_string)
}

#[cfg(test)]
mod tests {
    use super::*;

    const ISSUE_LIST: &str = r#"[
        {"number": 12, "title": " Login button does nothing on Safari ", "url": "https://github.com/acme/shop/issues/12", "state": "OPEN", "updatedAt": "2026-03-02T10:00:00Z"},
        {"number": 9, "title": "Cart total rounds wrong", "url": "https://github.com/acme/shop/issues/9", "state": "OPEN", "updatedAt": "2026-03-04T08:30:00Z"}
    ]"#;
    const PR_LIST: &str = r#"[
        {"number": 14, "title": "Fix the cart total", "url": "https://github.com/acme/shop/pull/14", "state": "OPEN", "isDraft": true, "updatedAt": "2026-03-03T12:00:00Z"}
    ]"#;

    #[test]
    fn a_list_reads_each_item_with_its_kind() {
        let issues = parse_list(ISSUE_LIST, ItemKind::Issue).unwrap();
        assert_eq!(issues.len(), 2);
        assert_eq!(
            issues[0],
            GhItem {
                kind: ItemKind::Issue,
                number: 12,
                title: "Login button does nothing on Safari".into(),
                url: "https://github.com/acme/shop/issues/12".into(),
                state: "OPEN".into(),
                is_draft: false,
                updated_at: "2026-03-02T10:00:00Z".into(),
            }
        );
        let prs = parse_list(PR_LIST, ItemKind::Pr).unwrap();
        assert_eq!((prs[0].kind, prs[0].is_draft), (ItemKind::Pr, true));
        assert!(parse_list("[]", ItemKind::Issue).unwrap().is_empty());
        assert!(parse_list("gh: not logged in", ItemKind::Issue).is_err());
    }

    #[test]
    fn search_results_mix_issues_and_prs_newest_first() {
        let issues = parse_list(ISSUE_LIST, ItemKind::Issue).unwrap();
        let prs = parse_list(PR_LIST, ItemKind::Pr).unwrap();
        let numbers: Vec<u64> = merge_results(issues.clone(), prs.clone(), 8)
            .iter()
            .map(|i| i.number)
            .collect();
        assert_eq!(numbers, vec![9, 14, 12]);
        let capped: Vec<u64> = merge_results(issues, prs, 2)
            .iter()
            .map(|i| i.number)
            .collect();
        assert_eq!(capped, vec![9, 14]);
    }

    #[test]
    fn a_view_keeps_the_body_and_only_the_last_few_comments() {
        let json = r#"{
            "number": 12, "title": "Login button does nothing on Safari",
            "url": "https://github.com/acme/shop/issues/12", "state": "OPEN", "updatedAt": "2026-03-02T10:00:00Z",
            "body": "  Steps: open the login page in Safari 17 and press Log in.\n\nNothing happens.  ",
            "comments": [
                {"author": {"login": "ana"}, "body": "Same on iOS.", "createdAt": "2026-03-01T09:00:00Z"},
                {"author": {"login": "ben"}, "body": "Started after the form refactor.", "createdAt": "2026-03-01T10:00:00Z"},
                {"author": {"login": "ana"}, "body": "   ", "createdAt": "2026-03-01T11:00:00Z"},
                {"author": null, "body": "Bump", "createdAt": "2026-03-02T10:00:00Z"}
            ]
        }"#;
        let d = parse_detail(json, ItemKind::Issue).unwrap();
        assert_eq!(d.item.number, 12);
        assert_eq!(
            d.body,
            "Steps: open the login page in Safari 17 and press Log in.\n\nNothing happens."
        );
        assert_eq!(d.comment_count, 4);
        assert_eq!(
            d.comments,
            vec![
                GhComment {
                    author: "ben".into(),
                    body: "Started after the form refactor.".into()
                },
                GhComment {
                    author: "someone".into(),
                    body: "Bump".into()
                },
            ]
        );
    }

    #[test]
    fn a_view_without_body_or_comments_still_reads() {
        let d = parse_detail(
            r#"{"number": 14, "title": "Fix the cart total", "url": "https://github.com/acme/shop/pull/14", "state": "MERGED", "body": null}"#,
            ItemKind::Pr,
        )
        .unwrap();
        assert_eq!(
            (d.item.kind, d.item.state.as_str(), d.body.as_str()),
            (ItemKind::Pr, "MERGED", "")
        );
        assert!(d.comments.is_empty());
        assert_eq!(d.comment_count, 0);
    }

    #[test]
    fn a_pull_request_found_by_issue_view_is_still_a_pull_request() {
        let d = parse_detail(
            r#"{"number": 14, "title": "Fix the cart total", "url": "https://github.com/acme/shop/pull/14", "state": "OPEN"}"#,
            ItemKind::Issue,
        )
        .unwrap();
        assert_eq!(d.item.kind, ItemKind::Pr);
    }

    #[test]
    fn what_new_task_asks_for_is_read_by_its_kind() {
        let f: Find = serde_json::from_str(r#"{"kind": "number", "number": 12}"#).unwrap();
        assert!(matches!(f, Find::Number { number: 12 }));
        let f: Find = serde_json::from_str(
            r#"{"kind": "link", "url": "https://github.com/acme/shop/pull/14", "item": "pr"}"#,
        )
        .unwrap();
        assert!(matches!(
            f,
            Find::Link {
                item: ItemKind::Pr,
                ..
            }
        ));
        let f: Find = serde_json::from_str(r#"{"kind": "search", "text": "login"}"#).unwrap();
        assert!(matches!(f, Find::Search { .. }));
    }

    #[test]
    fn only_a_number_or_a_link_is_looked_up() {
        assert!(viewable("12"));
        assert!(viewable("https://github.com/acme/shop/issues/12"));
        assert!(!viewable("--web"));
        assert!(!viewable(""));
        assert!(!viewable("12 --web"));
        // Refused before gh runs: the path doesn't exist.
        let err = view(Path::new("/nonexistent"), ItemKind::Issue, "--web").unwrap_err();
        assert_eq!(err, "Not an issue or pull request: --web");
    }

    #[test]
    fn a_search_without_words_lists_the_latest() {
        assert_eq!(search_terms("  "), "sort:updated-desc");
        assert_eq!(search_terms(" login safari "), "login safari");
    }

    #[test]
    fn the_repo_slug_is_read_from_ghs_answer() {
        assert_eq!(
            repo_slug(r#"{"nameWithOwner": "acme/shop"}"#).as_deref(),
            Some("acme/shop")
        );
        assert_eq!(repo_slug(r#"{"nameWithOwner": ""}"#), None);
        assert_eq!(repo_slug("no json"), None);
    }
}
