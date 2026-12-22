//! Claude Code hooks Observatory adds for status, beside the ones nebula
//! installs: `StopFailure` (a turn ended on an API or model error),
//! `PostToolUseFailure` (a tool call failed), `Elicitation` and
//! `ElicitationResult` (an MCP server asking you for input, and its answer),
//! and `SessionEnd`.
//!
//! Each worktree's `.claude/settings.local.json` gets one entry per event,
//! tagged `_observatoryStatus` with the build (so the installed app and a dev
//! build keep their own), merged in beside every other hook and never over
//! them. The command does nothing outside a nebula session (no
//! `NEBULA_AGENT_ID`), and otherwise hands the event to this binary in the
//! background (`--status-hook`), which appends one JSON line to
//! `hook-events.jsonl` in the app's folder (scope_guard.rs's `guard_dir()`)
//! and exits. Nothing goes over the network, so it can't hang on the app: an
//! app that isn't running just reads the lines later. Claude waits at most a
//! second for the hook, and the hook itself returns at once.
//!
//! Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
//! src/main/claude/hooks/claude-managed-hook-events.ts

use serde::Serialize;
use serde_json::{json, Map, Value};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

pub const FLAG: &str = "--status-hook";
const SETTINGS: &str = ".claude/settings.local.json";
const MARK: &str = "_observatoryStatus";
pub const LOG: &str = "hook-events.jsonl";
/// The events and whether each takes a matcher.
pub const EVENTS: &[(&str, bool)] = &[
    ("StopFailure", false),
    ("PostToolUseFailure", true),
    ("Elicitation", true),
    ("ElicitationResult", true),
    ("SessionEnd", false),
];
/// Longest text kept from an event's fields.
const MAX_TEXT: usize = 300;
/// The log is rotated once it passes this many bytes.
const MAX_LOG: u64 = 512 * 1024;

fn build() -> &'static str {
    if crate::app_dirs::DEV {
        "dev"
    } else {
        "app"
    }
}

/// The hook's command: inert outside nebula sessions; else the event goes to
/// this binary in the background, all of that half's output sent nowhere, so
/// Claude never waits on it. The input is read whole first: Claude Code's
/// runtime stops writing it once the hook has exited, which lost the end of
/// a large event (past 219 KB with its Bun 1.5 on Linux).
pub fn hook_command(exe: &str, dir: &str) -> String {
    let q = crate::scope_guard::quote;
    format!(
        "[ -n \"$NEBULA_AGENT_ID\" ] || exit 0; input=$(cat); {{ printf %s \"$input\" | {} {FLAG} --dir {}; }} >/dev/null 2>&1 & exit 0",
        q(exe),
        q(dir)
    )
}

/// `settings` with this build's status hooks taken out, and put back with
/// `command` when given. Every other hook is left as it was.
pub fn with_hooks(
    mut settings: Map<String, Value>,
    build: &str,
    command: Option<&str>,
) -> Result<Map<String, Value>, String> {
    let hooks = settings.entry("hooks").or_insert_with(|| json!({}));
    let Some(hooks) = hooks.as_object_mut() else {
        return Err("its hooks aren't an object".into());
    };
    for (event, matcher) in EVENTS {
        let list = hooks.entry(*event).or_insert_with(|| json!([]));
        let Some(list) = list.as_array_mut() else {
            return Err(format!("its {event} hooks aren't a list"));
        };
        list.retain(|g| g.get(MARK).and_then(Value::as_str) != Some(build));
        if let Some(command) = command {
            let mut group = json!({ MARK: build, "hooks": [{ "type": "command", "command": command, "timeout": 1 }] });
            if *matcher {
                group["matcher"] = json!("*");
            }
            list.push(group);
        }
        if list.is_empty() {
            hooks.remove(*event);
        }
    }
    if hooks.is_empty() {
        settings.remove("hooks");
    }
    Ok(settings)
}

