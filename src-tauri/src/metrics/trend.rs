//! Metrics › Over time (S207): your merged pull requests of the last weeks,
//! in every project, as GitHub has them, and how long each task noted here
//! took. GitHub is asked each time, since it knows the months from before
//! anything was counted here; nothing it says is written to the metrics,
//! where no project's name may be. Weeks here are UTC's and only cut up what's
//! asked: the page counts by its own clock's (src/nebula/metricsTrend.ts).

use super::{tasks, DAY_MS, KEEP_DAYS};
use crate::health::context::parse_ms;
use crate::outcomes::hash;
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};
use std::path::Path;
use std::sync::Mutex;

/// How far back it goes, this week with them.
pub const WEEKS: i64 = 16;
const WEEK_MS: i64 = 7 * DAY_MS;
/// 1970-01-05, the first Monday there is in ms.
const MONDAY: i64 = 4 * DAY_MS;
/// Weeks in one question. GitHub takes about 0.3 s for each, and a Mac waits
/// 10 s for the lot (forward.rs), so the questions go side by side.
const AT_ONCE: usize = 4;
/// Pages of 100 a week may have: GitHub's search stops at 1000.
const PAGES: usize = 10;

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Merge {
    pub t: i64,
    /// `owner/name`.
    pub repo: String,
}

/// One merged task (tasks.rs). `repo` is None when none of the merges is of
/// its project; the waits are None unless it was watched from its start.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Took {
    pub t: i64,
    pub repo: Option<String>,
    pub lead_ms: i64,
    pub waited: Option<bool>,
    /// Whether a review failed; None when it had none.
    pub failed: Option<bool>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Trend {
    pub since: i64,
    pub until: i64,
    pub merged: Vec<Merge>,
    pub tasks: Vec<Took>,
}

/// The Monday `ms` is in the week of.
fn monday(ms: i64) -> i64 {
    ms - (ms - MONDAY).rem_euclid(WEEK_MS)
}

fn iso(ms: i64) -> String {
    chrono::DateTime::from_timestamp_millis(ms)
        .map(|d| d.format("%Y-%m-%dT%H:%M:%SZ").to_string())
        .unwrap_or_default()
}

/// A week, and the page of it to ask for.
type Ask = (i64, Option<String>);

fn question(asks: &[Ask]) -> String {
    let one = |(i, (start, after)): (usize, &Ask)| {
        let (from, to) = (iso(*start), iso(start + WEEK_MS - 1000));
        // A cursor is GitHub's own, put back as a JSON string is written.
        let after = after
            .as_ref()
            .map(|c| format!(", after: {}", Value::String(c.clone())))
            .unwrap_or_default();
        format!(
            "w{i}: search(type: ISSUE, first: 100{after}, query: \"is:pr is:merged author:@me \
             sort:created-asc merged:{from}..{to}\") {{ pageInfo {{ hasNextPage endCursor }} \
             nodes {{ ... on PullRequest {{ mergedAt repository {{ nameWithOwner }} }} }} }}"
        )
    };
    let all: Vec<String> = asks.iter().enumerate().map(one).collect();
    format!("query {{ {} }}", all.join(" "))
}

fn merge(node: &Value) -> Option<Merge> {
    Some(Merge {
        t: parse_ms(node["mergedAt"].as_str()?)?,
        repo: node["repository"]["nameWithOwner"].as_str()?.into(),
    })
}

type Weeks = BTreeMap<i64, Vec<Merge>>;

