//! Reviewer approves: in a project on this level, the calls Claude Code would
//! ask you about go to a judge model first (Claude Opus 5.5, by `claude -p`),
//! through a `PermissionRequest` hook that runs this binary with
//! `--permissions` (permissions.rs). The judge sees the thread's latest
//! request and the call, and:
//!
//! - allows reading, edits inside the project, builds and tests;
//! - sends you anything destructive, outside the project, touching secrets or
//!   changing things over the network, as if there were no hook;
//! - refuses, with a reason the agent sees, only what plainly works against
//!   the task.
//!
//! When it's unsure, slow ([`TIMEOUT`]), or fails, you're asked as usual.
//! What Run free never touches (`~/Library`, keys, deleting outside the
//! checkout, force-pushing main) goes to you without asking the judge.
//! Every decision is added to `permission-log.jsonl` beside the app's
//! `permissions.json`, which the project's card shows.

use crate::permissions::{real, temp_dirs, Call, Check, Config, LEVEL_REVIEW};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::AppHandle;

pub const MODEL: &str = "claude-opus-5-5";
/// Under the hook's own 90 s (permission_hooks.rs), so a slow judge still
/// ends in "ask you" rather than Claude Code dropping the hook.
pub const TIMEOUT: Duration = Duration::from_secs(60);
const LOG_FILE: &str = "permission-log.jsonl";
/// Past this the log starts over, keeping the previous one as `.1`.
const LOG_MAX: u64 = 2 * 1024 * 1024;

const POLICY: &str = "You approve tool calls for a coding agent working in one project, \
in place of its user. Decide this one call.\n\
ALLOW: reading or searching files and the web; edits and new files inside the project; \
builds, tests, linters, formatters, package installs into the project; local git that \
doesn't rewrite shared history (status, diff, add, commit, branch, a push of the \
current feature branch).\n\
ASK (the user decides): anything destructive (deleting what isn't plainly build output, \
reset --hard, force pushes, dropping data); anything outside the project folders listed; \
anything touching secrets, keys, tokens, credentials or sign-ins; anything that changes \
things over the network (deploys, publishing, PRs or issues, merges, sending messages, \
API calls that write, pushes to main); system changes (sudo, installs outside the \
project, settings); MCP tools that act on outside services; and anything you're unsure of.\n\
DENY: only a call that plainly works against the user's request or is clearly harmful \
with no reason in the task. Prefer ASK to DENY.\n\
Reply with one line: ALLOW, ASK or DENY, a colon, and a reason of at most 15 words.";

/// What the judge said, as `claude -p --output-format json` reports it.
#[derive(Debug, Clone, PartialEq)]
pub struct Reply {
    pub text: String,
    pub cost_usd: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Verdict {
    Allow,
    Deny,
    Ask,
}

/// One decision, as logged.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Entry {
    /// Unix milliseconds.
    pub at: u64,
    /// The project's main checkout, as its card has it.
    pub project: String,
    pub cwd: String,
    pub agent: String,
    pub session: String,
    pub tool: String,
    /// The call in a line: the command, the path, or the input cut short.
    pub call: String,
    pub verdict: Verdict,
    /// Who decided: "judge", "rule" (Run free's limits), "timeout" or "error".
    pub by: String,
    pub reason: String,
    /// How long the agent waited on the judge.
    pub ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cost_usd: Option<f64>,
}

/// The judge's verdict and reason from its reply: the last line that starts
/// with one. Anything else isn't an answer.
pub fn parse(text: &str) -> Option<(Verdict, String)> {
    text.lines().rev().find_map(|line| {
        let line = line.trim().trim_start_matches(['*', '`', '"']);
        let (word, rest) = line.split_once(':').unwrap_or((line, ""));
        let verdict = match word
            .trim()
            .trim_end_matches(['*', '`'])
            .to_ascii_uppercase()
            .as_str()
        {
            "ALLOW" => Verdict::Allow,
            "DENY" => Verdict::Deny,
            "ASK" => Verdict::Ask,
            _ => return None,
        };
        let reason = rest.trim().trim_end_matches(['*', '`', '"']).trim();
        Some((verdict, reason.to_string()))
    })
}

fn cut(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        return s.to_string();
    }
    let head: String = s.chars().take(max).collect();
    format!("{head}…")
}

