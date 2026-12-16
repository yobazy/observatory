//! A push when this machine's n8n has a pipeline fail (S148), as the
//! desktop's banner does (src/nebula/pipelineFailures.ts `toNotify`): one
//! per workflow with a failed run not seen failed in the read before, for
//! its newest such run, while that workflow is failing. None for the first
//! read (what was failing when it was connected, or when the serve
//! started), none for a failure that ended a day or more ago. In the quiet
//! hours nothing pushes: the failure is held for the morning brief
//! (schedule.rs `hold_failure`), and the phone lists it meanwhile.
//!
//! Pure but for the schedule handed in: the watcher (pusher.rs) gives it
//! each read, the prefs and the clock.

use super::push::Note;
use super::schedule::{Item, PushPrefs, Schedule};
use crate::n8n::parse::{Execution, Workflow};
use crate::n8n::Snapshot;
use chrono::NaiveDateTime;
use std::collections::{HashMap, HashSet};

/// Failures that ended longer ago than this aren't news.
const NEWS_MS: i64 = 24 * 3600 * 1000;
/// What groups pipeline notifications on the phone (apns.rs `thread-id`).
pub const GROUP: &str = "n8n";
/// Where a tap goes: the app's Tasks, where the failure's row is.
pub const OPENS: &str = "tasks";

/// A failure worth telling.
#[derive(Clone, Debug, PartialEq)]
pub struct Fresh {
    pub workflow: String,
    pub execution: String,
    /// The workflow's name.
    pub name: String,
    pub title: String,
    pub body: String,
    pub error: Option<String>,
}

fn failed(e: &Execution) -> bool {
    e.failed()
}

/// A run with a verdict: canceled is something you did, and the rest are
/// under way, so neither says how the workflow is doing.
fn settled(e: &Execution) -> bool {
    e.status == "success" || failed(e)
}

/// When a run ended, else began, in ms; 0 when n8n gave neither.
fn time_of(e: &Execution) -> i64 {
    e.stopped_at
        .as_deref()
        .or(e.started_at.as_deref())
        .and_then(|t| chrono::DateTime::parse_from_rfc3339(t).ok())
        .map(|t| t.timestamp_millis())
        .unwrap_or(0)
}

/// Failures in a row since the workflow's last success, when its latest
/// finished run failed.
fn failing(w: &Workflow) -> Option<usize> {
    let runs: Vec<&Execution> = w.executions.iter().filter(|e| settled(e)).collect();
    if !failed(runs.first()?) {
        return None;
    }
    Some(
        runs.iter()
            .position(|e| e.status == "success")
            .unwrap_or(runs.len()),
    )
}

/// What a new read earns, before quiet hours are asked.
pub fn fresh(prev: Option<&Snapshot>, next: &Snapshot, now_ms: i64) -> Vec<Fresh> {
    let Some(prev) = prev.filter(|p| p.read_at.is_some() && p.id == next.id) else {
        return Vec::new();
    };
    let seen: HashSet<&str> = prev
        .workflows
        .iter()
        .flat_map(|w| {
            w.executions
                .iter()
                .filter(|e| failed(e))
                .map(|e| e.id.as_str())
        })
        .collect();
    let mut out = Vec::new();
    for w in &next.workflows {
        let Some(count) = failing(w) else { continue };
        let Some(run) = w
            .executions
            .iter()
            .find(|e| failed(e) && !seen.contains(e.id.as_str()) && now_ms - time_of(e) <= NEWS_MS)
        else {
            continue;
        };
        let verb = if run.status == "crashed" {
            "crashed"
        } else {
            "failed"
        };
        let title = match &run.failed_node {
            Some(node) => format!("{} {verb} at {node}", w.name),
            None => format!("{} {verb}", w.name),
        };
        let times = (count > 1).then(|| format!("{count} failures in a row"));
        let body = [run.error.clone(), times]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join(" · ");
        out.push(Fresh {
            workflow: w.id.clone(),
            execution: run.id.clone(),
            name: w.name.clone(),
            title,
            body,
            error: run.error.clone(),
        });
    }
    out
}

/// The push for a failure: no thread, Tasks on a tap.
pub fn note_of(f: Fresh, waiting: usize) -> Note {
    Note {
        title: f.title,
        body: super::answer::clip(&f.body, super::answer::MAX_BODY),
        thread: None,
        waiting,
        project: Some(GROUP.into()),
        needs_you: false,
        open: Some(OPENS.into()),
    }
}

/// Each instance's read before, to tell what's new.
#[derive(Default)]
pub struct Seen {
    last: HashMap<String, Snapshot>,
}

impl Seen {
    /// Take in a read: the pushes it earns now, or, in the quiet hours,
    /// none, with its failures held in `s` for the brief.
    pub fn heard(
        &mut self,
        next: Snapshot,
        p: &PushPrefs,
        at: NaiveDateTime,
        now_ms: i64,
        waiting: usize,
        s: &mut Schedule,
    ) -> Vec<Note> {
        let got = fresh(self.last.get(&next.id), &next, now_ms);
        // A failed read keeps the workflows shown; the next good one is
        // still told against the last that had them.
        if next.read_at.is_some() {
            self.last.insert(next.id.clone(), next);
        }
        if p.quiet(at) {
            for f in got {
                s.hold_failure(Item {
                    project: f.name,
                    thread: f.title,
                    agent: None,
                    machine: None,
                    said: f.error,
                });
            }
            return Vec::new();
        }
        got.into_iter().map(|f| note_of(f, waiting)).collect()
    }
}

#[cfg(test)]
#[path = "pipelines_tests.rs"]
mod tests;