/// These weeks' merges, every page of them, or why not: a count with a part
/// missing would read as a slow week.
fn fetch(
    starts: &[i64],
    ask: &(dyn Fn(&str) -> Result<Value, String> + Sync),
) -> Result<Weeks, String> {
    let mut out: Weeks = starts.iter().map(|s| (*s, Vec::new())).collect();
    let mut left: Vec<Ask> = starts.iter().map(|s| (*s, None)).collect();
    for _ in 0..PAGES {
        if left.is_empty() {
            break;
        }
        let answers: Vec<Result<Value, String>> = std::thread::scope(|s| {
            let asked: Vec<_> = left
                .chunks(AT_ONCE)
                .map(|c| s.spawn(move || ask(&question(c))))
                .collect();
            let lost = |_| Err("Asking GitHub stopped halfway".to_string());
            asked
                .into_iter()
                .map(|t| t.join().unwrap_or_else(lost))
                .collect()
        });
        let mut next = Vec::new();
        for (asks, answer) in left.chunks(AT_ONCE).zip(answers) {
            let answer = answer?;
            for (i, (start, _)) in asks.iter().enumerate() {
                let week = &answer["data"][format!("w{i}")];
                let nodes = week["nodes"]
                    .as_array()
                    .ok_or("GitHub answered something else")?;
                out.entry(*start)
                    .or_default()
                    .extend(nodes.iter().filter_map(merge));
                if week["pageInfo"]["hasNextPage"] == true {
                    let cursor = week["pageInfo"]["endCursor"].as_str();
                    next.push((*start, cursor.map(String::from)));
                }
            }
        }
        left = next;
    }
    Ok(out)
}

/// Weeks over for a day: nothing merges in them any more, and GitHub's search
/// has caught up. Kept while the program runs.
static OVER: Mutex<Weeks> = Mutex::new(BTreeMap::new());

fn merges(now: i64) -> Result<Vec<Merge>, String> {
    let first = monday(now) - (WEEKS - 1) * WEEK_MS;
    let mut have = OVER.lock().map(|o| o.clone()).unwrap_or_default();
    let ask: Vec<i64> = (0..WEEKS)
        .map(|i| first + i * WEEK_MS)
        .filter(|s| !have.contains_key(s))
        .collect();
    let got = fetch(&ask, &|q| {
        let q = format!("query={q}");
        let args = ["api", "graphql", "--hostname", "github.com", "-f", &q];
        let out = crate::gh::gh(&std::env::temp_dir(), &args)?;
        serde_json::from_str(&out).map_err(|e| e.to_string())
    })?;
    if let Ok(mut over) = OVER.lock() {
        let done = got
            .iter()
            .filter(|(s, _)| *s + WEEK_MS + DAY_MS < now)
            .map(|(s, m)| (*s, m.clone()));
        over.extend(done);
        over.retain(|s, _| *s >= first);
    }
    have.extend(got);
    let have = have.into_iter().filter(|(s, _)| *s >= first);
    Ok(have.flat_map(|(_, m)| m).collect())
}

fn took(rows: Vec<tasks::Task>, merged: &[Merge]) -> Vec<Took> {
    // A task's project is a hash of its host and name (outcomes/github.rs).
    let names: HashMap<String, &str> = merged
        .iter()
        .map(|m| {
            (
                hash(&format!("github.com/{}", m.repo.to_lowercase())),
                m.repo.as_str(),
            )
        })
        .collect();
    rows.into_iter()
        .filter(|t| t.end == "merged")
        .map(|t| Took {
            t: t.t,
            repo: names.get(&t.p).map(|n| n.to_string()),
            lead_ms: t.t - t.from,
            waited: t.whole.then_some(t.waits > 0),
            failed: (t.reviews > 0).then_some(t.fails > 0),
        })
        .collect()
}

/// What the page shows, from this machine: its `gh`, and the tasks in `dir`.
pub fn here(dir: &Path, now: i64) -> Result<Trend, String> {
    let merged = merges(now)?;
    let tasks = took(tasks::read(dir, now - KEEP_DAYS * DAY_MS, now), &merged);
    Ok(Trend {
        since: monday(now) - (WEEKS - 1) * WEEK_MS,
        until: now,
        merged,
        tasks,
    })
}

