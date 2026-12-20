//! A Codex thread nebula never learned the session id of, found by its log.
//! Since Codex 0.178 the `codex` nebula starts is a front end to a shared
//! `codex app-server`, which runs the hooks without nebula's environment, so
//! the SessionStart hook that reports the id gives up (nebula#221). The
//! thread's rollout is still written: it's the first one, in the thread's
//! checkout, to start after the thread did that no other thread has.
//!
//! nebula puts an idle thread to sleep, and with no id to resume by, opens it
//! again as a new Codex with a new rollout. So while the thread's Codex runs,
//! its rollout is the one that started when that process did.

use serde_json::Value;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};

/// A rollout's own start time trails its process's by a second or two,
/// however late its first message writes the file. This much more covers a
/// slow start or a question asked first (trusting the folder).
const OPENS_WITHIN_MS: i64 = 120_000;
/// The system tells a process's start to the second, or a little off.
const START_SLACK_MS: i64 = 5_000;

/// Whose rollout to look for.
pub(crate) struct Look<'a> {
    pub cwd: &'a str,
    /// When the thread was made.
    pub since: i64,
    /// Other threads' ids.
    pub taken: &'a [String],
    /// The id it was last found to have.
    pub current: Option<String>,
    /// When the Codex it has running started; None while it's asleep.
    pub opened: Option<i64>,
}

/// The session id of the rollout a thread is most likely in: the one its
/// running Codex started, else the one it was last found in, else the
/// earliest to start there after the thread was made. One that starts long
/// after its running Codex did is another thread's.
pub(crate) fn session_for(root: &Path, look: &Look) -> Option<String> {
    let until = look.opened.map(|o| o + OPENS_WITHIN_MS);
    look.opened
        .and_then(|o| first_between(root, look, o - START_SLACK_MS, until))
        .or_else(|| look.current.clone())
        .or_else(|| first_between(root, look, look.since, until))
}

/// The earliest rollout in `look`'s folder to start from `since` to `until`
/// (no end if None), leaving out the taken ones.
fn first_between(root: &Path, look: &Look, since: i64, until: Option<i64>) -> Option<String> {
    let since = chrono::DateTime::from_timestamp_millis(since)?;
    let until = match until {
        Some(ms) => Some(stamp(chrono::DateTime::from_timestamp_millis(ms)?)),
        None => None,
    };
    // Day folders are named in local time; a day before the UTC one covers any zone.
    let first_day = (since - chrono::Duration::days(1))
        .format("%Y/%m/%d")
        .to_string();
    let since = stamp(since);
    let cwd = look.cwd.trim_end_matches('/');
    days(root, &first_day)
        .into_iter()
        .flat_map(|d| std::fs::read_dir(d).into_iter().flatten().flatten())
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "jsonl"))
        .filter_map(|p| meta(&p))
        .filter(|(id, at, dir)| {
            dir.trim_end_matches('/') == cwd
                && at.as_str() >= since.as_str()
                && until.as_ref().is_none_or(|u| at <= u)
                && !look.taken.contains(id)
        })
        .min_by(|a, b| a.1.cmp(&b.1))
        .map(|(id, _, _)| id)
}

/// A time as a rollout's first line writes it, less its fraction.
fn stamp(at: chrono::DateTime<chrono::Utc>) -> String {
    at.format("%Y-%m-%dT%H:%M:%S").to_string()
}

/// The `YYYY/MM/DD` folders under `root` from `first` on.
fn days(root: &Path, first: &str) -> Vec<PathBuf> {
    let mut out = vec![];
    for y in subdirs(root) {
        for m in subdirs(&y) {
            for d in subdirs(&m) {
                let name = d
                    .strip_prefix(root)
                    .ok()
                    .and_then(|p| p.to_str())
                    .map(|s| s.replace('\\', "/"));
                if name.is_some_and(|n| n.as_str() >= first) {
                    out.push(d);
                }
            }
        }
    }
    out
}

fn subdirs(dir: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_dir())
        .collect()
}

/// A rollout's id, start time and folder, from its first line. A subagent's
/// rollout (a `thread_source` other than the user) isn't a thread's own.
fn meta(path: &Path) -> Option<(String, String, String)> {
    let mut line = String::new();
    BufReader::new(std::fs::File::open(path).ok()?)
        .read_line(&mut line)
        .ok()?;
    let v: Value = serde_json::from_str(&line).ok()?;
    if v.get("type")?.as_str()? != "session_meta" {
        return None;
    }
    let p = v.get("payload")?;
    if p.get("thread_source")
        .and_then(|s| s.as_str())
        .is_some_and(|s| s != "user")
    {
        return None;
    }
    let get = |k: &str| p.get(k).and_then(|x| x.as_str()).map(str::to_string);
    Some((get("id")?, get("timestamp")?, get("cwd")?))
}

