//! Workflow metrics (S79): small events about how the desktop app, the web
//! build and the phone app are used (screens and the time on them, actions,
//! friction, timings), kept on the user's own machine and nowhere else. No
//! content: every string an event carries is a short token, so a path, a
//! sentence, a prompt or a project name can't get in (`clean`). The phone
//! sends its events to one paired machine's `observatory serve` (the socket's
//! `metrics_append`, or `POST /metrics`); the desktop writes its own here and
//! sends them on to that machine through an outbox (forward.rs).
//!
//! One file a day (`metrics/YYYY-MM-DD.jsonl`, by each event's UTC day) in the
//! app's config folder, the same for the app and `observatory serve`, so on
//! pc the desktop's events are pc's. Days older than 90 go on the next write.
//! `observatory metrics` (report.rs) prints what they add up to.

pub mod alerts;
#[cfg(test)]
mod alerts_tests;
mod forward;
pub mod home;
#[cfg(test)]
mod home_tests;
pub mod report;
mod rows;
#[cfg(test)]
mod store_tests;
pub mod summary;
pub mod tasks;
#[cfg(test)]
mod tasks_tests;
#[cfg(test)]
#[path = "tests.rs"]
mod tests;

use serde::Serialize;
use serde_json::{Map, Value};
use std::collections::VecDeque;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub use report::run_cli;

/// `observatory metrics …` prints the report instead of starting the app.
pub const FLAG: &str = "metrics";

pub const DAY_MS: i64 = 86_400_000;
/// How long the days are kept, and how old an event may be.
pub const KEEP_DAYS: i64 = 90;
const MAX_MS: i64 = 7 * DAY_MS;
const MAX_COUNT: i64 = 1_000_000;
/// Batch ids remembered, so a batch sent again after a lost answer is taken once.
const SEEN_BATCHES: usize = 512;

const KINDS: &[&str] = &["screen", "action", "timing", "error", "conn"];
const APPS: &[&str] = &["desktop", "web", "phone"];
const TOKEN_FIELDS: &[&str] = &["v", "sid", "m", "n", "step", "via", "from", "kind"];

/// `^[a-z0-9][a-z0-9._:-]{0,39}$`: a name, never text.
pub fn is_token(s: &str) -> bool {
    let b = s.as_bytes();
    !b.is_empty()
        && b.len() <= 40
        && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit())
        && b.iter()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || b"._:-".contains(c))
}

/// A token made from a name such as a machine's: `Bazil's Mac` → `bazil-s-mac`.
pub fn token(s: &str) -> Option<String> {
    let mut out = String::new();
    for c in s.to_lowercase().chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() || "._:".contains(c) {
            out.push(c);
        } else if !out.ends_with('-') {
            out.push('-');
        }
    }
    let start = out.trim_start_matches(|c: char| !c.is_ascii_alphanumeric());
    let t: String = start.chars().take(40).collect();
    Some(t.trim_end_matches('-').to_string()).filter(|t| is_token(t))
}

fn int_in(v: &Value, max: i64) -> Option<i64> {
    v.as_i64().filter(|n| (0..=max).contains(n))
}

/// The event as it may be kept, or None: an unknown field, a string that
/// isn't a token, a kind or app not on the list, or a time outside the
/// last 90 days (and a day ahead, for a clock that's off).
pub fn clean(raw: &Value, now_ms: i64) -> Option<Map<String, Value>> {
    let obj = raw.as_object()?;
    let t = obj.get("t")?.as_i64()?;
    if t < now_ms - KEEP_DAYS * DAY_MS || t > now_ms + DAY_MS {
        return None;
    }
    let str_of = |k: &str| obj.get(k).and_then(Value::as_str);
    if !APPS.contains(&str_of("app")?) || !KINDS.contains(&str_of("k")?) {
        return None;
    }
    for required in ["sid", "n"] {
        obj.get(required)?;
    }
    for (k, v) in obj {
        let fine = match k.as_str() {
            "t" | "app" | "k" => true,
            "ms" => int_in(v, MAX_MS).is_some(),
            "c" => int_in(v, MAX_COUNT).is_some(),
            "ok" => v.is_boolean(),
            other if TOKEN_FIELDS.contains(&other) => v.as_str().is_some_and(is_token),
            _ => false,
        };
        if !fine {
            return None;
        }
    }
    Some(obj.clone())
}

/// The version and machine a desktop or web event leaves out: this build's,
/// and the machine it was noted on. A phone's `m` is the machine an action
/// went to, so it's never filled in.
fn fill(ev: &mut Map<String, Value>, here: Option<&str>) {
    if ev.get("app").and_then(Value::as_str) == Some("phone") {
        return;
    }
    ev.entry("v")
        .or_insert_with(|| Value::String(env!("CARGO_PKG_VERSION").into()));
    if let Some(here) = here.and_then(token) {
        ev.entry("m").or_insert(Value::String(here));
    }
}

/// The UTC day of a time in ms, as the file is named.
pub fn day_of(ms: i64) -> String {
    chrono::DateTime::from_timestamp_millis(ms)
        .map(|d| d.format("%Y-%m-%d").to_string())
        .unwrap_or_default()
}