/// The page, from the machine that holds the metrics, else from this one,
/// with why in `hubError`.
#[tauri::command]
pub async fn metrics_trend(hub: Option<String>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut hub_error = None;
        if let Some(hub) = hub.filter(|h| !h.is_empty()) {
            match super::from_hub(&hub, "/metrics/trend", None) {
                Ok(t) => return Ok(t),
                Err(e) => hub_error = Some(e),
            }
        }
        let trend = here(&super::default_dir()?, super::now_ms())?;
        let mut trend = serde_json::to_value(trend).map_err(|e| e.to_string())?;
        if let Some(e) = hub_error {
            trend["hubError"] = Value::String(e);
        }
        Ok(trend)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// Monday 2026-12-21, 00:00 UTC.
    const START: i64 = 1_797_811_200_000;

    fn page(at: &[&str], next: Option<&str>) -> Value {
        let node =
            |t: &&str| json!({ "mergedAt": t, "repository": { "nameWithOwner": "Me/Shop" } });
        json!({
            "pageInfo": { "hasNextPage": next.is_some(), "endCursor": next },
            "nodes": at.iter().map(node).collect::<Vec<_>>(),
        })
    }

    #[test]
    fn a_week_starts_on_monday() {
        assert_eq!(iso(START), "2026-12-21T00:00:00Z");
        assert_eq!(monday(START), START);
        assert_eq!(monday(START + WEEK_MS - 1), START);
        assert_eq!(monday(START - 1), START - WEEK_MS);
    }

    #[test]
    fn a_week_with_more_than_a_page_is_counted_whole() {
        let got = fetch(&[START], &|q| {
            assert!(q.contains("merged:2026-12-21T00:00:00Z..2026-12-27T23:59:59Z"));
            let week = if q.contains("after: \"two\"") {
                page(&["2026-12-23T10:00:00Z"], None)
            } else {
                page(&["2026-12-22T10:00:00Z"], Some("two"))
            };
            Ok(json!({ "data": { "w0": week } }))
        })
        .unwrap();
        let days: Vec<String> = got[&START]
            .iter()
            .map(|m| super::super::day_of(m.t))
            .collect();
        assert_eq!(days, ["2026-12-22", "2026-12-23"]);
    }

    #[test]
    fn a_part_that_fails_fails_the_count() {
        let starts: Vec<i64> = (0..6).map(|i| START - i * WEEK_MS).collect();
        let got = fetch(&starts, &|q| {
            if q.contains("w3") {
                Ok(
                    json!({ "data": { "w0": page(&[], None), "w1": page(&[], None),
                    "w2": page(&[], None), "w3": page(&[], None) } }),
                )
            } else {
                Err("rate limited".into())
            }
        });
        assert_eq!(got, Err("rate limited".into()));
        let odd = fetch(&[START], &|_| Ok(json!({ "data": null })));
        assert_eq!(odd, Err("GitHub answered something else".into()));
    }

    #[test]
    fn a_task_finds_its_project_and_says_only_what_was_seen() {
        let merged = [Merge {
            t: START,
            repo: "Yobazy/Observatory".into(),
        }];
        let task = |p: &str, end: &str, whole: bool| tasks::Task {
            p: p.into(),
            end: end.into(),
            from: START,
            t: START + 5_000,
            waits: 1,
            whole,
            ..Default::default()
        };
        // As outcomes/ wrote it for this project.
        let shop = "f18bfad765597f3f";
        let mut reviewed = task(shop, "merged", true);
        (reviewed.reviews, reviewed.fails) = (2, 1);
        let rows = vec![
            reviewed,
            task("other", "merged", false),
            task(shop, "closed", true),
        ];
        let row = |repo: Option<&str>, waited, failed| Took {
            t: START + 5_000,
            repo: repo.map(Into::into),
            lead_ms: 5_000,
            waited,
            failed,
        };
        assert_eq!(
            took(rows, &merged),
            [
                row(Some("Yobazy/Observatory"), Some(true), Some(true)),
                row(None, None, None)
            ]
        );
    }
}
