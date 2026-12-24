//! Session health (S85), as Orca does it: how full each thread's context is,
//! compacting an idle Claude thread before its one-hour prompt cache goes,
//! and continuing a thread stopped at a usage limit once the limit resets.
//!
//! It runs in Rust, in `observatory serve` and in the desktop app alike
//! (watch.rs), so it goes on with the laptop closed: pc's serve is always
//! on. Both read the logs for the meter; only the holder of the machine's
//! lease (lease.rs: the serve when one runs for that daemon, else the app)
//! types into a terminal. What it did and the switches are kept in one file
//! the two share (store.rs). The apps read it with the commands below and
//! hear `observatory://health` when a thread's health changes.

pub mod context;
pub mod lease;
pub mod limit_menu;
pub mod limit_open;
pub mod limit_stop;
pub mod plan;
pub mod rules;
pub mod screen;
pub mod store;
pub mod terminal;
pub mod watch;

#[cfg(test)]
mod continue_tests;
#[cfg(test)]
mod limit_menu_tests;
#[cfg(test)]
mod limit_open_tests;
#[cfg(test)]
mod limit_stop_tests;
#[cfg(test)]
mod plan_reset_tests;
#[cfg(test)]
mod screen_tests;
#[cfg(test)]
mod tests;

use crate::daemon::Sink;
use crate::limits::{self, full, full::Room};
use context::ThreadContext;
use limit_open::{Claims, Opened};
use limit_stop::{Left, LimitStop};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use store::{Compaction, Continue, Store};
use terminal::{One, Terminals};

pub const EVENT: &str = "observatory://health";

/// One thread's health, as the apps show it.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadHealth {
    pub agent: String,
    pub context: Option<ThreadContext>,
    pub compactions: Vec<Compaction>,
    #[serde(rename = "continue")]
    pub cont: Option<Continue>,
    /// It's stopped at a usage limit, and how that stands now.
    pub limit: Option<LimitStop>,
    pub no_compact: bool,
    pub no_continue: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub idle_compaction: bool,
    pub auto_continue: bool,
    /// Who acts on this machine's threads now: "serve", "app", or none.
    pub runner: Option<&'static str>,
}

/// A thread stopped at a limit, with what its plan is read by.
#[derive(Clone, Debug)]
pub struct Stopped {
    pub kind: String,
    /// The reset its message names, ms.
    pub printed: Option<i64>,
    pub on_fable: bool,
    /// When its plan was last read as full since it stopped.
    pub full_at: Option<i64>,
    pub shown: LimitStop,
}

/// What this process knows: the contexts its watcher read, where the store
/// is, and who hears changes.
pub struct Health {
    pub dir: PathBuf,
    pub key: String,
    contexts: Mutex<HashMap<String, ThreadContext>>,
    stops: Mutex<HashMap<String, Stopped>>,
    /// The watcher's connection, while it has one.
    terminals: Mutex<Option<Arc<Terminals>>>,
    sinks: Mutex<Vec<(u64, Arc<dyn Sink>)>>,
    next: AtomicU64,
    /// The store as last read, and the file's stamp then.
    cached: Mutex<(Option<std::time::SystemTime>, Store)>,
    /// What each thread's health was when last said, to say only changes.
    said: Mutex<HashMap<String, ThreadHealth>>,
}

pub fn global() -> &'static Health {
    static G: OnceLock<Health> = OnceLock::new();
    G.get_or_init(|| {
        let dir = crate::app_dirs::config_dir().unwrap_or_else(|_| std::env::temp_dir());
        Health::new(dir, lease::daemon_key(&nebula_core::paths::socket_path()))
    })
}

impl Health {
    pub fn new(dir: PathBuf, key: String) -> Health {
        Health {
            dir,
            key,
            contexts: Mutex::new(HashMap::new()),
            stops: Mutex::new(HashMap::new()),
            terminals: Mutex::new(None),
            sinks: Mutex::new(Vec::new()),
            next: AtomicU64::new(1),
            cached: Mutex::new((None, Store::default())),
            said: Mutex::new(HashMap::new()),
        }
    }

    pub fn store_path(&self) -> PathBuf {
        store::path(&self.dir, &self.key)
    }

    /// The store, read again only when its file changed.
    pub fn store(&self) -> Store {
        let path = self.store_path();
        let stamp = store::stamp(&path);
        let mut cached = self.cached.lock().unwrap_or_else(|e| e.into_inner());
        if cached.0 != stamp || stamp.is_none() {
            *cached = (stamp, store::read(&path));
        }
        cached.1.clone()
    }

