//! Scheduled agent tasks (S93), as Orca's automations: a prompt that runs in
//! a project on a schedule (every day at, weekdays at, every N hours, weekly
//! on a day at) as an ordinary thread, in the main checkout, a new worktree
//! each run, or one worktree reused, after an optional Only if command.
//!
//! The tasks are one file in the config folder (store.rs) that the serve
//! and the desktop app on a machine share. Both run the scheduler
//! (watch.rs), and only the holder of the machine's `schedules` lease
//! (health/lease.rs: the serve when one runs for that daemon, else the app)
//! starts runs, so pc's go on with the Mac closed. The apps read the tasks
//! with the commands below and hear `observatory://schedules` when they
//! change. Threads a task made are named in its runs; the app tags them.

pub mod next;
pub mod run;
pub mod store;
pub mod watch;

#[cfg(test)]
mod run_tests;
#[cfg(test)]
mod tests;

use crate::daemon::Sink;
use crate::health::lease;
use next::Schedule;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use store::{Place, Store, Task};

pub const EVENT: &str = "observatory://schedules";
/// The lease's name: its files are `schedules-<daemon>.lock` and `.serve`.
pub const LEASE: &str = "schedules";

/// The agents a task may start: New task's, less a custom harness.
const KINDS: &[&str] = &[
    "claude",
    "codex",
    "cursor",
    "pi",
    "muse",
    "grok",
    "open_code",
];

/// The tasks, and who starts their runs on this machine now.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Listing {
    pub tasks: Vec<Task>,
    /// "serve", "app", or none.
    pub runner: Option<&'static str>,
}

pub struct Schedules {
    pub dir: PathBuf,
    pub key: String,
    sinks: Mutex<Vec<(u64, Arc<dyn Sink>)>>,
    next: AtomicU64,
    /// The file's stamp when last said.
    said: Mutex<Option<std::time::SystemTime>>,
}

pub fn global() -> &'static Schedules {
    static G: OnceLock<Schedules> = OnceLock::new();
    G.get_or_init(|| {
        let dir = crate::app_dirs::config_dir().unwrap_or_else(|_| std::env::temp_dir());
        Schedules::new(dir, lease::daemon_key(&nebula_core::paths::socket_path()))
    })
}

impl Schedules {
    pub fn new(dir: PathBuf, key: String) -> Schedules {
        Schedules {
            dir,
            key,
            sinks: Mutex::new(Vec::new()),
            next: AtomicU64::new(1),
            said: Mutex::new(None),
        }
    }

    pub fn path(&self) -> PathBuf {
        store::path(&self.dir)
    }

    pub fn listing(&self, store: Store) -> Listing {
        Listing {
            tasks: store.tasks,
            runner: lease::holder_named(&self.dir, LEASE, &self.key).map(lease::Role::name),
        }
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

    /// Tell everyone listening what the file holds now.
    fn say(&self, store: Store) {
        if let Ok(mut said) = self.said.lock() {
            *said = store::stamp(&self.path());
        }
        let payload = serde_json::to_value(self.listing(store)).unwrap_or(Value::Null);
        let sinks: Vec<Arc<dyn Sink>> = self
            .sinks
            .lock()
            .map(|s| s.iter().map(|(_, k)| k.clone()).collect())
            .unwrap_or_default();
        for sink in sinks {
            sink.emit(EVENT, payload.clone());
        }
    }

    /// Say it if the file changed since last said: the other process (or
    /// this one's scheduler) wrote it.
    pub fn say_if_changed(&self) {
        let stamp = store::stamp(&self.path());
        let same = self.said.lock().map(|s| *s == stamp).unwrap_or(true);
        if !same {
            self.say(store::read(&self.path()));
        }
    }

    fn change<T>(&self, f: impl FnOnce(&mut Store) -> T) -> Result<T, String> {
        let (store, out) = store::change(&self.path(), f)?;
        self.say(store);
        Ok(out)
    }
}

/// A task as the New automation form sends it.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    /// Set when editing one.
    #[serde(default)]
    pub id: Option<String>,
    pub name: String,
    pub prompt: String,
    pub repo: String,
    pub agent: String,
    pub schedule: Schedule,
    #[serde(rename = "where", default)]
    pub place: Place,
    #[serde(default)]
    pub only_if: Option<String>,
    pub enabled: bool,
}

