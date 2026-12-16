//! An n8n instance's pipelines (S145): its workflows, on or off, and each
//! one's latest runs, with the node a failed run stopped at and its error.
//! Read from n8n's public API (`/api/v1`, client.rs) on a clock of its own
//! (poll.rs), normalised here (parse.rs) and judged (health.rs), then held
//! in memory and sent to the webview as `observatory://n8n`. Observatory
//! watches, and retries, runs and turns workflows on or off (actions.rs,
//! S147): n8n's own editor is where a workflow is changed.
//!
//! The key goes in once, through `n8n_connect`, and is kept apart from the
//! list of instances (store.rs). Every other command takes the instance's
//! id; nothing hands the key back.

pub mod actions;
pub mod client;
pub mod health;
pub mod parse;
pub mod poll;
pub mod store;

#[cfg(test)]
mod actions_tests;
#[cfg(test)]
pub(crate) mod tests;

use crate::daemon::Sink;
use client::{base_url, host_of, plain_key, Conn, Fetch, Reply};
use health::{jitter, judge, shown, wait_ms, Health, Read};
use parse::{Failure, Workflow};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::path::Path;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use store::Entry;
use tokio::sync::{mpsc, Notify};

pub const EVENT: &str = "observatory://n8n";

/// An instance as the Pipelines page shows it.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub id: String,
    pub base_url: String,
    pub health: Health,
    /// When it was last asked, whatever it answered.
    pub checked_at: i64,
    /// When the workflows shown were read; None before the first good read.
    pub read_at: Option<i64>,
    /// When it's tried again, while it can't be reached.
    pub retry_at: Option<i64>,
    pub workflows: Vec<Workflow>,
}

/// What's known of one instance between reads.
#[derive(Default)]
struct Live {
    snapshot: Option<Snapshot>,
    /// Failed reads in a row.
    attempt: u32,
    next_at: i64,
    /// The key was refused: no more reads until it's replaced.
    stopped: bool,
    details: HashMap<String, Failure>,
}

pub struct N8n {
    dir: PathBuf,
    live: Mutex<HashMap<String, Live>>,
    /// The webview, or each of a serve's sockets (S148), by id.
    sinks: Mutex<Vec<(u64, Arc<dyn Sink>)>>,
    next_sink: AtomicU64,
    /// Each read, as it came: the serve's pusher (S148).
    listeners: Mutex<Vec<mpsc::UnboundedSender<Snapshot>>>,
    /// The Pipelines page is open somewhere.
    watching: AtomicBool,
    pub wake: Notify,
}

pub fn global() -> &'static N8n {
    static G: OnceLock<N8n> = OnceLock::new();
    G.get_or_init(|| N8n::new(store::dir()))
}

pub fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

impl N8n {
    pub fn new(dir: PathBuf) -> N8n {
        N8n {
            dir,
            live: Mutex::new(HashMap::new()),
            sinks: Mutex::new(Vec::new()),
            next_sink: AtomicU64::new(0),
            listeners: Mutex::new(Vec::new()),
            watching: AtomicBool::new(false),
            wake: Notify::new(),
        }
    }

    /// Where its list, keys (off macOS) and the serve's dismissals are kept.
    pub fn dir(&self) -> &Path {
        &self.dir
    }

    pub fn entries(&self) -> Vec<Entry> {
        store::entries(&self.dir)
    }

    pub fn due(&self, id: &str, now: i64) -> bool {
        self.live
            .lock()
            .map(|m| m.get(id).is_none_or(|l| !l.stopped && l.next_at <= now))
            .unwrap_or(false)
    }

    fn every(&self) -> i64 {
        if self.watching.load(Ordering::Relaxed) {
            poll::WATCHING_MS
        } else {
            poll::EVERY_MS
        }
    }

    /// The failed runs' details read so far, for the next read to keep.
    fn take_details(&self, id: &str) -> HashMap<String, Failure> {
        self.live
            .lock()
            .ok()
            .and_then(|mut m| m.get_mut(id).map(|l| std::mem::take(&mut l.details)))
            .unwrap_or_default()
    }

