//! Find the Antigravity CLI conversation ID for a Gemini thread.
//!
//! Because Gemini runs through nebula's `custom` harness, nebula does not
//! populate `agent.session_id` on its own. Our `SessionStart` hook
//! (`gemini_launch.rs`) writes the conversation ID to
//! `gemini-sessions/<NEBULA_AGENT_ID>` immediately on launch. For threads
//! started before the hook was installed, we fall back to matching the
//! earliest untaken transcript under `~/.gemini/antigravity-cli/brain/`
//! created right after the thread started.

use crate::gemini_launch;
use serde_json::Value;
use std::io::{BufRead, BufReader};
use std::path::Path;

/// Slack before the thread's ULID timestamp to handle clock skew.
const START_SLACK_MS: i64 = 15_000;

/// Find `agent`'s Antigravity conversation ID: first from the hook's noted
/// file, else by scanning `brain_root` for the earliest untaken transcript
/// created after `since`.
pub(crate) fn find_in(
    brain_root: &Path,
    found_dir: Option<&Path>,
    since: i64,
    taken: &[String],
    agent: &str,
) -> Option<String> {
    if let Some(dir) = found_dir {
        if let Some(id) = gemini_launch::noted(dir, agent) {
            if crate::gemini_log::log_in(brain_root, &id).is_some() {
                return Some(id);
            }
        }
    }
    let min_ms = since - START_SLACK_MS;
    let mut best: Option<(i64, String)> = None;
    let Ok(entries) = std::fs::read_dir(brain_root) else {
        return None;
    };
    for e in entries.flatten() {
        let path = e.path();
        if !path.is_dir() {
            continue;
        }
        let Some(id) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if taken.iter().any(|t| t == id) {
            continue;
        }
        let log = path.join(".system_generated/logs/transcript.jsonl");
        let Some(created_ms) = first_timestamp_ms(&log) else {
            continue;
        };
        if created_ms < min_ms {
            continue;
        }
        if best.as_ref().is_none_or(|(b, _)| created_ms < *b) {
            best = Some((created_ms, id.to_string()));
        }
    }
    let (_, id) = best?;
    if let Some(dir) = found_dir {
        let _ = gemini_launch::note(dir, agent, &id);
    }
    Some(id)
}

fn first_timestamp_ms(log: &Path) -> Option<i64> {
    let mut first = String::new();
    BufReader::new(std::fs::File::open(log).ok()?)
        .read_line(&mut first)
        .ok()?;
    let v: Value = serde_json::from_str(&first).ok()?;
    let ts = v.get("created_at").and_then(Value::as_str)?;
    chrono::DateTime::parse_from_rfc3339(ts)
        .ok()
        .map(|d| d.timestamp_millis())
}

/// Find the Antigravity conversation ID for a Gemini thread on this machine.
#[tauri::command]
pub async fn gemini_session_for(
    cwd: String,
    since: i64,
    taken: Vec<String>,
    agent: String,
    current: Option<String>,
) -> Result<Option<String>, String> {
    let _ = cwd;
    tauri::async_runtime::spawn_blocking(move || {
        let Some(root) = gemini_launch::brain_root() else {
            return Ok(current);
        };
        let found = crate::permission_hooks::config_path()
            .ok()
            .map(|c| gemini_launch::found_dir(&c));
        Ok(find_in(&root, found.as_deref(), since, &taken, &agent).or(current))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prefers_noted_id_and_falls_back_to_earliest_untaken() {
        let d =
            std::env::temp_dir().join(format!("observatory-gemini-find-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let brain = d.join("brain");
        let found = d.join("found");
        let mk = |id: &str, ts: &str| {
            let p = brain.join(id).join(".system_generated/logs");
            std::fs::create_dir_all(&p).unwrap();
            std::fs::write(
                p.join("transcript.jsonl"),
                format!("{{\"step_index\":0,\"created_at\":\"{ts}\"}}\n"),
            )
            .unwrap();
        };
        mk("conv-old", "2026-12-30T19:00:00Z");
        mk("conv-new", "2026-12-30T19:30:00Z");
        let since = chrono::DateTime::parse_from_rfc3339("2026-12-30T19:29:50Z")
            .unwrap()
            .timestamp_millis();
        assert_eq!(
            find_in(&brain, Some(&found), since, &[], "01AGENT").as_deref(),
            Some("conv-new")
        );
        // Now it is noted, so it returns immediately even with different since.
        assert_eq!(
            find_in(&brain, Some(&found), since + 1_000_000, &[], "01AGENT").as_deref(),
            Some("conv-new")
        );
        let _ = std::fs::remove_dir_all(&d);
    }
}
