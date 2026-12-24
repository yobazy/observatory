//! What became of each task (S179): one row a task, noted by outcomes/ on the
//! machine it ran on and kept here with the events, by the same rule: every
//! string is a token, so no name, title or message can be in one. The pull
//! request is its number, the project a hash. A row sent again (a merge undone
//! since) takes the place of the one before. Rows older than 90 days go.

use super::{is_token, summary::median, DAY_MS, KEEP_DAYS};
use crate::health::lease;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

const FILE: &str = "tasks.jsonl";
/// Far more counts than a task has.
const MOST: u32 = 100_000;
/// Agents listed, the ones with most tasks first.
const AGENTS: usize = 8;
pub const ENDS: [&str; 3] = ["merged", "closed", "none"];

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Task {
    pub id: String,
    /// The machine it ran on.
    pub m: String,
    /// A hash of the project's name on GitHub.
    pub p: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pr: Option<u64>,
    /// When it began and ended, ms.
    pub from: i64,
    pub t: i64,
    /// "merged", "closed" (without merging) or "none" (no pull request).
    pub end: String,
    pub agent: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effort: Option<String>,
    /// Watched from its start: else the counts from here to `nudged` are short.
    pub whole: bool,
    pub threads: u32,
    pub work_ms: i64,
    pub waits: u32,
    pub wait_ms: i64,
    /// Messages from you after the first, and those once it was up for review.
    pub said: u32,
    pub back: u32,
    /// Messages the app or a lead sent to get it going.
    pub nudged: u32,
    /// Finished (and passed) and not merged yet.
    pub sat_ms: i64,
    pub reviews: u32,
    pub fails: u32,
    /// Its pull request's check runs; None when GitHub didn't say.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub checks: Option<Checks>,
    /// The merge was undone.
    #[serde(default)]
    pub undone: bool,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Checks {
    pub runs: u32,
    pub failed: u32,
    pub reruns: u32,
}

/// The row as it may be kept, or None.
pub fn clean(raw: &Value, now: i64) -> Option<Task> {
    let t: Task = serde_json::from_value(raw.clone()).ok()?;
    let words = [&t.id, &t.m, &t.p, &t.agent];
    let maybe = [&t.model, &t.effort];
    let long = KEEP_DAYS * DAY_MS;
    let counts = [t.threads, t.waits, t.said, t.back, t.nudged];
    let checks = t.checks.unwrap_or_default();
    let more = [
        t.reviews,
        t.fails,
        checks.runs,
        checks.failed,
        checks.reruns,
    ];
    let fine = words.into_iter().all(|s| is_token(s))
        && maybe.into_iter().flatten().all(|s| is_token(s))
        && ENDS.contains(&t.end.as_str())
        && (now - long..=now + DAY_MS).contains(&t.t)
        && (0..=t.t).contains(&t.from)
        && [t.work_ms, t.wait_ms, t.sat_ms]
            .iter()
            .all(|n| (0..=long).contains(n))
        && counts.into_iter().chain(more).all(|n| n <= MOST);
    fine.then_some(t)
}

fn file(dir: &Path) -> PathBuf {
    dir.join(FILE)
}

/// Every row kept, by its id.
fn all(dir: &Path, now: i64) -> Result<BTreeMap<String, Task>, String> {
    let text = match std::fs::read_to_string(file(dir)) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(format!("Couldn't read {}: {e}", file(dir).display())),
    };
    Ok(text
        .lines()
        .filter_map(|l| clean(&serde_json::from_str(l).ok()?, now))
        .map(|t| (t.id.clone(), t))
        .collect())
}

/// Keep these rows; how many could be.
pub fn keep(dir: &Path, rows: &[Value], now: i64) -> Result<usize, String> {
    let rows: Vec<Task> = rows.iter().filter_map(|r| clean(r, now)).collect();
    if rows.is_empty() {
        return Ok(0);
    }
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    lease::exclusive(&dir.join("tasks.lock"), || {
        let mut kept = all(dir, now)?;
        let n = rows.len();
        kept.extend(rows.into_iter().map(|t| (t.id.clone(), t)));
        let mut text = String::new();
        for t in kept.values() {
            text.push_str(&serde_json::to_string(t).map_err(|e| e.to_string())?);
            text.push('\n');
        }
        let tmp = dir.join("tasks.jsonl.tmp");
        std::fs::write(&tmp, text)
            .and_then(|()| std::fs::rename(&tmp, file(dir)))
            .map_err(|e| format!("Couldn't write {}: {e}", file(dir).display()))?;
        Ok(n)
    })
}