/// `session_for` in Codex's own sessions folder, noted for `agent`'s next
/// start (codex_launch.rs), so it wakes in the conversation the Read view
/// shows. With no Codex running the note is the last one it was in, and so
/// stands. An app from before that names no agent.
#[tauri::command]
pub async fn codex_session_for(
    cwd: String,
    since: i64,
    taken: Vec<String>,
    agent: Option<String>,
    current: Option<String>,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = crate::codex_log::sessions_root()?;
        let agent = agent.as_deref();
        let notes = crate::permission_hooks::config_path()
            .ok()
            .map(|c| crate::codex_launch::found_dir(&c));
        let noted = || crate::codex_launch::noted(notes.as_deref()?, agent?);
        let look = Look {
            cwd: &cwd,
            since,
            taken: &taken,
            current: noted().or(current),
            opened: agent.and_then(crate::load::procs::cli_started),
        };
        let session = session_for(&root, &look)?;
        if let (Some(agent), Some(dir)) = (agent, &notes) {
            if let Err(e) = crate::codex_launch::note(dir, agent, &session) {
                eprintln!("codex: {e}");
            }
        }
        Some(session)
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rollout(root: &Path, day: &str, id: &str, at: &str, cwd: &str, source: &str) {
        let dir = root.join(day);
        std::fs::create_dir_all(&dir).unwrap();
        let line = serde_json::json!({ "timestamp": at, "type": "session_meta",
            "payload": { "id": id, "timestamp": at, "cwd": cwd, "thread_source": source } });
        std::fs::write(
            dir.join(format!("rollout-x-{id}.jsonl")),
            format!("{line}\n{{}}\n"),
        )
        .unwrap();
    }

    fn scratch(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("obs-codex-find-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    fn ms(iso: &str) -> i64 {
        chrono::DateTime::parse_from_rfc3339(iso)
            .unwrap()
            .timestamp_millis()
    }

    fn look<'a>(cwd: &'a str, since: i64, taken: &'a [String]) -> Look<'a> {
        Look {
            cwd,
            since,
            taken,
            current: None,
            opened: None,
        }
    }

    #[test]
    fn finds_the_first_rollout_in_the_checkout_after_the_thread_started() {
        let dir = scratch("first");
        let root = dir.as_path();
        rollout(
            root,
            "2026/12/16",
            "before",
            "2026-12-17T03:00:00.000Z",
            "/repo",
            "user",
        );
        rollout(
            root,
            "2026/12/16",
            "other-dir",
            "2026-12-17T03:29:00.000Z",
            "/elsewhere",
            "user",
        );
        rollout(
            root,
            "2026/12/16",
            "sub",
            "2026-12-17T03:29:10.000Z",
            "/repo",
            "subagent",
        );
        rollout(
            root,
            "2026/12/16",
            "mine",
            "2026-12-17T03:29:30.000Z",
            "/repo",
            "user",
        );
        rollout(
            root,
            "2026/12/16",
            "later",
            "2026-12-17T03:40:00.000Z",
            "/repo",
            "user",
        );
        let since = ms("2026-12-17T03:28:56Z");
        assert_eq!(
            session_for(root, &look("/repo/", since, &[])).as_deref(),
            Some("mine")
        );
        // Another thread has it: the next one is this thread's.
        assert_eq!(
            session_for(root, &look("/repo", since, &["mine".into()])).as_deref(),
            Some("later")
        );
        assert_eq!(session_for(root, &look("/nowhere", since, &[])), None);
    }

    #[test]
    fn leaves_out_days_before_the_thread() {
        let dir = scratch("days");
        let root = dir.as_path();
        // Mis-dated, in a folder two days before: not looked in.
        rollout(
            root,
            "2026/12/14",
            "old",
            "2026-12-17T04:00:00.000Z",
            "/repo",
            "user",
        );
        rollout(
            root,
            "2026/12/17",
            "new",
            "2026-12-17T05:00:00.000Z",
            "/repo",
            "user",
        );
        assert_eq!(
            session_for(root, &look("/repo", ms("2026-12-17T03:00:00Z"), &[])).as_deref(),
            Some("new")
        );
    }

    #[test]
    fn a_thread_opened_again_is_in_the_rollout_its_new_codex_started() {
        // The thread from nebula#221 put to sleep and opened 19 hours later.
        let dir = scratch("again");
        let root = dir.as_path();
        for (day, id, at) in [
            ("2026/12/19", "slept", "2026-12-19T07:21:59.100Z"),
            ("2026/12/19", "now", "2026-12-20T02:22:44.719Z"),
            ("2026/12/19", "neighbour", "2026-12-20T02:40:00.000Z"),
        ] {
            rollout(root, day, id, at, "/repo", "user");
        }
        let since = ms("2026-12-19T07:21:56Z");
        let at = |opened: Option<&str>, current: Option<&str>| {
            let look = Look {
                current: current.map(str::to_string),
                opened: opened.map(ms),
                ..look("/repo", since, &[])
            };
            session_for(root, &look)
        };
        let reopened = Some("2026-12-20T02:22:43Z");
        assert_eq!(at(reopened, Some("slept")).as_deref(), Some("now"));
        assert_eq!(at(reopened, None).as_deref(), Some("now"));
        // Asleep again: still the one it was last in.
        assert_eq!(at(None, Some("now")).as_deref(), Some("now"));
        // Opened, with nothing said yet: another thread's later rollout isn't its own.
        let quiet = Some("2026-12-20T02:30:00Z");
        assert_eq!(at(quiet, Some("now")).as_deref(), Some("now"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_new_thread_with_nothing_said_doesnt_take_anothers_rollout() {
        let dir = scratch("quiet");
        let root = dir.as_path();
        rollout(
            root,
            "2026/12/17",
            "neighbour",
            "2026-12-17T05:00:00.000Z",
            "/repo",
            "user",
        );
        let quiet = Look {
            opened: Some(ms("2026-12-17T03:00:01Z")),
            ..look("/repo", ms("2026-12-17T03:00:00Z"), &[])
        };
        assert_eq!(session_for(root, &quiet), None);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
