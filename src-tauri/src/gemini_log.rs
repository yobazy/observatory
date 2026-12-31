//! An Antigravity CLI (Gemini) conversation log
//! (`~/.gemini/antigravity-cli/brain/<id>/.system_generated/logs/transcript.jsonl`)
//! retold as Claude Code log lines, so the turn summary (`turns.rs`) and the
//! reader (`transcript.rs`) read Gemini threads the same way as Claude and Codex.

use serde_json::{json, Value};
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};

/// Where Antigravity CLI keeps a conversation's transcript.jsonl.
pub(crate) fn find_log(session: &str) -> Option<PathBuf> {
    log_in(&crate::gemini_launch::brain_root()?, session)
}

/// `session`'s transcript under `brain_root`.
pub(crate) fn log_in(brain_root: &Path, session: &str) -> Option<PathBuf> {
    let p = brain_root
        .join(session)
        .join(".system_generated/logs/transcript.jsonl");
    p.is_file().then_some(p)
}

/// Unwrap a JSON-encoded string stored inside Antigravity's tool args
/// (e.g. `"\"git status\""` -> `"git status"`).
fn unquote_arg(v: Option<&Value>) -> String {
    let Some(v) = v else {
        return String::new();
    };
    if let Some(s) = v.as_str() {
        if s.starts_with('"') && s.ends_with('"') && s.len() >= 2 {
            if let Ok(inner) = serde_json::from_str::<String>(s) {
                return inner;
            }
        }
        return s.to_string();
    }
    v.to_string()
}

/// Extract the user's message from `<USER_REQUEST>...</USER_REQUEST>` if wrapped.
fn unwrap_user_request(raw: &str) -> String {
    if let Some(start) = raw.find("<USER_REQUEST>") {
        let rest = &raw[start + "<USER_REQUEST>".len()..];
        if let Some(end) = rest.find("</USER_REQUEST>") {
            return rest[..end].trim().to_string();
        }
    }
    raw.trim().to_string()
}

/// Map an Antigravity tool call to the Claude Code tool name and input shape
/// that Observatory's Reader and TurnStrip understand.
fn map_tool(name: &str, args: &Value) -> (String, Value) {
    match name {
        "read_file" => (
            "Read".into(),
            json!({ "file_path": unquote_arg(args.get("Path")) }),
        ),
        "edit_file" => (
            "Edit".into(),
            json!({ "file_path": unquote_arg(args.get("Path")) }),
        ),
        "write_file" => (
            "Write".into(),
            json!({ "file_path": unquote_arg(args.get("Path")) }),
        ),
        "run_command" => {
            let cmd = unquote_arg(args.get("CommandLine"));
            let desc = unquote_arg(args.get("toolSummary"));
            if desc.is_empty() {
                ("Bash".into(), json!({ "command": cmd }))
            } else {
                (
                    "Bash".into(),
                    json!({ "command": cmd, "description": desc }),
                )
            }
        }
        "search_web" => (
            "WebSearch".into(),
            json!({ "query": unquote_arg(args.get("query")) }),
        ),
        "invoke_subagent" => (
            "Agent".into(),
            json!({
                "description": unquote_arg(args.get("Role")),
                "prompt": unquote_arg(args.get("Prompt")),
            }),
        ),
        "update_steps" => ("TodoWrite".into(), args.clone()),
        other => (other.to_string(), args.clone()),
    }
}

