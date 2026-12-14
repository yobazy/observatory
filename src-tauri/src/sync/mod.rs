//! Keep each project's main branch up to date by itself (S87), as Orca's
//! "Keep local main up to date" does: fetch origin's default branch and
//! fast-forward the local one when, and only when, that's safe (check.rs).
//! A diverged main can have its commits moved to a branch of their own and
//! match origin, with an Undo (rescue.rs).
//!
//! It runs in Rust, in `observatory serve` and the desktop app alike
//! (watch.rs), so pc's projects stay fresh with the laptop closed; when it
//! runs is schedule.rs, and the store the two share (store.rs) keeps the
//! switches, each project's last result and when it was tried, so they don't
//! double up. The apps read it with the commands below and hear
//! `observatory://sync` when a project's sync changes.

pub mod check;
pub mod rescue;
pub mod schedule;
pub mod store;
pub mod watch;

#[cfg(test)]
mod rescue_tests;
#[cfg(test)]
mod tests;

use crate::daemon::Sink;
use check::Outcome;
use rescue::Matched;
use schedule::{Mode, Trigger};
use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use store::{Last, Store};

pub const EVENT: &str = "observatory://sync";
/// Sync now waits this long for another process's sync of the repo to end.
const MANUAL_WAIT: Duration = Duration::from_secs(75);

/// One project's sync, as the apps show it.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub repo: String,
    /// "default", "on" or "off".
    pub mode: &'static str,
    /// Synced on its own: its mode, else the machine's switch.
    pub enabled: bool,
    pub last: Option<Last>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    /// Settings › Projects' "Keep main up to date".
    pub on: bool,
    pub repos: Vec<Status>,
}

pub struct Sync {
    pub dir: PathBuf,
    pub key: String,
    sinks: Mutex<Vec<(u64, Arc<dyn Sink>)>>,
    next: AtomicU64,
}

pub fn global() -> &'static Sync {
    static G: OnceLock<Sync> = OnceLock::new();
    G.get_or_init(|| {
        let dir = crate::app_dirs::config_dir().unwrap_or_else(|_| std::env::temp_dir());
        let key = crate::health::lease::daemon_key(&nebula_core::paths::socket_path());
        Sync::new(dir, key)
    })
}

fn mode_name(m: Mode) -> &'static str {
    match m {
        Mode::Default => "default",
        Mode::On => "on",
        Mode::Off => "off",
    }
}

pub fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

impl Sync {
    pub fn new(dir: PathBuf, key: String) -> Sync {
        Sync {
            dir,
            key,
            sinks: Mutex::new(Vec::new()),
            next: AtomicU64::new(1),
        }
    }

    fn path(&self) -> PathBuf {
        store::path(&self.dir, &self.key)
    }

    /// The store as it is on disk now: the other process may have written it.
    pub fn store(&self) -> Store {
        store::read(&self.path())
    }

    pub fn change(&self, f: impl FnOnce(&mut Store)) -> Result<Store, String> {
        store::change(&self.path(), f)
    }

    pub fn status_of(&self, repo: &str, s: &Store) -> Status {
        let mode = Mode::parse(s.modes.get(repo).map(String::as_str));
        Status {
            repo: repo.to_string(),
            mode: mode_name(mode),
            enabled: schedule::enabled(s.on, mode),
            last: s.repos.get(repo).cloned(),
        }
    }

    pub fn view(&self, repos: Option<Vec<String>>) -> View {
        let s = self.store();
        let repos = repos.unwrap_or_else(|| {
            let mut all: Vec<String> = s.repos.keys().chain(s.modes.keys()).cloned().collect();
            all.sort();
            all.dedup();
            all
        });
        View {
            on: s.on,
            repos: repos.iter().map(|r| self.status_of(r, &s)).collect(),
        }
    }

    /// Keep what a sync came to, and say it.
    fn record(&self, repo: &str, outcome: &Outcome, now: i64) -> Status {
        let s = self.change(|s| {
            let last = s.repos.entry(repo.to_string()).or_default();
            last.tried_at = now;
            match outcome {
                Outcome::Moved { branch, .. } => {
                    *last = Last {
                        branch: Some(branch.clone()),
                        state: "synced".into(),
                        tried_at: now,
                        synced_at: Some(now),
                        ..Last::default()
                    };
                }
                Outcome::Current { branch, ahead } => {
                    *last = Last {
                        branch: Some(branch.clone()),
                        state: "current".into(),
                        ahead: *ahead,
                        tried_at: now,
                        synced_at: Some(now),
                        ..Last::default()
                    };
                }
                Outcome::Refused {
                    branch,
                    behind,
                    ahead,
                    why,
                } => {
                    last.branch = branch.clone().or(last.branch.take());
                    last.state = "skipped".into();
                    last.code = Some(why.code.to_string());
                    last.reason = Some(why.reason.clone());
                    // A fetch that failed knows nothing new of the counts.
                    if why.code != "fetch" {
                        (last.behind, last.ahead) = (*behind, *ahead);
                    }
                }
            }
        });
        let s = s.unwrap_or_else(|e| {
            eprintln!("main sync: {e}");
            self.store()
        });
        let status = self.status_of(repo, &s);
        self.say(&status);
        status
    }