/// Put the hooks in a checkout's settings or take them out, leaving the file
/// alone when that changes nothing or when it can't be read as JSON.
pub fn rewrite(checkout: &Path, build: &str, command: Option<&str>) -> Result<bool, String> {
    if !checkout.is_dir() {
        return Ok(false);
    }
    let path = checkout.join(SETTINGS);
    let now = match std::fs::read_to_string(&path) {
        Ok(text) => match serde_json::from_str::<Value>(&text) {
            Ok(Value::Object(m)) => m,
            _ => {
                return Err(format!(
                    "{} isn't a JSON object, so it was left alone",
                    path.display()
                ))
            }
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            if command.is_none() {
                return Ok(false);
            }
            Map::new()
        }
        Err(e) => return Err(format!("{}: {e}", path.display())),
    };
    let next =
        with_hooks(now.clone(), build, command).map_err(|e| format!("{}: {e}", path.display()))?;
    if next == now {
        return Ok(false);
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string_pretty(&Value::Object(next)).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.observatory-status-tmp");
    std::fs::write(&tmp, text + "\n").map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    Ok(true)
}

fn sync(worktrees: &[String], command: Option<&str>) -> Result<usize, String> {
    let mut changed = 0;
    let mut failed = Vec::new();
    for w in worktrees {
        match rewrite(Path::new(w), build(), command) {
            Ok(true) => changed += 1,
            Ok(false) => {}
            Err(e) => failed.push(e),
        }
    }
    match failed.first() {
        None => Ok(changed),
        Some(first) if failed.len() == 1 => Err(first.clone()),
        Some(first) => Err(format!("{first} (and {} more)", failed.len() - 1)),
    }
}

/// Put the status hooks in every worktree (`on`), or take them out of all of
/// them. Resolves with how many settings files changed.
#[tauri::command]
pub async fn status_hooks_sync(worktrees: Vec<String>, on: bool) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !on {
            return sync(&worktrees, None);
        }
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let dir = crate::scope_guard::guard_dir();
        let command = hook_command(&exe.to_string_lossy(), &dir.to_string_lossy());
        sync(&worktrees, Some(&command))
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---- the event, written down ----

#[derive(Serialize, Debug, PartialEq)]
pub struct Event {
    pub at: u64,
    pub agent: String,
    pub event: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub server: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

/// A field as text: a string as it is, anything else as JSON, on one line
/// and cut to MAX_TEXT characters.
fn text(v: Option<&Value>) -> Option<String> {
    let s = match v? {
        Value::Null => return None,
        Value::String(s) => s.clone(),
        other => other.to_string(),
    };
    let one = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if one.is_empty() {
        return None;
    }
    Some(if one.chars().count() > MAX_TEXT {
        one.chars().take(MAX_TEXT - 1).collect::<String>() + "…"
    } else {
        one
    })
}

/// What's kept of a hook's input: the event and the few fields the app
/// reads. Never the tool's input, which can hold anything.
pub fn event_of(input: &Value, agent: &str, at: u64) -> Option<Event> {
    let event = input.get("hook_event_name")?.as_str()?.to_string();
    if !EVENTS.iter().any(|(e, _)| *e == event) {
        return None;
    }
    let mut out = Event {
        at,
        agent: agent.to_string(),
        event: event.clone(),
        error: None,
        tool: None,
        message: None,
        server: None,
        reason: None,
    };
    match event.as_str() {
        "StopFailure" => {
            out.error = text(input.get("error"));
            out.message = text(input.get("last_assistant_message"));
        }
        "PostToolUseFailure" => {
            out.tool = text(input.get("tool_name"));
            out.error = text(
                input
                    .get("error")
                    .or_else(|| input.get("tool_response"))
                    .or_else(|| input.get("message")),
            );
        }
        "Elicitation" | "ElicitationResult" => {
            out.server = text(input.get("mcp_server_name"));
            out.message = text(input.get("message"));
            out.reason = text(input.get("action"));
        }
        _ => out.reason = text(input.get("reason")),
    }
    Some(out)
}

/// Append one line to the log, rotating it to `.1` once it's large.
pub fn append(dir: &Path, line: &str) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    let path = dir.join(LOG);
    if std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0) > MAX_LOG {
        let _ = std::fs::rename(&path, dir.join(format!("{LOG}.1")));
    }
    let mut f = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)?;
    f.write_all(format!("{line}\n").as_bytes())
}