/// The tasks that ended in a window, the first first.
pub fn read(dir: &Path, since: i64, until: i64) -> Vec<Task> {
    let mut out: Vec<Task> = all(dir, until)
        .unwrap_or_default()
        .into_values()
        .filter(|t| t.t >= since && t.t <= until)
        .collect();
    out.sort_by(|a, b| a.t.cmp(&b.t).then_with(|| a.id.cmp(&b.id)));
    out
}

#[derive(Debug, Default, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Tasks {
    pub merged: usize,
    pub closed: usize,
    pub no_pr: usize,
    pub undone: usize,
    /// Of the merged: start to merge, and finished to merge.
    pub lead_ms: Option<i64>,
    pub sat_ms: Option<i64>,
    /// Of the merged that had a review: how many had one that failed.
    pub reviewed: usize,
    pub failed_review: usize,
    /// Of the merged whose checks GitHub told: how many had one run again or failed.
    pub checked: usize,
    pub failed_checks: usize,
    pub reruns: usize,
    /// Of those watched from their start: how many waited on you, how long in
    /// the middle one of them, how many you wrote to again once up for review,
    /// and how many were nudged.
    pub watched: usize,
    pub waited: usize,
    pub wait_ms: Option<i64>,
    pub back: usize,
    pub nudged: usize,
    pub agents: Vec<AgentTasks>,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgentTasks {
    pub agent: String,
    pub model: Option<String>,
    pub merged: usize,
    pub lead_ms: Option<i64>,
    pub reviewed: usize,
    pub failed_review: usize,
}

fn mid(all: impl Iterator<Item = i64>) -> Option<i64> {
    let mut v: Vec<i64> = all.collect();
    v.sort_unstable();
    median(&v)
}

/// What the tasks add up to. Times and reviews are of the merged ones: a
/// task dropped halfway says nothing about how long one takes.
pub fn summarize(rows: &[Task]) -> Tasks {
    let merged: Vec<&Task> = rows.iter().filter(|t| t.end == "merged").collect();
    let ended = |end: &str| rows.iter().filter(|t| t.end == end).count();
    let count = |of: &[&Task], f: fn(&Task) -> bool| of.iter().filter(|t| f(t)).count();
    let watched: Vec<&Task> = merged.iter().copied().filter(|t| t.whole).collect();
    let checks = || merged.iter().filter_map(|t| t.checks);
    let mut by: BTreeMap<(&str, Option<&str>), Vec<&Task>> = BTreeMap::new();
    for t in &merged {
        by.entry((&t.agent, t.model.as_deref()))
            .or_default()
            .push(t);
    }
    let mut agents: Vec<AgentTasks> = by
        .into_iter()
        .map(|((agent, model), of)| AgentTasks {
            agent: agent.into(),
            model: model.map(Into::into),
            merged: of.len(),
            lead_ms: mid(of.iter().map(|t| t.t - t.from)),
            reviewed: count(&of, |t| t.reviews > 0),
            failed_review: count(&of, |t| t.fails > 0),
        })
        .collect();
    agents.sort_by_key(|a| std::cmp::Reverse(a.merged));
    agents.truncate(AGENTS);
    Tasks {
        merged: merged.len(),
        closed: ended("closed"),
        no_pr: ended("none"),
        undone: count(&merged, |t| t.undone),
        lead_ms: mid(merged.iter().map(|t| t.t - t.from)),
        sat_ms: mid(watched.iter().map(|t| t.sat_ms)),
        reviewed: count(&merged, |t| t.reviews > 0),
        failed_review: count(&merged, |t| t.fails > 0),
        checked: checks().filter(|c| c.runs > 0).count(),
        failed_checks: checks().filter(|c| c.failed + c.reruns > 0).count(),
        reruns: checks().map(|c| c.reruns as usize).sum(),
        watched: watched.len(),
        waited: count(&watched, |t| t.waits > 0),
        wait_ms: mid(watched.iter().filter(|t| t.waits > 0).map(|t| t.wait_ms)),
        back: count(&watched, |t| t.back > 0),
        nudged: count(&watched, |t| t.nudged > 0),
        agents,
    }
}
