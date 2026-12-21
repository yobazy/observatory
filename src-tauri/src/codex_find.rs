//! A Codex thread nebula never learned the session id of, found by its log.
//! Since Codex 0.178 the `codex` nebula starts is a front end to a shared
//! `codex app-server`, which runs the hooks without nebula's environment, so
//! the SessionStart hook that reports the id gives up (nebula#221). The
//! thread's rollout is still written: it's the first one, in the thread's
//! checkout, to start after the thread did that no other thread has.

use serde_json::Value;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};

/// The session id of the rollout `cwd`'s thread, started at `since_ms`,
/// most likely wrote: the earliest to start at or after it there, leaving
/// out `taken` (other threads' ids).
pub(crate) fn session_for(
    root: &Path,
    cwd: &str,
    since_ms: i64,
    taken: &[String],
) -> Option<String> {
    let since = chrono::DateTime::from_timestamp_millis(since_ms)?;
    // Day folders are named in local time; a day before the UTC one covers any zone.
    let first_day = (since - chrono::Duration::days(1))
        .format("%Y/%m/%d")
        .to_string();
    let since = since.format("%Y-%m-%dT%H:%M:%S").to_string();
    let cwd = cwd.trim_end_matches('/');
    days(root, &first_day)
        .into_iter()
        .flat_map(|d| std::fs::read_dir(d).into_iter().flatten().flatten())
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "jsonl"))
        .filter_map(|p| meta(&p))
        .filter(|(id, at, dir)| {
            dir.trim_end_matches('/') == cwd && at.as_str() >= since.as_str() && !taken.contains(id)
        })
        .min_by(|a, b| a.1.cmp(&b.1))
        .map(|(id, _, _)| id)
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
/// start (codex_launch.rs). An app from before that names no agent.
#[tauri::command]
pub async fn codex_session_for(
    cwd: String,
    since: i64,
    taken: Vec<String>,
    agent: Option<String>,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = crate::codex_log::sessions_root()?;
        let session = session_for(&root, &cwd, since, &taken)?;
        if let (Some(agent), Ok(config)) = (agent, crate::permission_hooks::config_path()) {
            let dir = crate::codex_launch::found_dir(&config);
            if let Err(e) = crate::codex_launch::note(&dir, &agent, &session) {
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
            session_for(root, "/repo/", since, &[]).as_deref(),
            Some("mine")
        );
        // Another thread has it: the next one is this thread's.
        assert_eq!(
            session_for(root, "/repo", since, &["mine".into()]).as_deref(),
            Some("later")
        );
        assert_eq!(session_for(root, "/nowhere", since, &[]), None);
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
            session_for(root, "/repo", ms("2026-12-17T03:00:00Z"), &[]).as_deref(),
            Some("new")
        );
    }
}
