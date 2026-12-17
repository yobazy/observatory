//! Codex's plan limits as the account has them now, asked of Codex itself, as
//! Orca does: `codex app-server` speaks JSON-RPC over stdio, and after
//! `initialize` its `account/rateLimits/read` gives the 5-hour window and the
//! week. Codex signs the request with its own login and refreshes the token
//! itself, so the app never reads it. Limits are the account's, so this counts
//! turns run anywhere (pc included); the session logs (codex.rs) only know the
//! last turn run on this Mac, and stay the fallback.

use crate::usage::sources::RateWindow;
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

/// How long the whole exchange may take; it answers in about a second.
const TIMEOUT: Duration = Duration::from_secs(15);

/// The windows in an `account/rateLimits/read` result, with the plan, seen at
/// `now` (Unix seconds). None when the account has none (an API key login).
pub(crate) fn parse(result: &Value, now: u64) -> Option<(Vec<RateWindow>, Option<String>)> {
    let limits = &result["rateLimits"];
    let windows: Vec<RateWindow> = ["primary", "secondary"]
        .iter()
        .filter_map(|w| {
            let l = &limits[*w];
            Some(RateWindow {
                source: "codex".into(),
                window: (*w).into(),
                window_minutes: l["windowDurationMins"].as_u64(),
                used_percent: l["usedPercent"].as_f64(),
                resets_at: l["resetsAt"].as_u64()?,
                seen_at: now,
            })
        })
        .collect();
    let plan = limits["planType"].as_str().map(str::to_string);
    (!windows.is_empty()).then_some((windows, plan))
}

/// Kills the server however the exchange ends.
struct Server(Child);

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

/// Ask `codex app-server` (found on `path`) for the account's limits: the
/// result of `account/rateLimits/read`.
pub(crate) fn ask(path: &str) -> Result<Value, String> {
    let mut server = Server(
        Command::new("codex")
            .arg("app-server")
            .env("PATH", path)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("Couldn't start Codex: {e}"))?,
    );
    let mut stdin = server.0.stdin.take().ok_or("Codex took no input")?;
    let stdout = server.0.stdout.take().ok_or("Codex gave no output")?;
    let (tx, rx) = mpsc::channel::<Value>();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            // Notifications and anything that isn't JSON aren't answers.
            let Ok(v) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if !v["id"].is_null() && tx.send(v).is_err() {
                break;
            }
        }
    });
    let mut send = |v: Value| {
        writeln!(stdin, "{v}")
            .and_then(|_| stdin.flush())
            .map_err(|e| format!("Codex stopped listening: {e}"))
    };
    let deadline = Instant::now() + TIMEOUT;
    let answer = |id: u64| -> Result<Value, String> {
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            let v = rx
                .recv_timeout(left)
                .map_err(|_| "Codex didn't answer in time".to_string())?;
            if v["id"] != id {
                continue;
            }
            if let Some(m) = v["error"]["message"].as_str() {
                return Err(format!("Codex said: {m}"));
            }
            return Ok(v["result"].clone());
        }
    };
    let client = json!({"name": "observatory", "version": env!("CARGO_PKG_VERSION")});
    send(
        json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"clientInfo": client}}),
    )?;
    answer(1)?;
    send(json!({"jsonrpc": "2.0", "method": "initialized", "params": {}}))?;
    send(json!({"jsonrpc": "2.0", "id": 2, "method": "account/rateLimits/read", "params": {}}))?;
    answer(2)
}