/// The most of an event's input that's read; one cut short isn't JSON.
const MAX_INPUT: u64 = 16 * 1024 * 1024;

/// Stdin, read for at most two seconds and MAX_INPUT: a hook whose input
/// never closes doesn't leave this process behind.
fn read_stdin() -> Option<Value> {
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = std::io::stdin().take(MAX_INPUT).read_to_end(&mut buf);
        let _ = tx.send(buf);
    });
    let buf = rx.recv_timeout(std::time::Duration::from_secs(2)).ok()?;
    serde_json::from_slice(&buf).ok()
}

/// `--status-hook --dir <dir>`: write the event on stdin down. Always 0.
pub fn run_cli(args: &[String]) -> i32 {
    let dir = args
        .iter()
        .position(|a| a == "--dir")
        .and_then(|i| args.get(i + 1))
        .map(PathBuf::from)
        .unwrap_or_else(crate::scope_guard::guard_dir);
    let Ok(agent) = std::env::var("NEBULA_AGENT_ID") else {
        return 0;
    };
    let Some(input) = read_stdin() else {
        return 0;
    };
    let at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    if let Some(e) = event_of(&input, &agent, at) {
        if let Ok(line) = serde_json::to_string(&e) {
            let _ = append(&dir, &line);
        }
    }
    0
}

/// The events written since byte `from` of the log, and where it ends now.
/// A log that was rotated (shorter than `from`) is read from its start.
pub fn read_since(dir: &Path, from: u64) -> (Vec<Value>, u64) {
    let path = dir.join(LOG);
    let Ok(bytes) = std::fs::read(&path) else {
        return (Vec::new(), 0);
    };
    let len = bytes.len() as u64;
    let start = if from > len { 0 } else { from as usize };
    // Only whole lines: a line still being written is read next time.
    let body = &bytes[start..];
    let end = body
        .iter()
        .rposition(|b| *b == b'\n')
        .map(|i| i + 1)
        .unwrap_or(0);
    let events = String::from_utf8_lossy(&body[..end])
        .lines()
        .filter_map(|l| serde_json::from_str::<Value>(l).ok())
        .collect();
    (events, (start + end) as u64)
}

#[derive(Serialize)]
pub struct Events {
    events: Vec<Value>,
    offset: u64,
}

