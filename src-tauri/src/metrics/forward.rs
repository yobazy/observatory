//! The desktop's way to pc: events kept here are also put in an outbox
//! (`metrics/outbox.jsonl`, at most 5000, the oldest dropped) and posted to
//! the machine Settings names (`POST <hub>/metrics`) by curl, as
//! machine_window.rs asks `/alive`. `tailscale serve` vouches for the owner;
//! no Origin is sent, so the server's owner check alone lets it in. A batch's
//! id is its lines' hash, so one sent again after a lost answer is taken once.

use serde_json::Value;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;

const OUTBOX: &str = "outbox.jsonl";
const CAP: usize = 5_000;
const BATCH: usize = 500;
const TIMEOUT_SECS: &str = "10";

/// One send at a time; the outbox file is read and rewritten under `FILE`.
static SENDING: Mutex<()> = Mutex::new(());
static FILE: Mutex<()> = Mutex::new(());

fn file_lock() -> std::sync::MutexGuard<'static, ()> {
    FILE.lock().unwrap_or_else(|e| e.into_inner())
}

fn outbox(dir: &Path) -> PathBuf {
    dir.join(OUTBOX)
}

/// `https://host[:port]`, by the machine switch's rules (machines.rs).
pub fn hub_url(url: &str) -> Result<String, String> {
    crate::serve::machines::parse_peer(&format!("hub={url}")).map(|p| p.url)
}

fn lines(dir: &Path) -> Vec<String> {
    fs::read_to_string(outbox(dir))
        .map(|t| {
            t.lines()
                .filter(|l| !l.trim().is_empty())
                .map(String::from)
                .collect()
        })
        .unwrap_or_default()
}

fn write(dir: &Path, lines: &[String]) -> Result<(), String> {
    let path = outbox(dir);
    if lines.is_empty() {
        let _ = fs::remove_file(&path);
        return Ok(());
    }
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let mut text = lines.join("\n");
    text.push('\n');
    let tmp = path.with_extension("jsonl.tmp");
    fs::File::create(&tmp)
        .and_then(|mut f| f.write_all(text.as_bytes()))
        .and_then(|()| fs::rename(&tmp, &path))
        .map_err(|e| format!("Couldn't write {}: {e}", path.display()))
}

/// Add cleaned events to the outbox, keeping the newest 5000.
pub fn queue(dir: &Path, events: &[Value]) -> Result<(), String> {
    if events.is_empty() {
        return Ok(());
    }
    let _file = file_lock();
    let mut all = lines(dir);
    all.extend(events.iter().map(Value::to_string));
    let over = all.len().saturating_sub(CAP);
    write(dir, &all[over..])
}

/// A batch's id: the first 16 hex of its lines' SHA-256.
pub fn batch_id(lines: &[String]) -> String {
    let digest = ring::digest::digest(&ring::digest::SHA256, lines.join("\n").as_bytes());
    digest.as_ref()[..8]
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// The body of a batch: `{batch, events}`.
pub fn body(lines: &[String]) -> String {
    let events: Vec<Value> = lines
        .iter()
        .filter_map(|l| serde_json::from_str(l).ok())
        .collect();
    serde_json::json!({ "batch": batch_id(lines), "events": events }).to_string()
}

/// curl with `body` on its stdin; its stdout when it answered 2xx.
pub fn curl(url: &str, body: Option<&str>) -> Result<String, String> {
    let mut cmd = Command::new("/usr/bin/curl");
    cmd.args(["-q", "--silent", "--show-error", "--fail-with-body"])
        .args(["--max-time", TIMEOUT_SECS, "--max-redirs", "0"])
        .args(["--proto", "=http,https"]);
    if body.is_some() {
        cmd.args([
            "-H",
            "content-type: application/json",
            "--data-binary",
            "@-",
        ]);
    }
    let mut child = cmd
        .arg("--")
        .arg(url)
        .stdin(if body.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Couldn't run curl: {e}"))?;
    if let (Some(text), Some(mut stdin)) = (body, child.stdin.take()) {
        stdin
            .write_all(text.as_bytes())
            .map_err(|e| e.to_string())?;
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        // Its own words say more than curl's "error: 400".
        let said = serde_json::from_slice::<Value>(&out.stdout).ok();
        let said = said.and_then(|v| v["error"].as_str().map(String::from));
        Err(said.unwrap_or_else(|| String::from_utf8_lossy(&out.stderr).trim().to_string()))
    }
}

/// Send what's waiting, a batch at a time, until one doesn't go. Another
/// send under way already has it.
pub fn flush(dir: &Path, hub: &str) {
    let Ok(_guard) = SENDING.try_lock() else {
        return;
    };
    loop {
        let all = {
            let _file = file_lock();
            lines(dir)
        };
        if all.is_empty() {
            return;
        }
        let n = all.len().min(BATCH);
        if curl(&format!("{hub}/metrics"), Some(&body(&all[..n]))).is_err() {
            return;
        }
        // Events queued meanwhile went in after these, so they stay.
        let _file = file_lock();
        let now = lines(dir);
        let rest = if now.starts_with(&all[..n]) {
            &now[n..]
        } else {
            &now[..]
        };
        if write(dir, rest).is_err() {
            return;
        }
    }
}

/// The hub's summary, as `GET /metrics/summary` gives it.
pub fn fetch_summary(
    hub: &str,
    days: i64,
    app: Option<&str>,
    machine: Option<&str>,
) -> Result<Value, String> {
    let mut url = format!(
        "{hub}/metrics/summary?days={}",
        days.clamp(1, super::KEEP_DAYS)
    );
    // Both are tokens (super::filter), so nothing needs escaping.
    for (k, v) in [("app", app), ("machine", machine)] {
        if let Some(v) = v {
            url.push_str(&format!("&{k}={v}"));
        }
    }
    let text = curl(&url, None)?;
    serde_json::from_str(&text).map_err(|e| format!("{hub} didn't answer with a summary: {e}"))
}

/// What the hub answers at `path`, sent `body` when there's one.
pub fn fetch(hub: &str, path: &str, body: Option<&str>) -> Result<Value, String> {
    let text = curl(&format!("{hub}{path}"), body)?;
    serde_json::from_str(&text).map_err(|e| format!("{hub} answered something else: {e}"))
}

/// Drop what waits to be sent.
pub fn forget(dir: &Path) -> Result<(), String> {
    let _file = file_lock();
    write(dir, &[])
}

#[cfg(test)]
pub fn waiting(dir: &Path) -> usize {
    lines(dir).len()
}
