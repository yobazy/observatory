//! What a machine's serve goes by when it acts for the leads here, in one
//! file: its switch, and what each app last said (their project cards, your
//! budgets, words of yours that wait). The rules read it (leadHand.ts); here
//! it's only kept. And beside it, in a file of its own that changes every few
//! seconds, how the acting is going.

use crate::health::lease;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};

/// An app's word is kept this long after its last: one that's gone for good
/// shouldn't speak for a lead for ever.
const KEEP_MS: i64 = 60 * 24 * 60 * 60_000;
/// Far more than an app's cards hold.
const MOST: usize = 4 * 1024 * 1024;
/// Acting that hasn't been heard of for this long has stopped.
pub const FRESH_MS: i64 = 30_000;

/// One app's word: `client` and `at` for this file, the rest for the rules.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Note {
    pub client: String,
    #[serde(default)]
    pub at: i64,
    #[serde(flatten)]
    pub rest: serde_json::Map<String, Value>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Store {
    pub off: bool,
    pub notes: Vec<Note>,
}

impl Store {
    /// Each app's last word takes the place of its one before, but for what
    /// it doesn't know yet: what was spent elsewhere, while it's added up.
    pub fn noted(&mut self, mut note: Note) {
        if !note.rest.contains_key("spent") {
            let was = self.notes.iter().find(|n| n.client == note.client);
            if let Some(spent) = was.and_then(|n| n.rest.get("spent")) {
                note.rest.insert("spent".into(), spent.clone());
            }
        }
        self.notes
            .retain(|n| n.client != note.client && note.at - n.at < KEEP_MS);
        self.notes.push(note);
    }
}

/// A lead that's acted for, and the level it's done by.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Led {
    pub id: String,
    pub level: i64,
}

/// What the rules say every few seconds.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Beat {
    pub leads: Vec<Led>,
    /// What it has begun: lines being carried out, messages to type, tasks to start.
    pub left: u64,
}

/// How it's going, as the serve last wrote it.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Going {
    /// When these rules were started, and when they were last there (ms).
    pub since: Option<i64>,
    pub seen: Option<i64>,
    pub beat: Beat,
    /// Why they aren't running, when they should be, and when that was said.
    pub why: Option<String>,
    pub at: i64,
}

pub fn path(dir: &Path, key: &str) -> PathBuf {
    dir.join(format!("leadhand-{key}.json"))
}

fn going_path(dir: &Path, key: &str) -> PathBuf {
    dir.join(format!("leadhand-{key}.going"))
}

/// What the file holds; none yet is a fresh start. One that can't be made
/// out is an error: it may well have said to leave the leads alone.
pub fn read(path: &Path) -> Result<Store, String> {
    match std::fs::read(path) {
        Ok(text) => serde_json::from_slice(&text)
            .map_err(|e| format!("{} can't be made out: {e}", path.display())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Store::default()),
        Err(e) => Err(format!("Couldn't read {}: {e}", path.display())),
    }
}

fn put(path: &Path, text: &[u8]) -> std::io::Result<()> {
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, text)?;
    std::fs::rename(&tmp, path)
}

/// Change the file under its lock; written whole and renamed into place.
pub fn change(path: &Path, f: impl FnOnce(&mut Store)) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    lease::exclusive(&path.with_extension("json.lock"), || {
        let mut store = read(path)?;
        f(&mut store);
        let text = serde_json::to_vec(&store).map_err(|e| e.to_string())?;
        if text.len() > MOST {
            return Err("that's more than the apps have to say".into());
        }
        crate::lead_record::put(path, &text)
            .map_err(|e| format!("Couldn't write {}: {e}", path.display()))
    })
}

/// The switch, as you set it. A file that can't be made out is begun again:
/// your word on it is the newest there is, and the apps say theirs again.
pub fn switch(path: &Path, on: bool) -> Result<(), String> {
    if read(path).is_err() {
        lease::exclusive(&path.with_extension("json.lock"), || {
            crate::lead_record::put(path, b"{}").map_err(|e| e.to_string())
        })?;
    }
    change(path, |s| s.off = !on)
}

pub fn going(dir: &Path, key: &str) -> Going {
    std::fs::read(going_path(dir, key))
        .ok()
        .and_then(|t| serde_json::from_slice(&t).ok())
        .unwrap_or_default()
}

pub fn set_going(dir: &Path, key: &str, g: &Going) {
    let text = serde_json::to_vec(g).unwrap_or_default();
    if let Err(e) = put(&going_path(dir, key), &text) {
        eprintln!("observatory serve: can't say how the leads' rules are going: {e}");
    }
}