    /// Read the instance now, keep what it came to and say it.
    pub fn read_now(&self, entry: &Entry) -> Option<Snapshot> {
        let details = self.take_details(&entry.id);
        match store::key(&self.dir, &entry.id) {
            Some(key) => {
                let conn = Conn::new(entry.base_url.clone(), key);
                self.read_with(entry, &conn, details, now_ms())
            }
            None => self.record(entry, Err(Read::BadKey), details, now_ms()),
        }
    }

    pub(crate) fn read_with(
        &self,
        entry: &Entry,
        api: &dyn Fetch,
        mut details: HashMap<String, Failure>,
        now: i64,
    ) -> Option<Snapshot> {
        let got = poll::read_all(api, &mut details);
        self.record(entry, got, details, now)
    }

    fn record(
        &self,
        entry: &Entry,
        got: Result<Vec<Workflow>, Read>,
        mut details: HashMap<String, Failure>,
        now: i64,
    ) -> Option<Snapshot> {
        // Removed while it was being read: nothing to keep.
        if !self.entries().iter().any(|e| e.id == entry.id) {
            return None;
        }
        let every = self.every();
        let snap = {
            let mut live = self.live.lock().ok()?;
            let l = live.entry(entry.id.clone()).or_default();
            let prev = l.snapshot.take();
            let snap = match got {
                Ok(workflows) => {
                    let shown: Vec<&str> = workflows
                        .iter()
                        .flat_map(|w| w.executions.iter().map(|e| e.id.as_str()))
                        .collect();
                    details.retain(|id, _| shown.contains(&id.as_str()));
                    l.attempt = 0;
                    l.stopped = false;
                    l.next_at = now + every;
                    Snapshot {
                        id: entry.id.clone(),
                        base_url: entry.base_url.clone(),
                        health: Health::Ok,
                        checked_at: now,
                        read_at: Some(now),
                        retry_at: None,
                        workflows,
                    }
                }
                Err(read) => {
                    let read_at = prev.as_ref().and_then(|p| p.read_at);
                    let retry_at = if read == Read::BadKey {
                        l.stopped = true;
                        None
                    } else {
                        l.attempt += 1;
                        l.next_at = now + wait_ms(&read, l.attempt, jitter()) as i64;
                        Some(l.next_at)
                    };
                    Snapshot {
                        id: entry.id.clone(),
                        base_url: entry.base_url.clone(),
                        health: shown(&read, read_at.is_some()),
                        checked_at: now,
                        read_at,
                        retry_at,
                        workflows: prev.map(|p| p.workflows).unwrap_or_default(),
                    }
                }
            };
            l.details = details;
            l.snapshot = Some(snap.clone());
            snap
        };
        let _ = store::change(&self.dir, |list| {
            if let Some(e) = list.iter_mut().find(|e| e.id == entry.id) {
                e.health = snap.health;
                e.checked_at = Some(now);
            }
        });
        self.say(&snap);
        Some(snap)
    }

    pub fn snapshot(&self, id: &str) -> Option<Snapshot> {
        self.live
            .lock()
            .ok()?
            .get(id)
            .and_then(|l| l.snapshot.clone())
    }

    /// Read it at the next tick, as if new (a key replaced, Refresh).
    pub(crate) fn read_soon(&self, id: &str, fresh: bool) {
        if let Ok(mut m) = self.live.lock() {
            let l = m.entry(id.to_string()).or_default();
            if fresh {
                *l = Live::default();
            }
            l.next_at = 0;
            l.stopped = false;
        }
        self.wake.notify_one();
    }

    /// The Pipelines page opened or closed. Opening it reads anything not
    /// read in the last 15 s now.
    pub(crate) fn watch(&self, open: bool) {
        self.watching.store(open, Ordering::Relaxed);
        if !open {
            return;
        }
        if let Ok(mut m) = self.live.lock() {
            for l in m.values_mut().filter(|l| l.attempt == 0) {
                let read = l.snapshot.as_ref().and_then(|s| s.read_at).unwrap_or(0);
                l.next_at = l.next_at.min(read + poll::WATCHING_MS);
            }
        }
        self.wake.notify_one();
    }

    pub(crate) fn forget(&self, id: &str) -> Result<(), String> {
        store::forget(&self.dir, id)?;
        if let Ok(mut m) = self.live.lock() {
            m.remove(id);
        }
        Ok(())
    }