/// The status hooks' events since `offset` (0 for all the log holds).
#[tauri::command]
pub async fn status_hook_events(offset: u64) -> Events {
    tauri::async_runtime::spawn_blocking(move || {
        let (events, offset) = read_since(&crate::scope_guard::guard_dir(), offset);
        Events { events, offset }
    })
    .await
    .unwrap_or(Events {
        events: Vec::new(),
        offset,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "observatory-status-hooks-{name}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn hooks_merge_beside_everyone_elses_and_come_out_cleanly() {
        let nebula = json!({ "hooks": [{ "type": "command", "command": "nebula hook stop" }] });
        let scope = json!({ "_observatoryScope": "app", "matcher": "*", "hooks": [] });
        let mut before = Map::new();
        before.insert(
            "hooks".into(),
            json!({ "Stop": [nebula.clone()], "PreToolUse": [scope.clone()], "SessionEnd": [nebula.clone()] }),
        );
        before.insert("permissions".into(), json!({ "allow": ["Bash(ls)"] }));
        let on = with_hooks(before.clone(), "app", Some("cmd")).unwrap();
        let hooks = on["hooks"].as_object().unwrap();
        assert_eq!(hooks["Stop"], json!([nebula.clone()]));
        assert_eq!(hooks["PreToolUse"], json!([scope]));
        assert_eq!(hooks["SessionEnd"][0], nebula);
        assert_eq!(hooks["SessionEnd"][1][MARK], "app");
        assert_eq!(hooks["PostToolUseFailure"][0]["matcher"], "*");
        assert!(hooks["StopFailure"][0].get("matcher").is_none());
        assert_eq!(hooks["StopFailure"][0]["hooks"][0]["timeout"], 1);
        assert_eq!(on["permissions"], before["permissions"]);
        // Idempotent: again changes nothing.
        assert_eq!(with_hooks(on.clone(), "app", Some("cmd")).unwrap(), on);
        // A dev build's hooks are its own.
        let both = with_hooks(on.clone(), "dev", Some("dev cmd")).unwrap();
        assert_eq!(both["hooks"]["StopFailure"].as_array().unwrap().len(), 2);
        // Taken out, the file is as it was.
        assert_eq!(with_hooks(on, "app", None).unwrap(), before);
    }

    #[test]
    fn rewriting_a_checkout_writes_once_and_removes_the_file_it_made_empty() {
        let dir = temp("rewrite");
        assert!(rewrite(&dir, "app", Some("cmd")).unwrap());
        assert!(!rewrite(&dir, "app", Some("cmd")).unwrap());
        let path = dir.join(SETTINGS);
        let v: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(v["hooks"].as_object().unwrap().len(), EVENTS.len());
        assert!(rewrite(&dir, "app", None).unwrap());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "{}\n");
        std::fs::write(&path, "not json").unwrap();
        assert!(rewrite(&dir, "app", Some("cmd")).is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "not json");
        // A gone checkout, or none to take out of, is no change.
        assert!(!rewrite(&dir.join("gone"), "app", Some("cmd")).unwrap());
        let empty = temp("empty");
        assert!(!rewrite(&empty, "app", None).unwrap());
        assert!(!empty.join(SETTINGS).exists());
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&empty);
    }

    #[test]
    fn the_command_is_inert_outside_nebula_and_runs_in_the_background() {
        let c = hook_command("/Apps/Obs.app/obs", "/h/.config/observatory");
        assert!(c.starts_with("[ -n \"$NEBULA_AGENT_ID\" ] || exit 0;"));
        assert!(c.contains("'/Apps/Obs.app/obs' --status-hook --dir '/h/.config/observatory'"));
        assert!(c.ends_with(">/dev/null 2>&1 & exit 0"));
    }

    /// The command run the way Claude Code runs a hook: through `sh -c`,
    /// with the payload on stdin. A stand-in for the app copies its stdin
    /// to a file, so this checks the background job still gets the input: all
    /// of it, so the hook may not exit while there's more to come.
    #[cfg(unix)]
    #[test]
    fn the_background_job_gets_the_hooks_input_and_the_hook_returns_at_once() {
        use std::os::unix::fs::PermissionsExt;
        use std::process::{Command, Stdio};
        let dir = temp("shell");
        let fake = dir.join("fake-app");
        let out = dir.join("got");
        std::fs::write(
            &fake,
            format!(
                "#!/bin/sh\nsleep 0.5\ncat > '{0}.part'\nmv '{0}.part' '{0}'\n",
                out.display()
            ),
        )
        .unwrap();
        std::fs::set_permissions(&fake, std::fs::Permissions::from_mode(0o755)).unwrap();
        let cmd = hook_command(&fake.to_string_lossy(), &dir.to_string_lossy());
        // More than a pipe holds, as a failed edit of a large file sends.
        let input = format!(
            "{{\"hook_event_name\":\"SessionEnd\",\"pad\":\"{}\"}}",
            "x".repeat(300_000)
        );
        let (first, rest) = input.split_at(1000);
        let run = |agent: Option<&str>| {
            let mut c = Command::new("sh");
            c.arg("-c")
                .arg(&cmd)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped());
            match agent {
                Some(a) => c.env("NEBULA_AGENT_ID", a),
                None => c.env_remove("NEBULA_AGENT_ID"),
            };
            let mut child = c.spawn().unwrap();
            let mut stdin = child.stdin.take().unwrap();
            if agent.is_some() {
                stdin.write_all(first.as_bytes()).unwrap();
                std::thread::sleep(std::time::Duration::from_millis(100));
                assert!(
                    child.try_wait().unwrap().is_none(),
                    "it left before its input was all in"
                );
                stdin.write_all(rest.as_bytes()).unwrap();
            } else if let Err(e) = stdin.write_all(first.as_bytes()) {
                // It may be gone already: outside nebula it reads nothing.
                assert_eq!(e.kind(), std::io::ErrorKind::BrokenPipe);
            }
            drop(stdin);
            let started = std::time::Instant::now();
            let status = child.wait_with_output().unwrap();
            (status, started.elapsed())
        };
        let (outside, _) = run(None);
        assert!(outside.status.success());
        std::thread::sleep(std::time::Duration::from_millis(800));
        assert!(!out.exists(), "nothing runs outside a nebula session");
        let (inside, took) = run(Some("agent-1"));
        assert!(inside.status.success());
        assert!(inside.stdout.is_empty());
        // The hook doesn't wait for the job's 0.5 s.
        assert!(
            took < std::time::Duration::from_millis(400),
            "took {took:?}"
        );
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
        while !out.exists() && std::time::Instant::now() < deadline {
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        let got = std::fs::read_to_string(&out).unwrap();
        assert!(got == input, "got {} of {} bytes", got.len(), input.len());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn each_event_keeps_only_its_few_fields() {
        let stop = json!({ "hook_event_name": "StopFailure", "error": "rate_limit", "last_assistant_message": "API Error: 429\n  overloaded", "transcript_path": "/x" });
        assert_eq!(
            event_of(&stop, "a1", 5),
            Some(Event {
                at: 5,
                agent: "a1".into(),
                event: "StopFailure".into(),
                error: Some("rate_limit".into()),
                tool: None,
                message: Some("API Error: 429 overloaded".into()),
                server: None,
                reason: None,
            })
        );
        let tool = json!({ "hook_event_name": "PostToolUseFailure", "tool_name": "Bash", "tool_input": { "command": "secret" }, "error": "exit 1: no such file" });
        let e = event_of(&tool, "a1", 5).unwrap();
        assert_eq!(e.tool.as_deref(), Some("Bash"));
        assert_eq!(e.error.as_deref(), Some("exit 1: no such file"));
        assert!(!serde_json::to_string(&e).unwrap().contains("secret"));
        let ask = json!({ "hook_event_name": "Elicitation", "mcp_server_name": "linear", "message": "Which team?" });
        let e = event_of(&ask, "a1", 5).unwrap();
        assert_eq!(
            (e.server.as_deref(), e.message.as_deref()),
            (Some("linear"), Some("Which team?"))
        );
        let end = json!({ "hook_event_name": "SessionEnd", "reason": "prompt_input_exit" });
        assert_eq!(
            event_of(&end, "a1", 5).unwrap().reason.as_deref(),
            Some("prompt_input_exit")
        );
        assert_eq!(
            event_of(&json!({ "hook_event_name": "Stop" }), "a1", 5),
            None
        );
        assert_eq!(event_of(&json!({}), "a1", 5), None);
        let long = json!({ "hook_event_name": "StopFailure", "error": "x".repeat(1000) });
        assert_eq!(
            event_of(&long, "a", 1)
                .unwrap()
                .error
                .unwrap()
                .chars()
                .count(),
            MAX_TEXT
        );
    }

    #[test]
    fn the_log_is_read_by_whole_lines_from_an_offset_and_after_a_rotation() {
        let dir = temp("log");
        append(&dir, "{\"event\":\"StopFailure\"}").unwrap();
        append(&dir, "not json").unwrap();
        let (events, offset) = read_since(&dir, 0);
        assert_eq!(events, vec![json!({ "event": "StopFailure" })]);
        // A half-written line waits.
        let mut f = std::fs::OpenOptions::new()
            .append(true)
            .open(dir.join(LOG))
            .unwrap();
        f.write_all(b"{\"event\":\"Session").unwrap();
        let (none, same) = read_since(&dir, offset);
        assert!(none.is_empty());
        assert_eq!(same, offset);
        f.write_all(b"End\"}\n").unwrap();
        let (one, _) = read_since(&dir, offset);
        assert_eq!(one, vec![json!({ "event": "SessionEnd" })]);
        // Rotated: shorter than the offset, read from the start.
        std::fs::write(dir.join(LOG), "{\"event\":\"Elicitation\"}\n").unwrap();
        assert_eq!(
            read_since(&dir, 10_000).0,
            vec![json!({ "event": "Elicitation" })]
        );
        assert_eq!(read_since(&dir.join("none"), 3), (vec![], 0));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
