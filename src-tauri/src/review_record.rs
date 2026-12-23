//! Each thread's check before "done" as every copy of the app has it
//! (reviewShared.ts): one small file per thread on the machine the thread
//! runs on, kept as a lead's record is (lead_record.rs). It says which copy
//! is checking the thread now, so a finished turn is checked once, by an app
//! or by this machine's server, and what the last check found, so the others
//! show it. The page decides what a record says; here it's kept, and read
//! once more before a check or a reviewer runs (`claimed`).

use crate::health::lease;
use crate::lead_record::{now, off_main, read, write, Shown};
use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

/// A copy that hasn't said it's still checking for this long has stopped
/// (reviewShared.ts LEASE_MS).
const LEASE_MS: u64 = 60_000;
/// How often a claim is said again while its check runs here (BEAT_MS there).
const BEAT: Duration = Duration::from_secs(15);

fn dir() -> Result<PathBuf, String> {
    let key = lease::daemon_key(&nebula_core::paths::socket_path());
    Ok(crate::app_dirs::installed_config_dir()?.join(format!("reviews-{key}")))
}

#[derive(Serialize, Debug, PartialEq)]
pub struct One {
    agent: String,
    rev: u64,
    record: Value,
}

/// The records that changed, and this machine's clock (ms).
#[derive(Serialize, Debug, PartialEq)]
pub struct All {
    now: u64,
    records: Vec<One>,
}

/// Every thread's record past revision `since`. One that can't be read says
/// nothing new.
fn all(dir: &Path, since: u64, now: u64) -> Result<All, String> {
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return Ok(All {
                now,
                records: Vec::new(),
            })
        }
        Err(e) => return Err(format!("Couldn't read {}: {e}", dir.display())),
    };
    let mut records = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(agent) = name.to_str().and_then(|n| n.strip_suffix(".json")) else {
            continue;
        };
        if let Ok(Shown { rev, record, .. }) = read(dir, agent, now) {
            if rev > since {
                records.push(One {
                    agent: agent.to_string(),
                    rev,
                    record,
                });
            }
        }
    }
    records.sort_by_key(|r| r.rev);
    Ok(All { now, records })
}

/// Whether `copy` is the one checking `agent` now, by the thread's record.
fn claimed_in(dir: &Path, agent: Option<&str>, copy: Option<&str>, now: u64) -> bool {
    let (Some(agent), Some(copy)) = (agent, copy) else {
        return false;
    };
    let Ok(shown) = read(dir, agent, now) else {
        return false;
    };
    let doing = &shown.record["doing"];
    let at = doing["at"]
        .as_u64()
        .or_else(|| doing["at"].as_f64().map(|f| f as u64));
    doing["copy"].as_str() == Some(copy) && at.is_some_and(|at| now.abs_diff(at) < LEASE_MS)
}

/// Checks and the reviewer run only for the copy that claimed the thread
/// (review.rs): none that didn't, and none from before copies shared this.
pub fn claimed(agent: Option<&str>, copy: Option<&str>) -> bool {
    dir().is_ok_and(|d| claimed_in(&d, agent, copy, now()))
}

/// Say `copy` is still checking `agent`; false once the thread isn't its.
fn beat(dir: &Path, agent: &str, copy: &str, now: u64) -> bool {
    let Ok(Shown {
        rev, mut record, ..
    }) = read(dir, agent, now)
    else {
        return false;
    };
    if record["doing"]["copy"].as_str() != Some(copy) {
        return false;
    }
    record["doing"]["at"] = now.into();
    // Changed under it: looked at again at the next beat.
    let _ = write(dir, agent, rev, record, now);
    true
}

/// Keeps a claim alive until it's dropped.
pub struct Kept(Arc<AtomicBool>);

impl Drop for Kept {
    fn drop(&mut self) {
        self.0.store(true, Ordering::Relaxed);
    }
}

/// While a check or a reviewer runs on this machine, say here that its
/// copy is still at it: the copy itself may be an app on a Mac that went
/// to sleep, and nothing may start beside what still runs.
pub fn keep(agent: Option<String>, copy: Option<String>) -> Kept {
    let over = Arc::new(AtomicBool::new(false));
    if let (Some(agent), Some(copy), Ok(dir)) = (agent, copy, dir()) {
        let over = over.clone();
        std::thread::spawn(move || {
            let step = Duration::from_millis(250);
            let mut waited = Duration::ZERO;
            while !over.load(Ordering::Relaxed) {
                std::thread::sleep(step);
                waited += step;
                if waited >= BEAT {
                    waited = Duration::ZERO;
                    if !beat(&dir, &agent, &copy, now()) {
                        break;
                    }
                }
            }
        });
    }
    Kept(over)
}

