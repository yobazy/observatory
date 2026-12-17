//! Codex's plan limits from its own session logs, the fallback when Codex
//! can't be asked (codex_live.rs): every turn's token_count
//! event carries the account's rate-limit windows (usage_sources.rs reads
//! the same for the Usage view). The newest logs are read from their end,
//! so this costs a few files, not the history.

use super::{Provider, Status, Window, Windows};
use crate::usage::sources::{codex_windows, RateWindow};
use serde_json::Value;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

/// How many of the newest logs to look in, and how much of each one's end.
const NEWEST: usize = 5;
const TAIL_BYTES: u64 = 4 << 20;

pub(super) fn home() -> PathBuf {
    std::env::var_os("CODEX_HOME")
        .filter(|d| !d.is_empty())
        .map(PathBuf::from)
        .or_else(|| dirs::home_dir().map(|h| h.join(".codex")))
        .unwrap_or_default()
}

/// Session logs under `dir` (sessions/YYYY/MM/DD/*.jsonl), newest first.
fn newest_logs(dir: &Path) -> Vec<PathBuf> {
    fn walk(dir: &Path, depth: u8, out: &mut Vec<(SystemTime, PathBuf)>) {
        let Ok(entries) = std::fs::read_dir(dir) else {
            return;
        };
        for e in entries.flatten() {
            let path = e.path();
            let Ok(meta) = e.metadata() else { continue };
            if meta.is_dir() && depth < 4 {
                walk(&path, depth + 1, out);
            } else if path.extension().is_some_and(|x| x == "jsonl") {
                out.push((meta.modified().unwrap_or(SystemTime::UNIX_EPOCH), path));
            }
        }
    }
    let mut all = Vec::new();
    walk(dir, 0, &mut all);
    all.sort_by_key(|a| std::cmp::Reverse(a.0));
    all.into_iter().take(NEWEST).map(|(_, p)| p).collect()
}

/// Codex's windows and its plan, as one reading reported them.
pub(crate) type Reading = (Vec<RateWindow>, Option<String>);

/// The last rate-limit windows in one log's text, with its plan when said.
pub(crate) fn last_windows(text: &str) -> Option<Reading> {
    text.lines().rev().find_map(|line| {
        if !line.contains("rate_limits") {
            return None;
        }
        let v: Value = serde_json::from_str(line).ok()?;
        let p = &v["payload"];
        if p["type"] != "token_count" || !p["rate_limits"].is_object() {
            return None;
        }
        let at = chrono::DateTime::parse_from_rfc3339(v["timestamp"].as_str()?).ok()?;
        let windows = codex_windows(&p["rate_limits"], u64::try_from(at.timestamp()).ok()?);
        let plan = p["rate_limits"]["plan_type"].as_str().map(str::to_string);
        (!windows.is_empty()).then_some((windows, plan))
    })
}

fn tail(path: &Path) -> Option<String> {
    let mut f = File::open(path).ok()?;
    let len = f.metadata().ok()?.len();
    f.seek(SeekFrom::Start(len.saturating_sub(TAIL_BYTES)))
        .ok()?;
    let mut bytes = Vec::new();
    f.read_to_end(&mut bytes).ok()?;
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

/// Codex's windows as the bar's: the 5-hour one as the session, the week as
/// the week (by their length, else primary and secondary). A window whose
/// reset has passed has started again at 0.
pub(crate) fn provider(windows: &[RateWindow], plan: Option<String>, now: u64) -> Provider {
    let mut out = Windows::default();
    let mut seen = 0;
    for w in windows {
        let minutes = w
            .window_minutes
            .unwrap_or(if w.window == "primary" { 300 } else { 10_080 });
        let resets = w.resets_at.saturating_mul(1000);
        let window = Window {
            used_percent: if resets > now {
                w.used_percent.unwrap_or(0.0).clamp(0.0, 100.0)
            } else {
                0.0
            },
            window_minutes: minutes,
            resets_at: (resets > now).then_some(resets),
        };
        seen = seen.max(w.seen_at);
        if minutes <= 1_440 {
            out.session = Some(window);
        } else {
            out.weekly = Some(window);
        }
    }
    Provider {
        provider: "codex",
        status: Status::Ok,
        windows: out,
        plan,
        error: None,
        updated_at: seen.saturating_mul(1000),
    }
}

/// The last windows any of the newest logs reported, with the plan.
pub(super) fn from_logs(home: &Path) -> Option<Reading> {
    newest_logs(&home.join("sessions"))
        .iter()
        .find_map(|p| last_windows(&tail(p)?))
}

/// The bar's Codex: the newer of the live reading (codex_live.rs) and the
/// logs' (a turn here can be newer than the last ask), else why there's none.
pub(super) fn choose(
    live: Option<&Reading>,
    logs: Option<Reading>,
    why: Option<&str>,
    now: u64,
) -> Provider {
    let seen = |r: &Reading| r.0.iter().map(|w| w.seen_at).max().unwrap_or(0);
    let best = match (live, logs) {
        (Some(l), Some(g)) if seen(&g) > seen(l) => Some(g),
        (Some(l), _) => Some(l.clone()),
        (None, g) => g,
    };
    match best {
        Some((w, plan)) => provider(&w, plan, now),
        None => Provider::unavailable(
            "codex",
            why.unwrap_or("No Codex session here has reported its limits yet."),
        ),
    }
}

#[cfg(test)]
pub(super) fn read(home: &Path, now: u64) -> Provider {
    choose(None, from_logs(home), None, now)
}