/// Where this machine keeps them.
pub fn default_dir() -> Result<PathBuf, String> {
    crate::app_dirs::config_dir().map(|d| d.join("metrics"))
}

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[derive(Debug, Default, PartialEq, Serialize)]
pub struct Appended {
    pub kept: usize,
    pub dropped: usize,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub duplicate: bool,
}

/// Writes go one at a time, and the batch ids seen lately.
static WRITING: Mutex<VecDeque<String>> = Mutex::new(VecDeque::new());

/// Append a batch to `dir`: each kept event to its day's file. A batch id
/// seen lately (for this folder) is taken once. Old days are deleted.
pub fn append(
    dir: &Path,
    batch: Option<&str>,
    events: &[Value],
    here: Option<&str>,
    now: i64,
) -> Result<Appended, String> {
    let mut seen = WRITING.lock().unwrap_or_else(|e| e.into_inner());
    let key = batch
        .filter(|b| is_token(b))
        .map(|b| format!("{}|{b}", dir.display()));
    // Kept in the folder too, so a batch sent again after this server
    // restarted (the answer lost with it) is still taken once.
    let ids = dir.join(BATCHES_FILE);
    let on_disk = |b: &str| fs::read_to_string(&ids).is_ok_and(|t| t.lines().any(|l| l == b));
    if key.as_ref().is_some_and(|k| seen.contains(k))
        || batch.is_some_and(|b| is_token(b) && on_disk(b))
    {
        return Ok(Appended {
            duplicate: true,
            ..Appended::default()
        });
    }
    let mut days: std::collections::BTreeMap<String, String> = Default::default();
    let mut kept = 0;
    for raw in events {
        let Some(mut ev) = clean(raw, now) else {
            continue;
        };
        fill(&mut ev, here);
        let t = ev.get("t").and_then(Value::as_i64).unwrap_or(now);
        let line = days.entry(day_of(t)).or_default();
        line.push_str(&Value::Object(ev).to_string());
        line.push('\n');
        kept += 1;
    }
    fs::create_dir_all(dir).map_err(|e| format!("Couldn't make {}: {e}", dir.display()))?;
    for (day, lines) in &days {
        let path = dir.join(format!("{day}.jsonl"));
        OpenOptions::new()
            .create(true)
            .append(true)
            .open(&path)
            .and_then(|mut f| f.write_all(lines.as_bytes()))
            .map_err(|e| format!("Couldn't write {}: {e}", path.display()))?;
    }
    if let Some(k) = key {
        seen.push_back(k);
        if seen.len() > SEEN_BATCHES {
            seen.pop_front();
        }
        remember_batch(&ids, batch.unwrap_or_default());
    }
    prune(dir, now);
    Ok(Appended {
        kept,
        dropped: events.len() - kept,
        duplicate: false,
    })
}

/// The batch ids taken lately, one a line, beside the days.
const BATCHES_FILE: &str = "batches.txt";

/// Add `id` to the ids on disk, keeping the last SEEN_BATCHES of them.
fn remember_batch(path: &Path, id: &str) {
    let old = fs::read_to_string(path).unwrap_or_default();
    let mut ids: Vec<&str> = old.lines().filter(|l| !l.is_empty()).collect();
    ids.push(id);
    let keep = &ids[ids.len().saturating_sub(SEEN_BATCHES)..];
    let _ = fs::write(path, format!("{}\n", keep.join("\n")));
}

/// The day a file is for, from its name.
fn file_day(path: &Path) -> Option<chrono::NaiveDate> {
    let name = path.file_name()?.to_str()?.strip_suffix(".jsonl")?;
    chrono::NaiveDate::parse_from_str(name, "%Y-%m-%d").ok()
}

/// Delete the days older than 90 before today.
fn prune(dir: &Path, now: i64) {
    let Some(today) = chrono::DateTime::from_timestamp_millis(now).map(|d| d.date_naive()) else {
        return;
    };
    let Some(oldest) = today.checked_sub_days(chrono::Days::new(KEEP_DAYS as u64)) else {
        return;
    };
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for path in entries.flatten().map(|e| e.path()) {
        if file_day(&path).is_some_and(|d| d < oldest) {
            let _ = fs::remove_file(&path);
        }
    }
}

/// The events from `since` to `until` (ms), from the days they fall on.
pub fn read(dir: &Path, since: i64, until: i64) -> Vec<Value> {
    let (Some(first), Some(last)) = (
        chrono::DateTime::from_timestamp_millis(since).map(|d| d.date_naive()),
        chrono::DateTime::from_timestamp_millis(until).map(|d| d.date_naive()),
    ) else {
        return Vec::new();
    };
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut files: Vec<PathBuf> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| file_day(p).is_some_and(|d| d >= first && d <= last))
        .collect();
    files.sort();
    let mut out = Vec::new();
    for path in files {
        let Ok(text) = fs::read_to_string(&path) else {
            continue;
        };
        for line in text.lines() {
            let Ok(v) = serde_json::from_str::<Value>(line) else {
                continue;
            };
            if v.get("t")
                .and_then(Value::as_i64)
                .is_some_and(|t| t >= since && t <= until)
            {
                out.push(v);
            }
        }
    }
    out
}