    /// Send each read to `sink`, until `unsubscribe` with the id given.
    pub fn subscribe(&self, sink: Arc<dyn Sink>) -> u64 {
        let id = self.next_sink.fetch_add(1, Ordering::Relaxed);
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

    /// Each read from now on, as it came.
    pub fn listen(&self) -> mpsc::UnboundedReceiver<Snapshot> {
        let (tx, rx) = mpsc::unbounded_channel();
        if let Ok(mut l) = self.listeners.lock() {
            l.push(tx);
        }
        rx
    }

    fn say(&self, snap: &Snapshot) {
        let payload = serde_json::to_value(snap).unwrap_or(Value::Null);
        let sinks: Vec<Arc<dyn Sink>> = self
            .sinks
            .lock()
            .map(|s| s.iter().map(|(_, k)| k.clone()).collect())
            .unwrap_or_default();
        for sink in sinks {
            sink.emit(EVENT, payload.clone());
        }
        if let Ok(mut l) = self.listeners.lock() {
            l.retain(|tx| tx.send(snap.clone()).is_ok());
        }
    }

    /// Test the address and key with one call to `api`, then keep them.
    /// Connecting the same address again replaces its key.
    pub fn connect_with(&self, base: String, key: &str, api: &dyn Fetch) -> Result<Entry, String> {
        connect_check(&api.get("/workflows?limit=1"), host_of(&base))?;
        let id = store::id_for(&base);
        let entry = Entry {
            id: id.clone(),
            base_url: base,
            added_at: now_ms(),
            health: Health::Ok,
            checked_at: Some(now_ms()),
        };
        store::keep(&self.dir, entry.clone(), key)?;
        self.read_soon(&id, true);
        Ok(entry)
    }

    /// `n8n_connect`'s work: the address and key checked, then tested and
    /// kept. The key goes nowhere but n8n and the store.
    pub fn connect(&self, url: &str, key: &str) -> Result<Entry, String> {
        let base = base_url(url)?;
        let key = key.trim();
        if !plain_key(key) {
            return Err(
                "That doesn't look like an n8n API key. Copy it again from n8n's Settings › n8n API."
                    .into(),
            );
        }
        let conn = Conn::new(base.clone(), key.to_string());
        self.connect_with(base, key, &conn)
    }
}

/// What Connect's test call says: fine, or why nothing was saved.
pub fn connect_check(reply: &Result<Reply, String>, host: &str) -> Result<(), String> {
    match (judge(reply), reply) {
        (Read::Ok, _) => Ok(()),
        (Read::BadKey, _) => Err("n8n refused that key. Make a new one in n8n under Settings › n8n API.".into()),
        (_, Err(_)) => Err(format!("Can't reach n8n at {host}. Check the address, and that it's up and on your tailnet. Nothing was saved.")),
        (_, Ok(r)) if r.status == 200 => Err(format!("{host} answered with a web page, not n8n's API. Nothing was saved.")),
        (_, Ok(r)) if r.status == 404 => Err(format!("{host} has no n8n API at /api/v1. Check the address, and that the public API is on. Nothing was saved.")),
        (_, Ok(r)) => Err(format!("n8n at {host} answered {}. Nothing was saved.", r.status)),
    }
}

pub(crate) async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
}

// ---- Commands ----

/// Test the address and key with one call, then keep them. Connecting the
/// same address again replaces its key.
#[tauri::command]
pub async fn n8n_connect(url: String, key: String) -> Result<Entry, String> {
    blocking(move || global().connect(&url, &key)).await
}

/// The instances, without their keys.
#[tauri::command]
pub fn n8n_instances() -> Vec<Entry> {
    global().entries()
}

/// Forget an instance and its key.
#[tauri::command]
pub async fn n8n_remove(id: String) -> Result<(), String> {
    blocking(move || global().forget(&id)).await
}

/// The instance as last read, or None before its first read.
#[tauri::command]
pub fn n8n_snapshot(id: String) -> Option<Snapshot> {
    global().snapshot(&id)
}

/// The Pipelines page opened (read every 15 s) or closed (every 60 s).
#[tauri::command]
pub fn n8n_watch(open: bool) {
    global().watch(open);
}

/// Read it again now.
#[tauri::command]
pub fn n8n_refresh(id: String) {
    global().read_soon(&id, false);
}
