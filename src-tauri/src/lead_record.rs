//! What was carried out for each lead (leadRecord.ts), one small file per
//! lead on the machine the lead runs on, so every copy of the app goes by the
//! same one: the installed app, Observatory Dev and Live, and, for a lead on
//! another machine, that machine's `observatory serve` on their behalf. The
//! files are in the installed app's folder whichever build this is, with the
//! daemon's key in the folder's name, so a sandbox has its own.
//!
//! The page decides what a record says; this only makes sure that one change
//! is made at a time (a write names the revision it read, and is turned down
//! when the file has moved on) and that a change is on disk before the page
//! acts on it.

use crate::health::lease;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// Far more than a record holds.
const MOST: usize = 512 * 1024;
/// How long to wait for another process's change to end.
const WAIT: Duration = Duration::from_secs(5);

#[derive(Serialize, Deserialize, Default)]
struct Kept {
    rev: u64,
    record: Value,
}

/// A record as it is now, and this machine's clock (ms), which is the one
/// that says how long ago a copy of the app was last there.
#[derive(Serialize, Debug, PartialEq)]
pub struct Shown {
    pub(crate) rev: u64,
    pub(crate) now: u64,
    pub(crate) record: Value,
}

fn file(dir: &Path, lead: &str) -> Result<PathBuf, String> {
    let plain = |c: char| c.is_ascii_alphanumeric() || c == '-' || c == '_';
    if lead.is_empty() || lead.len() > 64 || !lead.chars().all(plain) {
        return Err("That isn't a thread's id.".into());
    }
    Ok(dir.join(format!("{lead}.json")))
}

/// The file's record; none, at revision 0, when there's no file or it can't
/// be made out. One that's there but can't be opened is an error instead: it
/// may well say something.
fn kept(path: &Path) -> Result<Kept, String> {
    match std::fs::read(path) {
        Ok(text) => Ok(serde_json::from_slice(&text).unwrap_or_default()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Kept::default()),
        Err(e) => Err(format!("Couldn't read {}: {e}", path.display())),
    }
}

/// Written whole and renamed into place; there once this returns, even if the
/// machine goes down next.
pub(crate) fn put(path: &Path, text: &[u8]) -> std::io::Result<()> {
    let tmp = path.with_extension("json.tmp");
    let mut out = std::fs::File::create(&tmp)?;
    out.write_all(text)?;
    out.sync_all()?;
    std::fs::rename(&tmp, path)?;
    if let Some(dir) = path.parent() {
        std::fs::File::open(dir)?.sync_all()?;
    }
    Ok(())
}

pub fn read(dir: &Path, lead: &str, now: u64) -> Result<Shown, String> {
    let Kept { rev, record } = kept(&file(dir, lead)?)?;
    Ok(Shown { rev, now, record })
}