    pub fn change(&self, f: impl FnOnce(&mut Store)) -> Result<Store, String> {
        let s = store::change(&self.store_path(), f)?;
        let mut cached = self.cached.lock().unwrap_or_else(|e| e.into_inner());
        *cached = (store::stamp(&self.store_path()), s.clone());
        Ok(s)
    }

    pub fn set_context(&self, agent: &str, ctx: Option<ThreadContext>) {
        let mut map = self.contexts.lock().unwrap_or_else(|e| e.into_inner());
        match ctx {
            Some(c) => drop(map.insert(agent.to_string(), c)),
            None => drop(map.remove(agent)),
        }
    }

    pub fn context(&self, agent: &str) -> Option<ThreadContext> {
        let map = self.contexts.lock().unwrap_or_else(|e| e.into_inner());
        map.get(agent).cloned()
    }

    pub fn lend(&self, terminals: Option<Arc<Terminals>>) {
        *self.terminals.lock().unwrap_or_else(|e| e.into_inner()) = terminals;
    }

    fn stopped(&self, agent: &str) -> Option<Stopped> {
        let map = self.stops.lock().unwrap_or_else(|e| e.into_inner());
        map.get(agent).cloned()
    }

    /// Whether `agent`'s log ends on a usage limit: nebula still has it running.
    pub fn at_limit(&self, agent: &str) -> bool {
        self.stopped(agent).is_some()
    }

    /// `agent` is stopped at a limit so, or isn't.
    pub fn set_stopped(&self, agent: &str, it: Option<Stopped>, store: &Store, now: i64) {
        let Some(mut it) = it else {
            let mut map = self.stops.lock().unwrap_or_else(|e| e.into_inner());
            map.remove(agent);
            return;
        };
        let was = self.stopped(agent).filter(|w| w.shown.at == it.shown.at);
        let kept = store.continues.get(agent);
        let kept = kept.filter(|c| c.stop_at == it.shown.at);
        it.full_at = was
            .and_then(|w| w.full_at)
            .max(kept.and_then(|c| c.full_at));
        self.read_plan(&mut it, now);
        let mut map = self.stops.lock().unwrap_or_else(|e| e.into_inner());
        map.insert(agent.to_string(), it);
    }

    /// What `it`'s plan has left, as last read, noted on it.
    fn read_plan(&self, it: &mut Stopped, now: i64) -> Left {
        let room = room_of(it);
        if let Room::Full { read, .. } = room {
            it.full_at = Some(read);
        }
        let left = limit_stop::left(room, it.shown.at, it.printed, it.full_at, now);
        (it.shown.full, it.shown.until) = match left {
            Left::Room => (Some(false), None),
            Left::Full(until) => (Some(true), until),
            Left::Unknown => (None, None),
        };
        left
    }

    /// How the plan `agent` stopped at reads now.
    pub fn room(&self, agent: &str) -> Room {
        self.stopped(agent).map_or(Room::Unknown, |s| room_of(&s))
    }

    fn left(&self, agent: &str) -> Left {
        let now = chrono::Utc::now().timestamp_millis();
        self.stopped(agent)
            .map_or(Left::Unknown, |mut s| self.read_plan(&mut s, now))
    }

    /// Close `agent`'s limit menu, with `left` in its plan (limit_open.rs).
    pub async fn open_menu(&self, term: &Terminals, agent: &str, left: Left) -> Opened {
        let can = |t| limit_stop::may_have_menu(&t);
        if !term.thread(agent).is_some_and(can) {
            return Opened::None;
        }
        let claims = Claims::new(&self.dir, &self.key);
        let stopped = self.stopped(agent).is_some();
        limit_open::open(&One(term, agent), &claims, agent, left, stopped).await
    }

    pub fn of(&self, agent: &str, store: &Store) -> ThreadHealth {
        let opts = store.opts(agent);
        ThreadHealth {
            agent: agent.to_string(),
            context: self.context(agent),
            compactions: store.compactions.get(agent).cloned().unwrap_or_default(),
            cont: store.continues.get(agent).cloned(),
            limit: self.stopped(agent).map(|s| s.shown),
            no_compact: opts.no_compact,
            no_continue: opts.no_continue,
        }
    }

    /// Every thread with anything to say, or those named.
    pub fn all(&self, agents: Option<Vec<String>>) -> Vec<ThreadHealth> {
        let store = self.store();
        let ids = agents.unwrap_or_else(|| {
            let mut ids: Vec<String> = self
                .contexts
                .lock()
                .map(|m| m.keys().cloned().collect())
                .unwrap_or_default();
            ids.extend(self.stops.lock().iter().flat_map(|m| m.keys().cloned()));
            ids.extend(store.compactions.keys().cloned());
            ids.extend(store.continues.keys().cloned());
            ids.extend(store.threads.keys().cloned());
            ids.sort();
            ids.dedup();
            ids
        });
        ids.iter().map(|a| self.of(a, &store)).collect()
    }