/// The call in a line, for the log and the card.
pub fn summary(tool: &str, input: &Value) -> String {
    let s = |k: &str| input.get(k).and_then(Value::as_str);
    let line = s("command")
        .or_else(|| s("file_path"))
        .or_else(|| s("notebook_path"))
        .or_else(|| s("url"))
        .or_else(|| s("pattern"))
        .map(str::to_string)
        .unwrap_or_else(|| input.to_string());
    let line = line.split_whitespace().collect::<Vec<_>>().join(" ");
    if line.is_empty() || line == "null" {
        tool.to_string()
    } else {
        cut(&line, 300)
    }
}

/// The thread's latest request, from the end of its transcript: the last user
/// message that's text rather than a tool's result.
pub fn latest_request(transcript: &Path) -> Option<String> {
    let mut f = std::fs::File::open(transcript).ok()?;
    let len = f.metadata().ok()?.len();
    f.seek(SeekFrom::Start(len.saturating_sub(1024 * 1024)))
        .ok()?;
    let mut buf = Vec::new();
    f.read_to_end(&mut buf).ok()?;
    let text = String::from_utf8_lossy(&buf);
    text.lines().rev().find_map(|line| {
        let v: Value = serde_json::from_str(line).ok()?;
        if v.get("type")?.as_str()? != "user" || v.get("isMeta") == Some(&Value::Bool(true)) {
            return None;
        }
        let content = v.get("message")?.get("content")?;
        let said = match content {
            Value::String(s) => s.clone(),
            Value::Array(parts) => parts
                .iter()
                .filter(|p| p.get("type").and_then(Value::as_str) == Some("text"))
                .filter_map(|p| p.get("text").and_then(Value::as_str))
                .collect::<Vec<_>>()
                .join("\n"),
            _ => return None,
        };
        let said = said.trim();
        (!said.is_empty() && !said.starts_with('<')).then(|| said.to_string())
    })
}

