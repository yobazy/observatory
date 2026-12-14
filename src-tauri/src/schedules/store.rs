//! What scheduled tasks keep (S93): `schedules.json` in the config folder,
//! beside desktop.json, which the serve and the desktop app on one machine
//! share. Either writes an edit; the one holding the lease claims each run
//! (moving `nextRun` on) and records how it went. Every write is under a
//! lock, the file written whole and renamed into place, as session health's.

use super::next::Schedule;
use crate::health::lease;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// Runs kept per task.
const KEEP: usize = 20;

/// Where a run's thread works.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Place {
    /// The project's main checkout.
    #[default]
    Main,
    /// A new worktree each run, from the project's base.
    New,
    /// One worktree, made on the first run and used by each after.
    Reuse,
}

/// One run, from its claim to its thread starting (or not).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    /// The time it was due (or asked for, by Run now).
    pub due: i64,
    /// When it was claimed.
    pub at: i64,
    /// "starting", "started", "skipped", "missed" or "failed".
    pub outcome: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub why: Option<String>,
    /// The thread it started, and its name.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread: Option<String>,
    /// Started by Run now rather than the schedule.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub now: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: String,
    pub name: String,
    pub prompt: String,
    /// The project, by its repo's path, as the app's prefs keep projects.
    pub repo: String,
    /// The agent kind, nebula's name for it (`claude`, `codex`, …).
    pub agent: String,
    pub schedule: Schedule,
    #[serde(default, rename = "where")]
    pub place: Place,
    /// A shell command run first in the project: non-zero skips the run.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub only_if: Option<String>,
    pub enabled: bool,
    /// When it runs next; none while paused.
    #[serde(default)]
    pub next_run: Option<i64>,
    /// Run now, asked for at this time and not yet claimed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run_now: Option<i64>,
    /// The worktree a `Reuse` task works in, once made.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worktree: Option<String>,
    #[serde(default)]
    pub runs: Vec<Run>,
    pub created_at: i64,
    pub updated_at: i64,
}

impl Task {
    pub fn add_run(&mut self, run: Run) {
        self.runs.push(run);
        if self.runs.len() > KEEP {
            self.runs.remove(0);
        }
    }

    /// The run claimed at `at`, to record how it went.
    pub fn run_mut(&mut self, at: i64) -> Option<&mut Run> {
        self.runs.iter_mut().rev().find(|r| r.at == at)
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Store {
    #[serde(default)]
    pub tasks: Vec<Task>,
}

impl Store {
    pub fn task_mut(&mut self, id: &str) -> Option<&mut Task> {
        self.tasks.iter_mut().find(|t| t.id == id)
    }
}

pub fn path(dir: &Path) -> PathBuf {
    dir.join("schedules.json")
}

/// What the file holds; nothing when there's none or it's unreadable.
pub fn read(path: &Path) -> Store {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

/// Change the file under its lock, for the read and the write; written
/// whole and renamed into place. Answers what it now holds, and `f`'s answer.
pub fn change<T>(path: &Path, f: impl FnOnce(&mut Store) -> T) -> Result<(Store, T), String> {
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let lock = path.with_extension("json.lock");
    lease::exclusive(&lock, || {
        let mut store = read(path);
        let before = store.clone();
        let out = f(&mut store);
        if store != before {
            let text = serde_json::to_string_pretty(&store).map_err(|e| e.to_string())?;
            let tmp = path.with_extension("json.tmp");
            std::fs::write(&tmp, text)
                .map_err(|e| format!("Couldn't write {}: {e}", tmp.display()))?;
            std::fs::rename(&tmp, path).map_err(|e| e.to_string())?;
        }
        Ok((store, out))
    })
}

/// When the file last changed, to say so only then.
pub fn stamp(path: &Path) -> Option<std::time::SystemTime> {
    std::fs::metadata(path).and_then(|m| m.modified()).ok()
}