/// The summary of this folder's last `days` (1 to 90).
pub fn local_summary(
    dir: &Path,
    days: i64,
    app: Option<&str>,
    machine: Option<&str>,
    now: i64,
) -> summary::Summary {
    let days = days.clamp(1, KEEP_DAYS);
    let since = now - days * DAY_MS;
    let events = read(dir, since, now);
    let mut s = summary::summarize(&events, days, since, now, app, machine);
    // A task is no app's: with one picked, they aren't what's asked about.
    s.tasks = app.is_none().then(|| {
        let mut rows = tasks::read(dir, since, now);
        rows.retain(|t| machine.is_none_or(|m| t.m == m));
        tasks::summarize(&rows)
    });
    s
}

/// Send tasks' rows to the machine that counts them (outcomes/watch.rs).
pub fn send_tasks(hub: &str, body: &str) -> Result<(), String> {
    let hub = forward::hub_url(hub)?;
    forward::curl(&format!("{hub}/metrics/tasks"), Some(body)).map(|_| ())
}

/// The machine a desktop or web event is noted on: `--name` for a server,
/// the host name for the app.
pub fn here() -> String {
    crate::serve::machines::get().here
}

/// A filter given to the summary must be a token, or none.
pub fn filter(v: Option<String>) -> Result<Option<String>, String> {
    match v.filter(|s| !s.is_empty()) {
        Some(s) if !is_token(&s) => Err(format!("Not a name: {s}")),
        other => Ok(other),
    }
}

// ---- the desktop app's commands ----

/// Keep the app's events here, and, with `hub` (another machine's page,
/// `https://host:port`), send them on there through the outbox.
#[tauri::command]
pub async fn metrics_append(
    batch: Option<String>,
    events: Vec<Value>,
    hub: Option<String>,
) -> Result<Appended, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = default_dir()?;
        let now = now_ms();
        let here = here();
        let hub = hub
            .filter(|h| !h.is_empty())
            .map(|h| forward::hub_url(&h))
            .transpose()?;
        let appended = append(&dir, batch.as_deref(), &events, Some(&here), now)?;
        if let Some(hub) = hub {
            let kept: Vec<Value> = events
                .iter()
                .filter_map(|e| clean(e, now))
                .map(|mut e| {
                    fill(&mut e, Some(&here));
                    Value::Object(e)
                })
                .collect();
            forward::queue(&dir, &kept)?;
            forward::flush(&dir, &hub);
        }
        Ok(appended)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The summary: from `hub` when it answers, else this machine's own.
#[tauri::command]
pub async fn metrics_summary(
    days: i64,
    app: Option<String>,
    machine: Option<String>,
    hub: Option<String>,
) -> Result<Value, String> {
    let (app, machine) = (filter(app)?, filter(machine)?);
    tauri::async_runtime::spawn_blocking(move || {
        let dir = default_dir()?;
        let mut hub_error = None;
        if let Some(hub) = hub.filter(|h| !h.is_empty()) {
            match forward::hub_url(&hub)
                .and_then(|h| forward::fetch_summary(&h, days, app.as_deref(), machine.as_deref()))
            {
                Ok(mut s) => {
                    s["source"] = Value::String("hub".into());
                    return Ok(s);
                }
                Err(e) => hub_error = Some(e),
            }
        }
        let mut s = local_summary(&dir, days, app.as_deref(), machine.as_deref(), now_ms());
        s.hub_error = hub_error;
        serde_json::to_value(s).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// What the machine at `hub` answers at `path`, given `body` or asked.
pub fn from_hub(hub: &str, path: &str, body: Option<&Value>) -> Result<Value, String> {
    let body = body.map(Value::to_string);
    forward::fetch(&forward::hub_url(hub)?, path, body.as_deref())
}

/// The error alerts (alerts.rs) of the machine that holds the metrics; none
/// while it can't be reached, since this one's own wouldn't know what was told.
#[tauri::command]
pub async fn metrics_alerts(hub: Option<String>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || match hub.filter(|h| !h.is_empty()) {
        Some(hub) => forward::fetch(&forward::hub_url(&hub)?, "/metrics/alerts", None),
        None => serde_json::to_value(alerts::open(&default_dir()?, now_ms())?)
            .map_err(|e| e.to_string()),
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Put an alert away, on every device.
#[tauri::command]
pub async fn metrics_alert_away(id: String, hub: Option<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || match hub.filter(|h| !h.is_empty()) {
        Some(hub) => {
            let body = serde_json::json!({ "id": id }).to_string();
            forward::fetch(
                &forward::hub_url(&hub)?,
                "/metrics/alerts/away",
                Some(&body),
            )
            .map(|_| ())
        }
        None => alerts::put_away(&default_dir()?, &id, now_ms()),
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Turned off: what waits to be sent goes.
#[tauri::command]
pub fn metrics_off() -> Result<(), String> {
    forward::forget(&default_dir()?)
}