/// What the judge is asked, after [`POLICY`] (its system prompt).
pub fn prompt(roots: &[PathBuf], request: Option<&str>, tool: &str, input: &Value) -> String {
    let mut input = input.clone();
    // A file's whole new text is more than the judge needs.
    for k in ["content", "new_string", "old_string", "new_source"] {
        if let Some(Value::String(s)) = input.get_mut(k) {
            *s = cut(s, 1500);
        }
    }
    let mut folders: Vec<String> = roots.iter().map(|r| r.display().to_string()).collect();
    folders.dedup();
    format!(
        "Project folders: {}\n\nThe user's latest request:\n{}\n\nThe call:\ntool: {tool}\ninput: {}",
        folders.join(", "),
        request.map_or("(not available)".into(), |r| cut(r, 2000)),
        cut(&input.to_string(), 4000),
    )
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

/// The decision for one `PermissionRequest`, with `judge` asked when the call
/// needs it. None when the hook should say nothing and log nothing: not a
/// nebula thread, a lead, or a project not on Reviewer approves.
pub fn review(
    config: &Config,
    call: &Value,
    agent: &str,
    home: PathBuf,
    judge: &dyn Fn(&str) -> Result<Reply, String>,
) -> Option<Entry> {
    if agent.is_empty() || config.skip.iter().any(|s| s == agent) {
        return None;
    }
    let cwd = PathBuf::from(call.get("cwd")?.as_str()?);
    let roots = config.roots(&cwd, LEVEL_REVIEW)?;
    let s = |k: &str| call.get(k).and_then(Value::as_str).unwrap_or("");
    let tool = s("tool_name");
    let input = call.get("tool_input").cloned().unwrap_or(Value::Null);
    let mut entry = Entry {
        at: now_ms(),
        project: roots
            .last()
            .map(|r| r.display().to_string())
            .unwrap_or_default(),
        cwd: cwd.display().to_string(),
        agent: agent.to_string(),
        session: s("session_id").to_string(),
        tool: tool.to_string(),
        call: summary(tool, &input),
        verdict: Verdict::Ask,
        by: "rule".into(),
        reason: String::new(),
        ms: 0,
        cost_usd: None,
    };
    let check = Check {
        roots: roots.clone(),
        home: real(&home),
        cwd: real(&cwd),
        temp: temp_dirs(),
    };
    if let Call::Deny(why) = check.judge(tool, &input) {
        entry.reason = why.replace("Run free", "Reviewer approves");
        return Some(entry);
    }
    let request = Some(s("transcript_path"))
        .filter(|p| !p.is_empty())
        .and_then(|p| latest_request(Path::new(p)));
    let started = Instant::now();
    let reply = judge(&prompt(&roots, request.as_deref(), tool, &input));
    entry.ms = started.elapsed().as_millis() as u64;
    match reply {
        Ok(reply) => {
            entry.cost_usd = reply.cost_usd;
            match parse(&reply.text) {
                Some((verdict, reason)) => {
                    entry.by = "judge".into();
                    entry.verdict = verdict;
                    entry.reason = reason;
                }
                None => {
                    entry.by = "error".into();
                    entry.reason =
                        format!("the judge didn't answer: {}", cut(reply.text.trim(), 120));
                }
            }
        }
        Err(e) if e == TIMED_OUT => {
            entry.by = "timeout".into();
            entry.reason = format!("the judge took over {} s", TIMEOUT.as_secs());
        }
        Err(e) => {
            entry.by = "error".into();
            entry.reason = cut(&e, 200);
        }
    }
    Some(entry)
}

/// What the hook prints: nothing for Ask, so Claude Code asks you.
pub fn hook_output(e: &Entry) -> Option<Value> {
    let decision = match e.verdict {
        Verdict::Ask => return None,
        Verdict::Allow => json!({ "behavior": "allow" }),
        Verdict::Deny => json!({
            "behavior": "deny",
            "message": format!("Observatory's reviewer refused this: {}", e.reason),
        }),
    };
    Some(json!({ "hookSpecificOutput": {
        "hookEventName": "PermissionRequest",
        "decision": decision,
    }}))
}

const TIMED_OUT: &str = "timed out";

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

/// Ask Opus with `claude -p`: no tools, no saved session, no MCP. The policy
/// is the whole system prompt, so it's cached across calls, and with no
/// settings or CLAUDE.md loaded the judge reads about 600 tokens, not 5,000,
/// and none of your own hooks run for it. It runs outside the thread's
/// environment too, so nebula doesn't take it for the thread.
fn ask_claude(prompt: &str) -> Result<Reply, String> {
    let mut cmd = Command::new("claude");
    cmd.args([
        "-p",
        "--model",
        MODEL,
        "--system-prompt",
        POLICY,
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

pub fn log_path(config_dir: &Path) -> PathBuf {
    config_dir.join(LOG_FILE)
}

/// Add one line to the log, starting it over past [`LOG_MAX`].
pub fn append(path: &Path, e: &Entry) -> Result<(), String> {
    if std::fs::metadata(path).is_ok_and(|m| m.len() > LOG_MAX) {
        let _ = std::fs::rename(path, path.with_extension("jsonl.1"));
    }
    let line = serde_json::to_string(e).map_err(|e| e.to_string())?;
    let mut f = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .map_err(|e| e.to_string())?;
    writeln!(f, "{line}").map_err(|e| e.to_string())
}

/// The hook: decide, log, print. Always exits 0, so a failure here asks you.
pub fn run(config: &Config, call: &Value, agent: &str, home: PathBuf, log: Option<&Path>) -> i32 {
    let Some(entry) = review(config, call, agent, home, &ask_claude) else {
        return 0;
    };
    if let Some(log) = log {
        let _ = append(log, &entry);
    }
    if let Some(out) = hook_output(&entry) {
        println!("{out}");
    }
    0
}

/// The newest `limit` decisions for the project whose main checkout is
/// `root`, newest first. Unreadable lines are skipped.
pub fn read_log(path: &Path, root: &str, limit: usize) -> Vec<Entry> {
    let root = real(Path::new(root)).display().to_string();
    let text = std::fs::read_to_string(path).unwrap_or_default();
    text.lines()
        .rev()
        .filter_map(|l| serde_json::from_str::<Entry>(l).ok())
        .filter(|e| e.project == root)
        .take(limit)
        .collect()
}

#[tauri::command]
pub fn permission_log(
    app: AppHandle,
    root: String,
    limit: Option<usize>,
) -> Result<Vec<Entry>, String> {
    let path = log_path(&crate::app_dirs::config_dir(&app)?);
    Ok(read_log(&path, &root, limit.unwrap_or(50)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::permissions::ProjectRule;
    use std::cell::RefCell;

    fn scratch(name: &str) -> PathBuf {
        let d =
            std::env::temp_dir().join(format!("observatory-judge-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        real(&d)
    }

    /// A project on Reviewer approves in `d/shop`, with a transcript.
    fn setup(d: &Path, level: &str) -> (Config, PathBuf) {
        let shop = d.join("shop");
        std::fs::create_dir_all(shop.join(".git")).unwrap();
        let transcript = d.join("t.jsonl");
        std::fs::write(
            &transcript,
            [
                r#"{"type":"user","message":{"role":"user","content":"Add a dark mode toggle"}}"#,
                r#"{"type":"assistant","message":{"content":[{"type":"text","text":"On it"}]}}"#,
                r#"{"type":"user","message":{"role":"user","content":[{"type":"tool_result","content":"ok"}]}}"#,
            ]
            .join("\n"),
        )
        .unwrap();
        let config = Config {
            projects: vec![ProjectRule {
                root: shop.to_string_lossy().into(),
                level: level.into(),
            }],
            skip: vec!["lead-1".into()],
        };
        (config, transcript)
    }

    fn call(cwd: &Path, transcript: &Path, tool: &str, input: Value) -> Value {
        json!({
            "hook_event_name": "PermissionRequest",
            "session_id": "s1",
            "transcript_path": transcript,
            "cwd": cwd,
            "tool_name": tool,
            "tool_input": input,
        })
    }

    fn says(text: &str) -> impl Fn(&str) -> Result<Reply, String> {
        let text = text.to_string();
        move |_| {
            Ok(Reply {
                text: text.clone(),
                cost_usd: Some(0.012),
            })
        }
    }

    #[test]
    fn the_judges_allow_and_deny_are_passed_on_and_logged_with_cost() {
        let d = scratch("allow");
        let (config, t) = setup(&d, "review");
        let shop = d.join("shop");
        let asked = RefCell::new(String::new());
        let judge = |p: &str| {
            *asked.borrow_mut() = p.to_string();
            Ok(Reply {
                text: "ALLOW: runs the project's tests".into(),
                cost_usd: Some(0.012),
            })
        };
        let c = call(&shop, &t, "Bash", json!({ "command": "npm test" }));
        let e = review(&config, &c, "a1", d.clone(), &judge).unwrap();
        assert_eq!(e.verdict, Verdict::Allow);
        assert_eq!(e.by, "judge");
        assert_eq!(e.reason, "runs the project's tests");
        assert_eq!(e.call, "npm test");
        assert_eq!(e.cost_usd, Some(0.012));
        assert_eq!(e.project, shop.display().to_string());
        // The judge saw the request and the call.
        let asked = asked.borrow();
        assert!(asked.contains("Add a dark mode toggle"), "{asked}");
        assert!(asked.contains("tool: Bash"));
        assert!(asked.contains(r#""command":"npm test""#));
        assert_eq!(
            hook_output(&e).unwrap(),
            json!({ "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": { "behavior": "allow" } } })
        );

        let no = review(
            &config,
            &c,
            "a1",
            d.clone(),
            &says("DENY: unrelated to the task"),
        )
        .unwrap();
        assert_eq!(no.verdict, Verdict::Deny);
        let out = hook_output(&no).unwrap();
        assert_eq!(out["hookSpecificOutput"]["decision"]["behavior"], "deny");
        assert_eq!(
            out["hookSpecificOutput"]["decision"]["message"],
            "Observatory's reviewer refused this: unrelated to the task"
        );

        let log = log_path(&d);
        append(&log, &e).unwrap();
        append(&log, &no).unwrap();
        let read = read_log(&log, &shop.to_string_lossy(), 10);
        assert_eq!(read.len(), 2);
        assert_eq!(read[0].verdict, Verdict::Deny);
        assert_eq!(read[1], e);
        assert!(read_log(&log, "/elsewhere", 10).is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn unsure_slow_failing_or_garbled_judges_leave_it_to_you() {
        let d = scratch("ask");
        let (config, t) = setup(&d, "review");
        let c = call(
            &d.join("shop"),
            &t,
            "Bash",
            json!({ "command": "gh pr merge 3" }),
        );
        type Judge = Box<dyn Fn(&str) -> Result<Reply, String>>;
        let cases: Vec<(Judge, &str, &str)> = vec![
            (
                Box::new(says("ASK: merges a pull request")),
                "judge",
                "merges a pull request",
            ),
            (
                Box::new(|_: &str| Err(TIMED_OUT.to_string())),
                "timeout",
                "the judge took over 60 s",
            ),
            (
                Box::new(|_: &str| Err("couldn't run claude: not found".to_string())),
                "error",
                "couldn't run claude: not found",
            ),
            (
                Box::new(says("I think this is probably fine")),
                "error",
                "the judge didn't answer: I think this is probably fine",
            ),
        ];
        for (judge, by, reason) in cases {
            let e = review(&config, &c, "a1", d.clone(), &*judge).unwrap();
            assert_eq!(
                (e.verdict, e.by.as_str(), e.reason.as_str()),
                (Verdict::Ask, by, reason)
            );
            assert_eq!(hook_output(&e), None);
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn run_frees_limits_go_to_you_without_asking_the_judge() {
        let d = scratch("rule");
        let (config, t) = setup(&d, "review");
        let never = |_: &str| -> Result<Reply, String> { panic!("the judge was asked") };
        for input in [
            json!({ "command": "rm -rf ~" }),
            json!({ "command": "git push --force origin main" }),
            json!({ "command": "cat ~/.ssh/id_ed25519" }),
        ] {
            let c = call(&d.join("shop"), &t, "Bash", input);
            // A home outside the temp folder, where the scratch project is.
            let e = review(&config, &c, "a1", PathBuf::from("/Users/me"), &never).unwrap();
            assert_eq!((e.verdict, e.by.as_str()), (Verdict::Ask, "rule"));
            assert!(!e.reason.contains("Run free"), "{}", e.reason);
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn other_levels_leads_and_plain_sessions_are_left_alone() {
        let d = scratch("skip");
        let never = |_: &str| -> Result<Reply, String> { panic!("the judge was asked") };
        let (review_cfg, t) = setup(&d, "review");
        let c = call(
            &d.join("shop"),
            &t,
            "Bash",
            json!({ "command": "npm test" }),
        );
        assert_eq!(review(&review_cfg, &c, "", d.clone(), &never), None);
        assert_eq!(review(&review_cfg, &c, "lead-1", d.clone(), &never), None);
        let elsewhere = call(&d, &t, "Bash", json!({ "command": "npm test" }));
        assert_eq!(
            review(&review_cfg, &elsewhere, "a1", d.clone(), &never),
            None
        );
        let (free_cfg, _) = setup(&d, "free");
        assert_eq!(review(&free_cfg, &c, "a1", d.clone(), &never), None);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn verdicts_are_read_from_the_replys_last_verdict_line() {
        assert_eq!(
            parse("ALLOW: in-project edit"),
            Some((Verdict::Allow, "in-project edit".into()))
        );
        assert_eq!(
            parse("Thinking…\n**ASK**: pushes to main"),
            Some((Verdict::Ask, "pushes to main".into()))
        );
        assert_eq!(parse("deny"), Some((Verdict::Deny, String::new())));
        assert_eq!(parse("Allowed, I suppose"), None);
        assert_eq!(parse(""), None);
    }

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

    #[test]
    fn a_big_write_is_cut_short_for_the_judge() {
        let big = "x".repeat(10_000);
        let p = prompt(
            &[PathBuf::from("/code/shop")],
            None,
            "Write",
            &json!({ "file_path": "/code/shop/a", "content": big }),
        );
        assert!(p.len() < 8000, "{}", p.len());
        assert!(p.contains("Project folders: /code/shop"));
        assert!(p.contains("(not available)"));
        assert_eq!(
            summary(
                "Write",
                &json!({ "file_path": "/code/shop/a", "content": "y" })
            ),
            "/code/shop/a"
        );
        assert_eq!(summary("TodoWrite", &Value::Null), "TodoWrite");
    }
}