    pub fn settings(&self) -> Settings {
        let s = self.store();
        Settings {
            idle_compaction: s.idle_compaction,
            auto_continue: s.auto_continue,
            runner: lease::holder(&self.dir, &self.key).map(lease::Role::name),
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

    /// Say `agent`'s health to everyone listening, if it changed.
    pub fn say(&self, agent: &str, store: &Store) {
        let now = self.of(agent, store);
        {
            let mut said = self.said.lock().unwrap_or_else(|e| e.into_inner());
            if said.get(agent) == Some(&now) {
                return;
            }
            said.insert(agent.to_string(), now.clone());
        }
        let payload = serde_json::to_value(&now).unwrap_or(Value::Null);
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

fn room_of(it: &Stopped) -> Room {
    limits::known(&it.kind, limits::shared())
        .map_or(Room::Unknown, |p| full::room(&p, it.shown.at, it.on_fable))
}

// ---- the commands, for the app (lib.rs) and the serve (serve/commands.rs) ----

/// How full one thread's context is, or null when its log says nothing yet.
#[tauri::command]
pub fn thread_context(agent: String) -> Option<ThreadContext> {
    global().context(&agent)
}

/// Every thread's health (or the threads named), for a list.
#[tauri::command]
pub fn threads_health(agents: Option<Vec<String>>) -> Vec<ThreadHealth> {
    global().all(agents)
}

#[tauri::command]
pub fn thread_health(agent: String) -> ThreadHealth {
    let g = global();
    g.of(&agent, &g.store())
}

#[tauri::command]
pub fn session_health_settings() -> Settings {
    global().settings()
}

/// Turn idle compaction or auto-continue on or off for the machine.
#[tauri::command]
pub fn set_session_health(
    idle_compaction: Option<bool>,
    auto_continue: Option<bool>,
) -> Result<Settings, String> {
    let g = global();
    let store = g.change(|s| {
        if let Some(on) = idle_compaction {
            s.idle_compaction = on;
        }
        if let Some(on) = auto_continue {
            s.auto_continue = on;
            for c in s.continues.values_mut() {
                plan::switch(c, on, "off");
            }
        }
    })?;
    for agent in store.continues.keys() {
        g.say(agent, &store);
    }
    Ok(g.settings())
}

/// One thread's opt-outs: "Don't auto-continue", "Don't compact".
#[tauri::command]
pub fn set_thread_health(
    agent: String,
    no_compact: Option<bool>,
    no_continue: Option<bool>,
) -> Result<ThreadHealth, String> {
    if agent.is_empty() || agent.len() > 128 {
        return Err("Which thread?".into());
    }
    let g = global();
    let store = g.change(|s| {
        let opts = s.threads.entry(agent.clone()).or_default();
        if let Some(v) = no_compact {
            opts.no_compact = v;
        }
        if let Some(v) = no_continue {
            opts.no_continue = v;
            if let Some(c) = s.continues.get_mut(&agent) {
                plan::switch(c, !v, "off for this thread");
            }
        }
        if s.threads.get(&agent) == Some(&store::ThreadOpts::default()) {
            s.threads.remove(&agent);
        }
    })?;
    g.say(&agent, &store);
    Ok(g.of(&agent, &store))
}

/// Before a message is typed into `agent`: close its usage-limit menu if one
/// is up and its plan has room again. With `look`, only say whether one is up.
#[tauri::command]
pub async fn open_limit_menu(agent: String, look: Option<bool>) -> Result<Opened, String> {
    let g = global();
    let term = {
        let lent = g.terminals.lock().unwrap_or_else(|e| e.into_inner());
        lent.clone()
            .ok_or("Session health isn't connected to nebula yet.")?
    };
    if look == Some(true) {
        return Ok(match term.at_menu(&agent).await {
            Some(true) => Opened::Full { until: None },
            Some(false) => Opened::None,
            None => Opened::Odd {
                why: limit_open::UNREAD.into(),
            },
        });
    }
    let got = g.open_menu(&term, &agent, g.left(&agent)).await;
    if !matches!(got, Opened::Full { .. }) {
        return Ok(got);
    }
    // It may have reset since the plan was read: read it again, as often as
    // its provider lets it be.
    limits::look("claude", limits::shared()).await;
    match g.left(&agent) {
        Left::Room => Ok(g.open_menu(&term, &agent, Left::Room).await),
        _ => Ok(got),
    }
}