#[tauri::command]
pub async fn review_record_read(agent: String) -> Result<Shown, String> {
    off_main(move || read(&dir()?, &agent, now())).await
}

#[tauri::command]
pub async fn review_record_write(agent: String, rev: u64, record: Value) -> Result<bool, String> {
    off_main(move || write(&dir()?, &agent, rev, record, now())).await
}

/// What changed since an app, or this machine's server, last looked.
#[tauri::command]
pub async fn review_records(since: u64) -> Result<All, String> {
    off_main(move || all(&dir()?, since, now())).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    struct Dir(PathBuf);
    impl Dir {
        fn new(name: &str) -> Dir {
            let dir =
                std::env::temp_dir().join(format!("obs-reviews-{name}-{}", std::process::id()));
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
    fn only_the_copy_that_claimed_a_thread_a_minute_ago_or_less_may_check_it() {
        let d = Dir::new("claim");
        assert!(!claimed_in(&d.0, Some("A"), Some("mac"), 1_000));
        let doing = json!({ "doing": { "copy": "mac", "since": 900, "at": 1_000 } });
        assert!(write(&d.0, "A", 0, doing, 1_000).unwrap());
        assert!(claimed_in(&d.0, Some("A"), Some("mac"), 1_000));
        assert!(claimed_in(&d.0, Some("A"), Some("mac"), 60_999));
        // Not another copy, another thread, one that names neither, or a claim gone quiet.
        assert!(!claimed_in(&d.0, Some("A"), Some("pc"), 1_000));
        assert!(!claimed_in(&d.0, Some("B"), Some("mac"), 1_000));
        assert!(!claimed_in(&d.0, Some("A"), None, 1_000));
        assert!(!claimed_in(&d.0, None, Some("mac"), 1_000));
        assert!(!claimed_in(&d.0, Some("../A"), Some("mac"), 1_000));
        assert!(!claimed_in(&d.0, Some("A"), Some("mac"), 61_000));
        // Settled: nobody's.
        let rev = read(&d.0, "A", 0).unwrap().rev;
        assert!(write(&d.0, "A", rev, json!({ "settled": 900 }), 2_000).unwrap());
        assert!(!claimed_in(&d.0, Some("A"), Some("mac"), 2_000));
    }

    #[test]
    fn a_claim_is_said_again_for_its_copy_and_no_other() {
        let d = Dir::new("beat");
        let doing = json!({ "rec": { "state": "passed" }, "doing": { "copy": "mac", "since": 900, "at": 1_000 } });
        assert!(write(&d.0, "A", 0, doing, 1_000).unwrap());
        assert!(beat(&d.0, "A", "mac", 50_000));
        assert_eq!(
            read(&d.0, "A", 0).unwrap().record,
            json!({ "rec": { "state": "passed" }, "doing": { "copy": "mac", "since": 900, "at": 50_000 } })
        );
        assert!(claimed_in(&d.0, Some("A"), Some("mac"), 100_000));
        // Taken by another copy, or settled: left as it is.
        assert!(!beat(&d.0, "A", "pc", 60_000));
        assert!(!beat(&d.0, "B", "mac", 60_000));
        assert_eq!(read(&d.0, "A", 0).unwrap().record["doing"]["at"], 50_000);
        assert_eq!(read(&d.0, "B", 0).unwrap().rev, 0);
    }

    #[test]
    fn a_look_gets_the_records_changed_since_the_last_one() {
        let d = Dir::new("all");
        assert_eq!(
            all(&d.0, 0, 5).unwrap(),
            All {
                now: 5,
                records: vec![]
            }
        );
        assert!(write(&d.0, "A", 0, json!({ "settled": 1 }), 100).unwrap());
        assert!(write(&d.0, "B", 0, json!({ "settled": 2 }), 200).unwrap());
        std::fs::write(d.0.join("notes.txt"), "x").unwrap();
        let both = all(&d.0, 0, 300).unwrap();
        assert_eq!(
            both.records,
            vec![
                One {
                    agent: "A".into(),
                    rev: 100,
                    record: json!({ "settled": 1 })
                },
                One {
                    agent: "B".into(),
                    rev: 200,
                    record: json!({ "settled": 2 })
                },
            ]
        );
        let later = all(&d.0, 100, 300).unwrap();
        assert_eq!(later.records.len(), 1);
        assert_eq!(later.records[0].agent, "B");
        assert_eq!(all(&d.0, 200, 300).unwrap().records, vec![]);
    }
}
