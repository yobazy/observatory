//! Gemini / Antigravity CLI plan limits (`agy usage --json`).
//!
//! Reads the 5-hour and weekly quota buckets from the "Gemini Models" group
//! returned by `agy usage --json`, using the same 5-minute gate and backoff
//! as Claude and Codex.

use super::{Failure, Gate, Provider, Status, Window, Windows};
use serde_json::Value;
use std::process::Command;

const SESSION_MINUTES: u64 = 300;
const WEEKLY_MINUTES: u64 = 10_080;

/// Parse `agy usage --json` stdout into 5-hour and weekly windows.
pub(crate) fn parse(raw: &str) -> Result<Windows, String> {
    let v: Value = serde_json::from_str(raw).map_err(|e| format!("bad agy usage JSON: {e}"))?;
    let groups = v
        .pointer("/command/data/groups")
        .and_then(Value::as_array)
        .ok_or_else(|| "agy usage response has no quota groups".to_string())?;
    let group = groups
        .iter()
        .find(|g| {
            g.get("name")
                .and_then(Value::as_str)
                .is_some_and(|n| n.to_ascii_lowercase().contains("gemini"))
        })
        .or_else(|| groups.first())
        .ok_or_else(|| "agy usage response has no Gemini group".to_string())?;
    let buckets = group
        .get("buckets")
        .and_then(Value::as_array)
        .ok_or_else(|| "agy usage group has no buckets".to_string())?;

    let mut windows = Windows::default();
    for b in buckets {
        let Some(remaining) = b.get("remaining_fraction").and_then(Value::as_f64) else {
            continue;
        };
        let used_percent = ((1.0 - remaining).clamp(0.0, 1.0)) * 100.0;
        let resets_at = b
            .get("reset_time")
            .and_then(Value::as_str)
            .and_then(|ts| chrono::DateTime::parse_from_rfc3339(ts).ok())
            .map(|d| d.timestamp_millis() as u64);
        match b.get("window").and_then(Value::as_str) {
            Some("5h") => {
                windows.session = Some(Window {
                    used_percent,
                    window_minutes: SESSION_MINUTES,
                    resets_at,
                });
            }
            Some("weekly") => {
                windows.weekly = Some(Window {
                    used_percent,
                    window_minutes: WEEKLY_MINUTES,
                    resets_at,
                });
            }
            _ => {}
        }
    }
    if windows.session.is_none() && windows.weekly.is_none() {
        return Err("agy usage returned no 5-hour or weekly limits".into());
    }
    Ok(windows)
}

fn program() -> String {
    if let Ok(files) = crate::permission_hooks::Files::here() {
        if let Ok(p) = crate::run_free_launch::threads_program(&files, "gemini") {
            if p != "gemini" {
                return p;
            }
        }
    }
    "agy".into()
}

fn ask(path_env: &str) -> Result<Windows, String> {
    let prog = program();
    let mut cmd = Command::new(&prog);
    cmd.args(["usage", "--json"]);
    if !path_env.is_empty() {
        cmd.env("PATH", path_env);
    }
    let out = cmd
        .output()
        .map_err(|e| format!("couldn't run {prog} usage: {e}"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        let msg = stderr.trim();
        return Err(if msg.is_empty() {
            format!("{prog} usage exited with {}", out.status)
        } else {
            msg.to_string()
        });
    }
    let stdout = String::from_utf8_lossy(&out.stdout);
    parse(&stdout)
}

/// Refresh Gemini limits if the gate allows (or a window reset since the last read).
pub(crate) fn refresh(
    last: Option<Provider>,
    mut gate: Gate,
    now: u64,
    path_env: &str,
) -> (Provider, Gate) {
    if !crate::gemini_launch::used() {
        return (
            Provider::unavailable("gemini", "Antigravity CLI isn't set up on this computer."),
            gate,
        );
    }
    let reset = last
        .as_ref()
        .is_some_and(|p| p.status == Status::Ok && p.windows.reset_since(p.updated_at, now));
    if !reset && !gate.due(now, 0) {
        if let Some(prev) = last {
            return (prev, gate);
        }
    }
    match ask(path_env) {
        Ok(windows) => {
            gate.succeeded(now);
            (
                Provider {
                    provider: "gemini",
                    status: Status::Ok,
                    windows,
                    plan: None,
                    error: None,
                    updated_at: now,
                },
                gate,
            )
        }
        Err(why) => {
            let failure = Failure::Other(why.clone());
            gate.failed(now, &failure, 0);
            (
                Provider {
                    provider: "gemini",
                    status: Status::Error,
                    windows: last.as_ref().map(|p| p.windows.clone()).unwrap_or_default(),
                    plan: last.as_ref().and_then(|p| p.plan.clone()),
                    error: Some(why),
                    updated_at: last.map_or(0, |p| p.updated_at),
                },
                gate,
            )
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_agy_usage_json() {
        let sample = r#"{
            "status": "SUCCESS",
            "command": {
                "name": "usage",
                "data": {
                    "groups": [{
                        "name": "Gemini Models",
                        "buckets": [
                            {"id": "gemini-weekly", "window": "weekly", "remaining_fraction": 0.8, "reset_time": "2027-01-06T19:28:57Z"},
                            {"id": "gemini-5h", "window": "5h", "remaining_fraction": 0.65, "reset_time": "2026-12-31T00:28:57Z"}
                        ]
                    }]
                }
            }
        }"#;
        let w = parse(sample).unwrap();
        let s = w.session.unwrap();
        assert!((s.used_percent - 35.0).abs() < 0.01);
        assert_eq!(s.window_minutes, 300);
        assert!(s.resets_at.is_some());
        let wk = w.weekly.unwrap();
        assert!((wk.used_percent - 20.0).abs() < 0.01);
        assert_eq!(wk.window_minutes, 10_080);
    }
}