/// Translate one Antigravity `transcript.jsonl` line into zero or more Claude Code
/// JSONL lines. Tool call `i` in planner step `S` gets ID `g-<S+1+i>`, which
/// matches the `step_index` of its subsequent `GENERIC` tool result line.
pub(crate) fn as_claude(line: &str) -> Vec<String> {
    let Ok(v) = serde_json::from_str::<Value>(line) else {
        return Vec::new();
    };
    let kind = v.get("type").and_then(Value::as_str).unwrap_or("");
    let source = v.get("source").and_then(Value::as_str).unwrap_or("");
    let at = v.get("created_at").cloned().unwrap_or(Value::Null);
    let step_idx = v.get("step_index").and_then(Value::as_u64).unwrap_or(0);

    match (source, kind) {
        ("USER_EXPLICIT", "USER_INPUT") => {
            let raw = v.get("content").and_then(Value::as_str).unwrap_or("");
            let text = unwrap_user_request(raw);
            if text.is_empty() {
                return Vec::new();
            }
            vec![json!({
                "type": "user",
                "timestamp": at,
                "message": { "content": text }
            })
            .to_string()]
        }
        ("MODEL", "PLANNER_RESPONSE") => {
            let mut blocks = Vec::new();
            if let Some(thinking) = v.get("thinking").and_then(Value::as_str) {
                if !thinking.trim().is_empty() {
                    blocks.push(json!({ "type": "thinking", "thinking": thinking }));
                }
            }
            if let Some(text) = v.get("content").and_then(Value::as_str) {
                if !text.trim().is_empty() {
                    blocks.push(json!({ "type": "text", "text": text }));
                }
            }
            if let Some(calls) = v.get("tool_calls").and_then(Value::as_array) {
                for (i, tc) in calls.iter().enumerate() {
                    let name = tc.get("name").and_then(Value::as_str).unwrap_or("tool");
                    let args = tc.get("args").unwrap_or(&Value::Null);
                    let (tool, input) = map_tool(name, args);
                    let id = format!("g-{}", step_idx + 1 + i as u64);
                    blocks.push(json!({
                        "type": "tool_use",
                        "id": id,
                        "name": tool,
                        "input": input,
                    }));
                }
            }
            if blocks.is_empty() {
                return Vec::new();
            }
            let model = v.get("model").and_then(Value::as_str).unwrap_or("");
            let input_tokens = v.get("input_tokens").and_then(Value::as_u64).unwrap_or(0);
            let cache_read = v
                .get("cache_read_tokens")
                .and_then(Value::as_u64)
                .unwrap_or(0);
            let output_tokens = v.get("output_tokens").and_then(Value::as_u64).unwrap_or(0);
            vec![json!({
                "type": "assistant",
                "timestamp": at,
                "message": {
                    "model": model,
                    "usage": {
                        "input_tokens": input_tokens,
                        "cache_read_input_tokens": cache_read,
                        "output_tokens": output_tokens,
                    },
                    "content": blocks,
                }
            })
            .to_string()]
        }
        ("MODEL", "GENERIC") => {
            let id = format!("g-{step_idx}");
            let exit = v.get("exit_code").and_then(Value::as_i64);
            let status = v.get("status").and_then(Value::as_str).unwrap_or("");
            let is_error = exit.is_some_and(|c| c != 0) || status == "ERROR";
            let content = v.get("content").and_then(Value::as_str).unwrap_or("");
            vec![json!({
                "type": "user",
                "timestamp": at,
                "message": {
                    "content": [{
                        "type": "tool_result",
                        "tool_use_id": id,
                        "is_error": is_error,
                        "content": content,
                    }]
                }
            })
            .to_string()]
        }
        _ => Vec::new(),
    }
}

/// Full output of tool result `id` (`g-<step_index>`) from a Gemini transcript.
pub(crate) fn output(log: &Path, id: &str) -> std::io::Result<Option<String>> {
    let want_idx: u64 = match id.strip_prefix("g-").and_then(|s| s.parse().ok()) {
        Some(n) => n,
        None => return Ok(None),
    };
    let reader = BufReader::new(File::open(log)?);
    let needle = format!("\"step_index\":{want_idx}");
    for line in reader.split(b'\n') {
        let line = line?;
        let Ok(text) = std::str::from_utf8(&line) else {
            continue;
        };
        if !text.contains(&needle) {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(text) else {
            continue;
        };
        if v.get("step_index").and_then(Value::as_u64) == Some(want_idx) {
            return Ok(v.get("content").and_then(Value::as_str).map(str::to_string));
        }
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn translates_user_planner_and_tool_result() {
        let user_line = r#"{"step_index":0,"source":"USER_EXPLICIT","type":"USER_INPUT","status":"DONE","created_at":"2026-12-30T19:28:56Z","content":"<USER_REQUEST>\nHello Neon\n</USER_REQUEST>\n<ADDITIONAL_METADATA>x</ADDITIONAL_METADATA>"}"#;
        let out = as_claude(user_line);
        assert_eq!(out.len(), 1);
        let u: Value = serde_json::from_str(&out[0]).unwrap();
        assert_eq!(u["type"], "user");
        assert_eq!(u["message"]["content"], "Hello Neon");

        let planner_line = r#"{"step_index":1,"source":"MODEL","type":"PLANNER_RESPONSE","status":"DONE","created_at":"2026-12-30T19:28:57Z","model":"gemini-4-neon-medium","input_tokens":100,"cache_read_tokens":50,"output_tokens":20,"content":"Checking.","tool_calls":[{"name":"run_command","args":{"CommandLine":"\"git status\"","toolSummary":"\"Check git\""}}]}"#;
        let out = as_claude(planner_line);
        assert_eq!(out.len(), 1);
        let a: Value = serde_json::from_str(&out[0]).unwrap();
        assert_eq!(a["type"], "assistant");
        assert_eq!(a["message"]["model"], "gemini-4-neon-medium");
        assert_eq!(a["message"]["content"][1]["name"], "Bash");
        assert_eq!(a["message"]["content"][1]["id"], "g-2");
        assert_eq!(a["message"]["content"][1]["input"]["command"], "git status");

        let res_line = r#"{"step_index":2,"source":"MODEL","type":"GENERIC","status":"DONE","exit_code":0,"created_at":"2026-12-30T19:28:58Z","content":"clean"}"#;
        let out = as_claude(res_line);
        assert_eq!(out.len(), 1);
        let r: Value = serde_json::from_str(&out[0]).unwrap();
        assert_eq!(r["message"]["content"][0]["tool_use_id"], "g-2");
        assert_eq!(r["message"]["content"][0]["is_error"], false);
        assert_eq!(r["message"]["content"][0]["content"], "clean");
    }
}