fn new_id(now: i64) -> String {
    static N: AtomicU64 = AtomicU64::new(0);
    let n = N.fetch_add(1, Ordering::Relaxed);
    format!("s{now:x}{:x}{n:x}", std::process::id())
}

/// The draft saved into `store`: a new task, or the one it edits, keeping
/// its runs. Either way its next run is worked out again from `now`.
pub fn save<Tz: chrono::TimeZone>(
    store: &mut Store,
    d: Draft,
    tz: &Tz,
    now: i64,
) -> Result<Task, String> {
    let name = d.name.trim().to_string();
    let prompt = d.prompt.trim().to_string();
    if name.is_empty() || name.chars().count() > 80 {
        return Err("Name it, in 80 characters or fewer.".into());
    }
    if prompt.is_empty() {
        return Err("What should the agent do? The prompt is empty.".into());
    }
    if d.repo.trim().is_empty() {
        return Err("Pick the project it runs in.".into());
    }
    if !KINDS.contains(&d.agent.as_str()) {
        return Err(format!("{} isn't an agent a task can start.", d.agent));
    }
    d.schedule.check()?;
    let only_if = d
        .only_if
        .map(|c| c.trim().to_string())
        .filter(|c| !c.is_empty());
    let next_run = if d.enabled {
        next::next_after(&d.schedule, tz, now)
    } else {
        None
    };
    let task = match d.id.as_deref().and_then(|id| store.task_mut(id)) {
        Some(t) => {
            // Another project or place: the reused worktree isn't its own now.
            if t.repo != d.repo || t.place != d.place {
                t.worktree = None;
            }
            t.name = name;
            t.prompt = prompt;
            t.repo = d.repo;
            t.agent = d.agent;
            t.schedule = d.schedule;
            t.place = d.place;
            t.only_if = only_if;
            t.enabled = d.enabled;
            t.next_run = next_run;
            t.updated_at = now;
            t.clone()
        }
        None if d.id.is_some() => return Err("That task is gone.".into()),
        None => {
            let t = Task {
                id: new_id(now),
                name,
                prompt,
                repo: d.repo,
                agent: d.agent,
                schedule: d.schedule,
                place: d.place,
                only_if,
                enabled: d.enabled,
                next_run,
                run_now: None,
                worktree: None,
                runs: Vec::new(),
                created_at: now,
                updated_at: now,
            };
            store.tasks.push(t.clone());
            t
        }
    };
    Ok(task)
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

// ---- the commands, for the app (lib.rs) and the serve (serve/commands.rs) ----

#[tauri::command]
pub fn schedules_list() -> Listing {
    let g = global();
    g.listing(store::read(&g.path()))
}

/// Save a new task, or an edit to one.
#[tauri::command]
pub fn schedules_save(task: Draft) -> Result<Task, String> {
    let now = now_ms();
    global().change(|s| save(s, task, &chrono::Local, now))?
}

/// Pause a task, or let it run again from its next time.
#[tauri::command]
pub fn schedules_pause(id: String, paused: bool) -> Result<(), String> {
    let now = now_ms();
    global().change(|s| {
        let t = s.task_mut(&id).ok_or("That task is gone.")?;
        t.enabled = !paused;
        t.next_run = if paused {
            None
        } else {
            next::next_after(&t.schedule, &chrono::Local, now)
        };
        t.updated_at = now;
        Ok(())
    })?
}

/// Run a task now: the machine's scheduler starts it on its next tick.
#[tauri::command]
pub fn schedules_run_now(id: String) -> Result<(), String> {
    let now = now_ms();
    global().change(|s| {
        let t = s.task_mut(&id).ok_or("That task is gone.")?;
        t.run_now = Some(now);
        Ok(())
    })?
}

#[tauri::command]
pub fn schedules_delete(id: String) -> Result<(), String> {
    global().change(|s| s.tasks.retain(|t| t.id != id))
}
