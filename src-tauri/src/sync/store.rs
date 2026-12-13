//! What main-branch sync keeps on a machine (S87), in the config folder
//! beside session health's file, one per daemon: the machine's switch (on
//! unless turned off), each project's Default · On · Off, and how each
//! project's last sync went. The serve and the desktop app share it, and a
//! lock file per repo keeps the two from syncing one repo at once.

use crate::health::lease;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs::File;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// How one project's last sync went.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Last {
    pub branch: Option<String>,
    /// "synced" (moved), "current" (nothing to move) or "skipped".
    pub state: String,
    /// Why it was skipped: check.rs's Refusal.
    pub code: Option<String>,
    pub reason: Option<String>,
    /// Origin's commits it lacks, and its own origin lacks.
    pub behind: u32,
    pub ahead: u32,
    /// When it was last tried, and last found in step with origin, ms.
    pub tried_at: i64,
    pub synced_at: Option<i64>,
}

fn yes() -> bool {
    true
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Store {
    #[serde(default = "yes")]
    pub on: bool,
    /// Projects that chose On or Off, by repo path.
    #[serde(default)]
    pub modes: BTreeMap<String, String>,
    #[serde(default)]
    pub repos: BTreeMap<String, Last>,
}

impl Default for Store {
    fn default() -> Store {
        Store {
            on: true,
            modes: BTreeMap::new(),
            repos: BTreeMap::new(),
        }
    }
}

pub fn path(dir: &Path, key: &str) -> PathBuf {
    dir.join(format!("main-sync-{key}.json"))
}

pub fn read(path: &Path) -> Store {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

/// Change the file under its lock, written whole and renamed into place.
pub fn change(path: &Path, f: impl FnOnce(&mut Store)) -> Result<Store, String> {
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    lease::exclusive(&path.with_extension("json.lock"), || {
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

/// One repo's sync under way in this process; the OS lets go of it when the
/// process ends.
pub struct RepoLock(#[allow(dead_code)] File);

/// Take `repo`'s lock, waiting up to `wait` for another process's sync of
/// it to end; None if it doesn't in time.
pub fn lock_repo(dir: &Path, repo: &Path, wait: Duration) -> Option<RepoLock> {
    let _ = std::fs::create_dir_all(dir);
    let name = format!("main-sync-{}.lock", lease::daemon_key(repo));
    let file = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(dir.join(name))
        .ok()?;
    let until = Instant::now() + wait;
    loop {
        if lease::try_lock(&file) {
            return Some(RepoLock(file));
        }
        if Instant::now() >= until {
            return None;
        }
        std::thread::sleep(Duration::from_millis(200));
    }
}