    /// Sync the project at `repo` if `trigger` says it's due. None when it
    /// isn't, isn't a git checkout, or another process is syncing it now.
    pub fn run(&self, repo: &Path, trigger: Trigger) -> Option<Status> {
        let key = repo.to_string_lossy().to_string();
        let due = |s: &Store| {
            let mode = Mode::parse(s.modes.get(&key).map(String::as_str));
            let last = s.repos.get(&key).map(|l| l.tried_at);
            schedule::due(
                trigger,
                schedule::enabled(s.on, mode),
                last,
                now_ms(),
                schedule::tick(),
            )
        };
        if !due(&self.store()) {
            return None;
        }
        let wait = if trigger == Trigger::Manual {
            MANUAL_WAIT
        } else {
            Duration::ZERO
        };
        let _lock = store::lock_repo(&self.dir, repo, wait)?;
        // The other process may have just synced it.
        if trigger != Trigger::Manual && !due(&self.store()) {
            return None;
        }
        let outcome = check::sync_repo(repo)?;
        match &outcome {
            Outcome::Moved {
                branch, behind, to, ..
            } => println!(
                "main sync: {} fast-forwarded {branch} {behind} to {}",
                repo.display(),
                &to[..to.len().min(8)]
            ),
            Outcome::Refused { why, .. } if why.code != "no-origin" => {
                println!("main sync: {} skipped: {}", repo.display(), why.reason)
            }
            _ => {}
        }
        Some(self.record(&key, &outcome, now_ms()))
    }

    /// Look again without fetching, after something here moved the branch.
    fn look_again(&self, repo: &Path, branch: &str) -> Status {
        let outcome = match check::inspect(repo, branch) {
            check::Look::Current { ahead } => Outcome::Current {
                branch: branch.to_string(),
                ahead,
            },
            check::Look::Behind(p) => Outcome::Refused {
                branch: Some(branch.to_string()),
                behind: p.behind,
                ahead: 0,
                why: check::refuse("behind", "Not synced since it was moved back."),
            },
            check::Look::Refused { behind, ahead, why } => Outcome::Refused {
                branch: Some(branch.to_string()),
                behind,
                ahead,
                why,
            },
        };
        self.record(&repo.to_string_lossy(), &outcome, now_ms())
    }

    pub fn subscribe(&self, sink: Arc<dyn Sink>) -> u64 {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        if let Ok(mut s) = self.sinks.lock() {
            s.push((id, sink));
        }
        id
    }

    pub fn unsubscribe(&self, id: u64) {
        if let Ok(mut s) = self.sinks.lock() {
            s.retain(|(i, _)| *i != id);
        }
    }

    fn say(&self, status: &Status) {
        let payload = serde_json::to_value(status).unwrap_or(Value::Null);
        let sinks: Vec<Arc<dyn Sink>> = self
            .sinks
            .lock()
            .map(|s| s.iter().map(|(_, k)| k.clone()).collect())
            .unwrap_or_default();
        for sink in sinks {
            sink.emit(EVENT, payload.clone());
        }
    }
}

fn repo_path(repo: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(repo);
    if !p.is_absolute() || !p.is_dir() {
        return Err(format!("No project folder at {repo}."));
    }
    Ok(p)
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())
}

// ---- the commands, for the app (lib.rs) and the serve (serve/commands.rs) ----

/// Sync the project at `repo` now (`why` absent or "manual"), or as a
/// trigger would ("focus", "merge", "new-task"), which may find it not due.
/// Answers its status either way.
#[tauri::command]
pub async fn sync_project(repo: String, why: Option<String>) -> Result<Status, String> {
    let path = repo_path(&repo)?;
    let trigger = Trigger::parse(why.as_deref());
    blocking(move || {
        let g = global();
        g.run(&path, trigger)
            .unwrap_or_else(|| g.status_of(&repo, &g.store()))
    })
    .await
}

/// The machine's switch and each project's sync, or the projects named.
#[tauri::command]
pub fn sync_status(repos: Option<Vec<String>>) -> View {
    global().view(repos)
}

/// Settings: the machine's "Keep main up to date", or one project's
/// Default · On · Off.
#[tauri::command]
pub fn set_main_sync(
    on: Option<bool>,
    repo: Option<String>,
    mode: Option<String>,
) -> Result<View, String> {
    let g = global();
    let s = g.change(|s| {
        if let Some(on) = on {
            s.on = on;
        }
        if let Some(repo) = &repo {
            match Mode::parse(mode.as_deref()) {
                Mode::Default => drop(s.modes.remove(repo)),
                m => drop(s.modes.insert(repo.clone(), mode_name(m).to_string())),
            }
        }
    })?;
    if let Some(repo) = &repo {
        g.say(&g.status_of(repo, &s));
    }
    Ok(g.view(repo.map(|r| vec![r])))
}

/// "Move my commits to a branch and match origin", for a diverged main.
/// Answers what it did, for Undo.
#[tauri::command]
pub async fn sync_move_commits(repo: String) -> Result<Matched, String> {
    let path = repo_path(&repo)?;
    blocking(move || {
        let g = global();
        let _lock = store::lock_repo(&g.dir, &path, MANUAL_WAIT)
            .ok_or("Another sync of this project is still running.")?;
        let branch = check::default_branch(&path).map_err(|r| r.reason)?;
        let stamp = chrono::Local::now().format("%Y%m%d-%H%M").to_string();
        let m = rescue::move_commits(&path, &branch, &stamp).map_err(|r| r.reason)?;
        println!(
            "main sync: {} matched origin/{branch}, old tip kept on {}",
            path.display(),
            m.backup
        );
        g.look_again(&path, &branch);
        Ok(m)
    })
    .await?
}

/// Undo of the above: the branch back where it was.
#[tauri::command]
pub async fn sync_undo_move(repo: String, matched: Matched) -> Result<Status, String> {
    let path = repo_path(&repo)?;
    blocking(move || {
        let g = global();
        let _lock = store::lock_repo(&g.dir, &path, MANUAL_WAIT)
            .ok_or("Another sync of this project is still running.")?;
        rescue::undo(&path, &matched).map_err(|r| r.reason)?;
        Ok(g.look_again(&path, &matched.branch))
    })
    .await?
}