/// Write `record` if the file is still at `rev`. False when it isn't: another
/// copy changed it first.
pub fn write(dir: &Path, lead: &str, rev: u64, record: Value, now: u64) -> Result<bool, String> {
    let path = file(dir, lead)?;
    let failed = |e: std::io::Error| format!("Couldn't write {}: {e}", path.display());
    std::fs::create_dir_all(dir).map_err(failed)?;
    let lock = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(path.with_extension("json.lock"))
        .map_err(failed)?;
    // Let go of as the file closes.
    let until = Instant::now() + WAIT;
    while !lease::try_lock(&lock) {
        if Instant::now() >= until {
            return Err(format!("{} is in use", path.display()));
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    if kept(&path)?.rev != rev {
        return Ok(false);
    }
    // From the clock, so a file that was lost never comes back to a revision
    // some copy still knows.
    let next = Kept {
        rev: now.max(rev + 1),
        record,
    };
    let text = serde_json::to_vec(&next).map_err(|e| e.to_string())?;
    if text.len() > MOST {
        return Err("That lead's record is too long.".into());
    }
    put(&path, &text).map_err(failed)?;
    Ok(true)
}

/// The threads whose record was written in the last day: a copy of the app has
/// them as leads, and says so in it every few seconds while it's open. For a
/// machine where no desktop app runs, whose scopes.json never lists any.
fn led_lately(dir: &Path) -> Vec<String> {
    const LATELY: Duration = Duration::from_secs(24 * 60 * 60);
    let lately = |e: &std::fs::DirEntry| {
        let at = e.metadata().ok()?.modified().ok()?;
        // One dated ahead by a clock since put back is as good as now.
        Some(at.elapsed().unwrap_or_default() < LATELY)
    };
    let all = std::fs::read_dir(dir).into_iter().flatten().flatten();
    all.filter(|e| lately(e) == Some(true))
        .filter_map(|e| Some(e.file_name().to_str()?.strip_suffix(".json")?.to_string()))
        // `<lead>-acts` is another of the same lead's.
        .filter(|id| id.chars().all(|c| c.is_ascii_alphanumeric()))
        .collect()
}

/// The leads on this machine, by their records.
pub(crate) fn led_here() -> Vec<String> {
    dir().map_or_else(|_| Vec::new(), |d| led_lately(&d))
}

fn dir() -> Result<PathBuf, String> {
    let key = lease::daemon_key(&nebula_core::paths::socket_path());
    Ok(crate::app_dirs::installed_config_dir()?.join(format!("leads-{key}")))
}

pub(crate) fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

pub(crate) async fn off_main<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn lead_record_read(lead: String) -> Result<Shown, String> {
    off_main(move || read(&dir()?, &lead, now())).await
}

#[tauri::command]
pub async fn lead_record_write(lead: String, rev: u64, record: Value) -> Result<bool, String> {
    off_main(move || write(&dir()?, &lead, rev, record, now())).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// A fresh folder of its own, removed when the test is done.
    struct Dir(PathBuf);
    impl Dir {
        fn new(name: &str) -> Dir {
            let dir = std::env::temp_dir().join(format!("obs-lead-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            Dir(dir)
        }
    }
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn a_change_made_from_an_older_look_is_turned_down_and_leaves_the_file() {
        let d = Dir::new("stale");
        let none = read(&d.0, "L", 7).unwrap();
        assert_eq!((none.rev, none.now, none.record), (0, 7, Value::Null));
        assert!(write(&d.0, "L", 0, json!({"by": "one"}), 100).unwrap());
        assert!(!write(&d.0, "L", 0, json!({"by": "two"}), 101).unwrap());
        let is = read(&d.0, "L", 200).unwrap();
        assert_eq!((is.rev, is.record), (100, json!({"by": "one"})));
        // A clock set back still moves it on.
        assert!(write(&d.0, "L", 100, json!({"by": "three"}), 5).unwrap());
        assert_eq!(read(&d.0, "L", 200).unwrap().rev, 101);
    }

    #[test]
    fn of_many_writes_at_once_from_one_look_exactly_one_goes() {
        let d = Dir::new("race");
        let went: usize = std::thread::scope(|s| {
            let all: Vec<_> = (0..12)
                .map(|i| {
                    let dir = &d.0;
                    s.spawn(move || write(dir, "L", 0, json!({ "by": i }), 100 + i).unwrap())
                })
                .collect();
            all.into_iter().map(|t| t.join().unwrap() as usize).sum()
        });
        assert_eq!(went, 1);
    }

    #[test]
    fn a_broken_file_is_no_record_and_a_lost_one_never_reuses_a_revision() {
        let d = Dir::new("broken");
        assert!(write(&d.0, "L", 0, json!({"a": 1}), 100).unwrap());
        std::fs::write(d.0.join("L.json"), "{\"rev\": 1").unwrap();
        assert_eq!(read(&d.0, "L", 0).unwrap().record, Value::Null);
        assert!(!write(&d.0, "L", 100, json!({"a": 2}), 150).unwrap());
        assert!(write(&d.0, "L", 0, json!({"a": 3}), 150).unwrap());
        assert!(!write(&d.0, "L", 100, json!({"a": 4}), 160).unwrap());
    }

    #[test]
    fn a_record_that_cant_be_opened_is_an_error_not_an_empty_one() {
        let d = Dir::new("shut");
        std::fs::create_dir_all(d.0.join("L.json")).unwrap();
        assert!(read(&d.0, "L", 0).is_err());
        assert!(write(&d.0, "L", 0, json!({}), 1).is_err());
    }

    #[test]
    fn a_lead_is_known_by_its_record_until_a_day_after_its_last() {
        let d = Dir::new("lately");
        assert!(led_lately(&d.0).is_empty());
        for lead in ["L1", "L1-acts", "L2"] {
            assert!(write(&d.0, lead, 0, json!({}), 1).unwrap());
        }
        std::fs::write(d.0.join("rules.mjs"), "").unwrap();
        let old = std::fs::File::options()
            .write(true)
            .open(d.0.join("L2.json"));
        let then = std::time::SystemTime::now() - Duration::from_secs(25 * 60 * 60);
        old.unwrap().set_modified(then).unwrap();
        assert_eq!(led_lately(&d.0), ["L1"]);
    }

    #[test]
    fn only_a_threads_id_names_a_file() {
        let d = Dir::new("names");
        for lead in ["", "../scopes", "a/b", "a.b", "a b", &"x".repeat(65)] {
            assert!(read(&d.0, lead, 0).is_err(), "{lead}");
            assert!(write(&d.0, lead, 0, json!({}), 1).is_err(), "{lead}");
        }
        assert!(read(&d.0, "01M9YME9WHJV6H7ZVDEVBSH3WE", 0).is_ok());
    }
}
