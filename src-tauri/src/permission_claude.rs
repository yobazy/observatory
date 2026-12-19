//! Asking the judge (permission_judge.rs): Claude Opus 5.5 through `claude -p`,
//! with a time limit, and its JSON reply read for the verdict text and cost.

use crate::permission_judge::{cut, Reply};
use serde_json::Value;
use std::io::{Read, Write};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

pub const MODEL: &str = "claude-opus-5-5";
/// Under the hook's own 90 s (permission_hooks.rs), so a slow judge still
/// ends in "ask you" rather than Claude Code dropping the hook.
pub const TIMEOUT: Duration = Duration::from_secs(60);
pub const TIMED_OUT: &str = "timed out";

/// The judge's reply from `claude -p --output-format json`'s output.
fn read_reply(out: &str) -> Result<Reply, String> {
    let v: Value = serde_json::from_str(out.trim())
        .map_err(|_| format!("unreadable reply: {}", cut(out.trim(), 120)))?;
    if v.get("is_error") == Some(&Value::Bool(true)) {
        let why = v
            .get("result")
            .and_then(Value::as_str)
            .unwrap_or("an error");
        return Err(format!("claude said: {}", cut(why, 160)));
    }
    Ok(Reply {
        text: v
            .get("result")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
        cost_usd: v.get("total_cost_usd").and_then(Value::as_f64),
    })
}

/// Ask Opus with `claude -p`: no tools, no saved session, no MCP. `policy`
/// is the whole system prompt, so it's cached across calls, and with no
/// settings or CLAUDE.md loaded the judge reads about 600 tokens, not 5,000,
/// and none of your own hooks run for it. It runs outside the thread's
/// environment too, so nebula doesn't take it for the thread.
pub fn ask_claude(policy: &str, prompt: &str) -> Result<Reply, String> {
    let mut cmd = Command::new("claude");
    cmd.args([
        "-p",
        "--model",
        MODEL,
        "--system-prompt",
        policy,
        "--setting-sources",
        "",
        "--tools",
        "",
        "--no-session-persistence",
        "--strict-mcp-config",
        "--output-format",
        "json",
    ]);
    for (k, _) in std::env::vars_os() {
        let k = k.to_string_lossy();
        if k.starts_with("NEBULA_") || k == "CLAUDECODE" {
            cmd.env_remove(k.as_ref());
        }
    }
    cmd.env("CLAUDE_CODE_DISABLE_CLAUDE_MDS", "1");
    let mut child = cmd
        .current_dir(std::env::temp_dir())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("couldn't run claude: {e}"))?;
    let mut stdin = child.stdin.take().expect("piped");
    let prompt = prompt.to_string();
    std::thread::spawn(move || {
        let _ = stdin.write_all(prompt.as_bytes());
    });
    let drain = |mut pipe: Box<dyn Read + Send>| {
        std::thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = pipe.read_to_end(&mut buf);
            buf
        })
    };
    let out = drain(Box::new(child.stdout.take().expect("piped")));
    let err = drain(Box::new(child.stderr.take().expect("piped")));
    let deadline = Instant::now() + TIMEOUT;
    let status = loop {
        match child.try_wait().map_err(|e| e.to_string())? {
            Some(status) => break status,
            None if Instant::now() > deadline => {
                let _ = child.kill();
                return Err(TIMED_OUT.into());
            }
            None => std::thread::sleep(Duration::from_millis(50)),
        }
    };
    let out = String::from_utf8_lossy(&out.join().unwrap_or_default()).into_owned();
    if !status.success() && out.trim().is_empty() {
        let err = String::from_utf8_lossy(&err.join().unwrap_or_default()).into_owned();
        return Err(format!("claude failed: {}", cut(err.trim(), 160)));
    }
    read_reply(&out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claudes_json_reply_gives_the_text_and_cost() {
        let ok = read_reply(r#"{"type":"result","subtype":"success","is_error":false,"result":"ALLOW: ok","total_cost_usd":0.0213,"duration_ms":4100}"#).unwrap();
        assert_eq!(
            ok,
            Reply {
                text: "ALLOW: ok".into(),
                cost_usd: Some(0.0213)
            }
        );
        assert_eq!(
            read_reply(r#"{"is_error":true,"result":"Not logged in"}"#).unwrap_err(),
            "claude said: Not logged in"
        );
        assert!(read_reply("Error: oops").is_err());
    }
}
