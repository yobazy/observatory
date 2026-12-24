//! What session health keeps on a machine (S85), in the config folder beside
//! desktop.json, one file per daemon: the two switches (both on unless
//! turned off), each thread's opt-outs, the compactions it ran, and each
//! usage-limit stop's auto-continue. The serve and the desktop app share it:
//! the one holding the lease writes what it did, either writes a switch, and
//! both read it back when it changes.

use super::lease;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// Compactions kept per thread.
const KEEP: usize = 20;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ThreadOpts {
    pub no_compact: bool,
    pub no_continue: bool,
}

/// One idle compaction: when Claude Code logged it, and the context's size
/// before and after (after is a guess until the next request).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Compaction {
    pub at: i64,
    pub before: u64,
    pub after: u64,
    #[serde(default)]
    pub estimated: bool,
    /// When `/compact` was typed.
    pub sent_at: i64,
}

/// A `/compact` typed, waiting for Claude Code to log it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Pending {
    pub sent_at: i64,
    pub before: u64,
}

/// A thread stopped at a usage limit, and its auto-continue.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Continue {
    /// When it stopped (the key: one continue per stop).
    pub stop_at: i64,
    /// The limit's line.
    pub text: String,
    /// When the limit resets (by its line, else by the plan's full window),
    /// and when it's continued, ms. Both 0 while that isn't known: a number
    /// either way, so an older build can still read the file.
    pub reset_at: i64,
    pub at: i64,
    /// "scheduled", "unknown" (no reset time yet, so not scheduled), "sent"
    /// or "skipped".
    pub state: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub why: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sent_at: Option<i64>,
    /// When the plan was first read after the stop with nothing full: a
    /// window that fills later isn't what stopped the thread.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub empty_at: Option<i64>,
    /// When the plan was last read as full since the stop, and first read
    /// with room after that: the limit reset by then, whatever its line says.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub full_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub freed_at: Option<i64>,
}

fn yes() -> bool {
    true
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Store {
    #[serde(default = "yes")]
    pub idle_compaction: bool,
    #[serde(default = "yes")]
    pub auto_continue: bool,
    #[serde(default)]
    pub threads: BTreeMap<String, ThreadOpts>,
    #[serde(default)]
    pub compactions: BTreeMap<String, Vec<Compaction>>,
    #[serde(default)]
    pub pending: BTreeMap<String, Pending>,
    /// The cache (its request's time) each thread was compacted for.
    #[serde(default)]
    pub compacted_for: BTreeMap<String, i64>,
    #[serde(default)]
    pub continues: BTreeMap<String, Continue>,
}

impl Default for Store {
    fn default() -> Store {
        Store {
            idle_compaction: true,
            auto_continue: true,
            threads: BTreeMap::new(),
            compactions: BTreeMap::new(),
            pending: BTreeMap::new(),
            compacted_for: BTreeMap::new(),
            continues: BTreeMap::new(),
        }
    }
}

impl Store {
    pub fn opts(&self, agent: &str) -> ThreadOpts {
        self.threads.get(agent).cloned().unwrap_or_default()
    }

    pub fn add_compaction(&mut self, agent: &str, c: Compaction) {
        let list = self.compactions.entry(agent.to_string()).or_default();
        if list.iter().any(|x| x.at == c.at) {
            return;
        }
        list.push(c);
        if list.len() > KEEP {
            list.remove(0);
        }
    }

    /// Forget threads the daemon no longer has.
    pub fn keep_only(&mut self, alive: &dyn Fn(&str) -> bool) {
        self.threads.retain(|k, _| alive(k));
        self.compactions.retain(|k, _| alive(k));
        self.pending.retain(|k, _| alive(k));
        self.compacted_for.retain(|k, _| alive(k));
        self.continues.retain(|k, _| alive(k));
    }
}

/// The file for the daemon `key`, in `dir`.
pub fn path(dir: &Path, key: &str) -> PathBuf {
    dir.join(format!("session-health-{key}.json"))
}

/// What the file holds; the defaults when there's none or it's unreadable.
pub fn read(path: &Path) -> Store {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

/// Change the file, locked against the other process for the read and the
/// write, written whole and renamed into place. Answers what it now holds.
pub fn change(path: &Path, f: impl FnOnce(&mut Store)) -> Result<Store, String> {
    let lock = path.with_extension("json.lock");
    lease::exclusive(&lock, || {
        let mut store = read(path);
        let before = store.clone();
        f(&mut store);
        if store != before {
            let text = serde_json::to_string_pretty(&store).map_err(|e| e.to_string())?;
            let tmp = path.with_extension("json.tmp");
            std::fs::write(&tmp, text)
                .map_err(|e| format!("Couldn't write {}: {e}", tmp.display()))?;
            std::fs::rename(&tmp, path).map_err(|e| e.to_string())?;
        }
        Ok(store)
    })
}

/// When the file last changed, to read it again only then.
pub fn stamp(path: &Path) -> Option<std::time::SystemTime> {
    std::fs::metadata(path).and_then(|m| m.modified()).ok()
}
