//! Decisions put away on this machine's threads, wherever that was done (the
//! phone's Decisions, the Mac's reader or Inbox), so that the number on the
//! phone's icon and its Decisions tab leave them out. Each is `agent:entry`,
//! or `agent:p<when>` for a prompt (waiting.ts, decisionKey()). One file for
//! every build here, as the leads' records are. A serve looks at it every
//! couple of seconds, since the app writes it from a process of its own, and
//! tells its phones of a change.

use crate::health::lease;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::Duration;
use tokio::sync::watch;

/// What a phone hears when the list changes: the whole of it.
pub const EVENT: &str = "observatory://decisions-away";
const LOOK: Duration = Duration::from_secs(2);
/// The newest this many: enough for any thread still around.
const MOST: usize = 300;
const LONGEST: usize = 200;

fn path() -> PathBuf {
    let dir = crate::app_dirs::installed_config_dir().unwrap_or_else(|_| std::env::temp_dir());
    let key = lease::daemon_key(&nebula_core::paths::socket_path());
    dir.join(format!("decisions-away-{key}.json"))
}

fn list_at(path: &Path) -> Vec<String> {
    std::fs::read(path)
        .ok()
        .and_then(|t| serde_json::from_slice(&t).ok())
        .unwrap_or_default()
}

fn change_at(path: &Path, keys: &[String], back: bool) -> Result<Vec<String>, String> {
    let whole = |k: &String| {
        k.len() <= LONGEST
            && k.split_once(':')
                .is_some_and(|(a, n)| !a.is_empty() && !n.is_empty())
    };
    if !keys.iter().all(whole) {
        return Err("a decision is named by its thread and its reply".into());
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    lease::exclusive(&path.with_extension("json.lock"), || {
        let was = list_at(path);
        let mut list: Vec<String> = was.iter().filter(|k| !keys.contains(k)).cloned().collect();
        if !back {
            // One already there keeps its place: saying it again changes nothing.
            if keys.iter().all(|k| was.contains(k)) {
                return Ok(was);
            }
            list.extend(keys.iter().cloned());
            list.drain(..list.len().saturating_sub(MOST));
        }
        if list != was {
            let text = serde_json::to_vec(&list).map_err(|e| e.to_string())?;
            crate::lead_record::put(path, &text)
                .map_err(|e| format!("Couldn't write {}: {e}", path.display()))?;
        }
        Ok(list)
    })
}

fn told() -> &'static watch::Sender<Vec<String>> {
    static TOLD: OnceLock<watch::Sender<Vec<String>>> = OnceLock::new();
    TOLD.get_or_init(|| watch::channel(list_at(&path())).0)
}

fn look() {
    let now = list_at(&path());
    told().send_if_modified(|was| {
        let moved = *was != now;
        *was = now;
        moved
    });
}

pub fn list() -> Vec<String> {
    list_at(&path())
}

/// Hears each change to the list, from any process.
pub fn changes() -> watch::Receiver<Vec<String>> {
    told().subscribe()
}

/// For as long as the serve runs.
pub async fn run() {
    let mut every = tokio::time::interval(LOOK);
    loop {
        every.tick().await;
        let _ = tokio::task::spawn_blocking(look).await;
    }
}

/// Put `keys` away, or bring them `back`. `agent` only says which machine to
/// ask (remoteRoute.ts).
#[tauri::command]
pub fn decisions_put_away(
    agent: Option<String>,
    keys: Vec<String>,
    back: bool,
) -> Result<(), String> {
    let _ = agent;
    change_at(&path(), &keys, back)?;
    look();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn keys(ks: &[&str]) -> Vec<String> {
        ks.iter().map(|k| k.to_string()).collect()
    }

    #[test]
    fn put_away_brought_back_and_kept_across_a_restart() {
        let dir = std::env::temp_dir().join(format!("obs-away-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let file = dir.join("away.json");
        assert_eq!(list_at(&file), keys(&[]));
        change_at(&file, &keys(&["a1:4", "a2:p1700"]), false).unwrap();
        change_at(&file, &keys(&["a3:2"]), false).unwrap();
        // Said again, it's still there once, and nothing moves.
        change_at(&file, &keys(&["a1:4"]), false).unwrap();
        assert_eq!(list_at(&file), keys(&["a1:4", "a2:p1700", "a3:2"]));
        change_at(&file, &keys(&["a2:p1700", "zz:1"]), true).unwrap();
        assert_eq!(list_at(&file), keys(&["a1:4", "a3:2"]));
        assert!(change_at(&file, &keys(&["a1"]), false).is_err());
        assert!(change_at(&file, &["a:".to_string() + &"9".repeat(300)], false).is_err());
        // The oldest go first past the cap.
        let many: Vec<String> = (0..MOST).map(|i| format!("b:{i}")).collect();
        let kept = change_at(&file, &many, false).unwrap();
        assert_eq!((kept.len(), kept[0].as_str()), (MOST, "b:0"));
        // One that can't be read is begun again.
        std::fs::write(&file, "{oops").unwrap();
        assert_eq!(
            change_at(&file, &keys(&["a9:1"]), false).unwrap(),
            keys(&["a9:1"])
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}
