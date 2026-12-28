//! A Codex thread's log (`~/.codex/sessions/YYYY/MM/DD/rollout-…-<id>.jsonl`)
//! retold as Claude Code log lines, so the turn summary (`turns.rs`) and the
//! reader (`transcript.rs`) read both kinds of thread the same way. Codex
//! records each finished item once, result included: a command becomes a
//! tool call and its result back to back, and a file change one Edit per file.

use serde_json::{json, Value};
use std::path::{Path, PathBuf};

/// Where Codex keeps its sessions.
pub(crate) fn sessions_root() -> Option<PathBuf> {
    let home = match std::env::var_os("CODEX_HOME") {
        Some(dir) => PathBuf::from(dir),
        None => PathBuf::from(std::env::var_os("HOME")?).join(".codex"),
    };
    Some(home.join("sessions"))
}

/// The rollout whose name ends in `session`, newest day first: a thread is
/// usually recent, and the folders are dated.
pub(crate) fn find_log(session: &str) -> Option<PathBuf> {
    log_in(&sessions_root()?, session)
}

/// `session`'s rollout among those in `root`.
pub(crate) fn log_in(root: &Path, session: &str) -> Option<PathBuf> {
    find_in(root, &format!("-{session}.jsonl"), 3)
}

/// The provider a rollout says its conversation is on ("openai").
pub(crate) fn provider(log: &Path) -> Option<String> {
    let mut first = String::new();
    std::io::BufRead::read_line(
        &mut std::io::BufReader::new(std::fs::File::open(log).ok()?),
        &mut first,
    )
    .ok()?;
    let meta: Value = serde_json::from_str(&first).ok()?;
    meta["payload"]["model_provider"]
        .as_str()
        .map(str::to_string)
}

fn find_in(dir: &Path, suffix: &str, depth: u8) -> Option<PathBuf> {
    let mut entries: Vec<PathBuf> = std::fs::read_dir(dir)
        .ok()?
        .flatten()
        .map(|e| e.path())
        .collect();
    entries.sort_unstable_by(|a, b| b.cmp(a));
    if depth == 0 {
        return entries.into_iter().find(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.ends_with(suffix))
        });
    }
    entries
        .iter()
        .filter(|p| p.is_dir())
        .find_map(|p| find_in(p, suffix, depth - 1))
}

fn str_of<'a>(v: &'a Value, key: &str) -> &'a str {
    v.get(key).and_then(|x| x.as_str()).unwrap_or("")
}

/// A Codex command as the Claude Code tool that does the same thing, and
/// its input: a plain read, search or listing gets its own name, so the
/// summary counts it as looking rather than running.
fn as_tool(item: &Value) -> (&'static str, Value) {
    let shell = item
        .get("command")
        .and_then(|c| c.as_array())
        .and_then(|a| a.last())
        .and_then(|c| c.as_str())
        .unwrap_or("");
    let parsed = item.get("parsed_cmd").and_then(|p| p.as_array());
    if let Some([one]) = parsed.map(|p| p.as_slice()) {
        let cmd = str_of(one, "cmd");
        match str_of(one, "type") {
            "read" if !str_of(one, "path").is_empty() => {
                return ("Read", json!({ "file_path": str_of(one, "path") }))
            }
            "search" => return ("Grep", json!({ "pattern": cmd })),
            "list_files" => return ("Glob", json!({ "pattern": cmd })),
            _ => {}
        }
    }
    ("Bash", json!({ "command": shell }))
}

fn user(at: &Value, content: Value) -> String {
    json!({ "type": "user", "timestamp": at, "message": { "content": content } }).to_string()
}

fn assistant(at: &Value, content: Value) -> String {
    json!({ "type": "assistant", "timestamp": at, "message": { "content": content } }).to_string()
}

/// A call and its result, as Claude Code logs them on two lines.
fn call(at: &Value, id: &str, tool: &str, input: Value, ok: bool) -> [String; 2] {
    [
        assistant(
            at,
            json!([{ "type": "tool_use", "id": id, "name": tool, "input": input }]),
        ),
        user(
            at,
            json!([{ "type": "tool_result", "tool_use_id": id, "is_error": !ok }]),
        ),
    ]
}

/// A file change's files, each as the Claude Code tool that does the same,
/// its path, and what Claude Code would log of its result: a new file's
/// content (`"type": "create"`), a deleted one's (`"delete"`), an update's
/// patch, and where a moved file came from (`movedFrom`). Codex logs the
/// changes keyed by path (`{ "type": "update", "unified_diff", "move_path" }`)
/// or as a list (`{ "path", "kind": { "type", "move_path" }, "diff" }`).
fn file_changes(item: &Value) -> Vec<(&'static str, String, Option<Value>)> {
    let listed: Vec<(String, &Value)> = match item.get("changes") {
        Some(Value::Object(by_path)) => by_path.iter().map(|(p, c)| (p.clone(), c)).collect(),
        Some(Value::Array(list)) => list
            .iter()
            .map(|c| (str_of(c, "path").to_string(), c))
            .collect(),
        _ => vec![],
    };
    listed
        .into_iter()
        .filter(|(path, _)| !path.is_empty())
        .map(|(path, c)| {
            let kind = c.get("kind").unwrap_or(c);
            let kind_type = kind.as_str().unwrap_or_else(|| str_of(kind, "type"));
            let text = |keys: &[&str]| {
                keys.iter()
                    .find_map(|k| c.get(*k)?.as_str())
                    .map(str::to_string)
            };
            let moved = [kind, c]
                .iter()
                .find_map(|v| v.get("move_path")?.as_str())
                .map(str::to_string);
            match kind_type {
                "add" | "delete" => {
                    let content = text(&["content", "diff"]).unwrap_or_default();
                    let kind = if kind_type == "add" {
                        "create"
                    } else {
                        "delete"
                    };
                    let tool = if kind_type == "add" { "Write" } else { "Edit" };
                    (
                        tool,
                        path,
                        Some(json!({ "type": kind, "content": content })),
                    )
                }
                _ => {
                    let hunks = text(&["unified_diff", "diff"]).map(|d| hunks_of(&d));
                    let mut result = json!({ "structuredPatch": hunks.unwrap_or_default() });
                    let to = match moved {
                        Some(to) => {
                            result["movedFrom"] = Value::String(path);
                            to
                        }
                        None => path,
                    };
                    ("Edit", to, Some(result))
                }
            }
        })
        .collect()
}

/// A unified diff's hunks as Claude Code's `structuredPatch` holds them;
/// the file headers ahead of the first are skipped.
pub(crate) fn hunks_of(diff: &str) -> Vec<Value> {
    let mut hunks: Vec<Value> = vec![];
    for line in diff.lines() {
        if let Some(head) = line.strip_prefix("@@ -") {
            let mut parts = head.split(' ');
            let old = parts.next().unwrap_or("");
            let new = parts.next().unwrap_or("").trim_start_matches('+');
            let (old_start, old_lines) = range_of(old);
            let (new_start, new_lines) = range_of(new);
            hunks.push(json!({ "oldStart": old_start, "oldLines": old_lines,
                "newStart": new_start, "newLines": new_lines, "lines": [] }));
        } else if let Some(Value::Array(lines)) = hunks.last_mut().map(|h| &mut h["lines"]) {
            lines.push(Value::String(line.to_string()));
        }
    }
    hunks
}

/// A hunk header's "11,3" as its start and count; "11" alone counts 1.
fn range_of(range: &str) -> (i64, i64) {
    let num = |n: &str| n.parse().unwrap_or(0);
    match range.split_once(',') {
        Some((start, count)) => (num(start), num(count)),
        None => (num(range), 1),
    }
}

/// A line of our own between the Claude Code ones: the turn is open, or over.
fn turn_mark(open: bool) -> String {
    json!({ "type": "system", "subtype": "codex_turn", "open": open }).to_string()
}

/// The line Claude Code ends a turn with, which the reader takes as the CLI
/// being back at its prompt (`transcript.rs`).
fn turn_over(at: &Value) -> String {
    json!({ "type": "system", "subtype": "turn_duration", "timestamp": at }).to_string()
}

/// Whether a turn event is about a turn inside another.
pub(crate) fn is_nested(p: &Value) -> bool {
    let parent = p.pointer("/turn_attribution/parent_turn_id");
    let root = str_of(p, "root_turn_id");
    parent.is_some_and(|v| !v.is_null()) || (!root.is_empty() && root != str_of(p, "turn_id"))
}

/// The Claude Code lines that tell what `raw` (one Codex log line) does;
/// none for the many lines that don't matter here.
pub(crate) fn as_claude(raw: &str) -> Vec<String> {
    // Cheap reject: everything read here is an event, or a turn's settings.
    if !raw.contains("\"event_msg\"") && !raw.contains("\"turn_context\"") {
        return vec![];
    }
    let Ok(line) = serde_json::from_str::<Value>(raw) else {
        return vec![];
    };
    let at = line.get("timestamp").cloned().unwrap_or(Value::Null);
    let Some(p) = line.get("payload") else {
        return vec![];
    };
    // What the turn runs on, for the requests after it. Codex names an effort
    // only when it isn't the model's own.
    if str_of(&line, "type") == "turn_context" {
        if is_nested(p) {
            return vec![];
        }
        let effort = p.get("effort").and_then(Value::as_str);
        return vec![
            json!({ "type": "system", "subtype": "codex_on", "timestamp": at,
            "effort": effort.unwrap_or("default"), "message": { "model": p.get("model") } })
            .to_string(),
        ];
    }
    match str_of(p, "type") {
        // The request's size, for the reply box's gauge: a reply line with
        // only its usage, which the reader doesn't show as one.
        "token_count" => {
            let info = p.get("info").unwrap_or(&Value::Null);
            let last = info.get("last_token_usage").unwrap_or(&Value::Null);
            let n = |k: &str| last.get(k).and_then(Value::as_u64).unwrap_or(0);
            let tokens = match n("total_tokens") {
                0 => n("input_tokens") + n("output_tokens"),
                t => t,
            };
            if tokens == 0 {
                return vec![];
            }
            let window = info
                .get("model_context_window")
                .cloned()
                .unwrap_or(Value::Null);
            vec![
                json!({ "type": "assistant", "timestamp": at, "contextWindow": window,
                "message": { "usage": { "input_tokens": tokens } } })
                .to_string(),
            ]
        }
        // A usage limit, said as Claude Code logs one: an error as its reply.
        "error" if crate::health::context::is_limit_text(str_of(p, "message")) => {
            vec![json!({ "type": "assistant", "timestamp": at, "isApiErrorMessage": true,
                "error": "rate_limit", "message": { "content": [{ "type": "text", "text": str_of(p, "message") }] } })
            .to_string()]
        }
        // When a turn starts and ends, for `turns.rs`; a subagent's inside
        // it says nothing of the thread's own.
        "task_started" | "task_complete" if is_nested(p) => vec![],
        "task_started" => vec![turn_mark(true)],
        "task_complete" => vec![turn_over(&at), turn_mark(false)],
        "turn_aborted" => vec![
            user(
                &at,
                json!([{ "type": "text", "text": "[Request interrupted by user]" }]),
            ),
            turn_mark(false),
        ],
        "item_completed" => {
            let Some(item) = p.get("item") else {
                return vec![];
            };
            let id = str_of(item, "id");
            let texts = || {
                item.get("content")
                    .and_then(|c| c.as_array())
                    .map(|c| {
                        c.iter()
                            .filter_map(|b| b.get("text").and_then(|t| t.as_str()))
                            .collect::<Vec<_>>()
                            .join("\n")
                    })
                    .unwrap_or_default()
            };
            match str_of(item, "type") {
                "UserMessage" => {
                    let text = texts();
                    if text.trim().is_empty() {
                        vec![]
                    } else {
                        vec![user(&at, Value::String(text))]
                    }
                }
                "ImageView" => {
                    // Use the path once, without retaining the duplicate base64 response.
                    let raw = str_of(item, "path");
                    let path = if raw.starts_with('/') {
                        std::path::PathBuf::from(raw)
                    } else {
                        let Some(path) = tauri::Url::parse(raw)
                            .ok()
                            .filter(|u| u.scheme() == "file" && u.host().is_none())
                            .and_then(|url| url.to_file_path().ok())
                        else {
                            return vec![];
                        };
                        path
                    };
                    vec![assistant(
                        &at,
                        json!([{ "type": "image_view", "path": path }]),
                    )]
                }
                "AgentMessage" => {
                    let text = texts();
                    if text.trim().is_empty() {
                        vec![]
                    } else {
                        vec![assistant(&at, json!([{ "type": "text", "text": text }]))]
                    }
                }
                "CommandExecution" => {
                    let (tool, input) = as_tool(item);
                    let ok = str_of(item, "status") == "completed"
                        && item.get("exit_code").and_then(|c| c.as_i64()).unwrap_or(0) == 0;
                    call(&at, id, tool, input, ok).into()
                }
                "FileChange" => {
                    let ok = !matches!(str_of(item, "status"), "failed" | "declined");
                    file_changes(item)
                        .into_iter()
                        .enumerate()
                        .flat_map(|(i, (tool, path, result))| {
                            let [asked, mut back] = call(
                                &at,
                                &format!("{id}-{i}"),
                                tool,
                                json!({ "file_path": path }),
                                ok,
                            );
                            if let Some(result) = result.filter(|_| ok) {
                                let mut line: Value =
                                    serde_json::from_str(&back).unwrap_or_default();
                                line["toolUseResult"] = result;
                                back = line.to_string();
                            }
                            [asked, back]
                        })
                        .collect()
                }
                _ => vec![],
            }
        }
        _ => vec![],
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub(crate) fn event(item: Value) -> String {
        json!({ "timestamp": "2026-10-14T01:00:00Z", "type": "event_msg", "payload": { "type": "item_completed", "item": item } })
            .to_string()
    }

    #[test]
    fn image_view_keeps_local_paths_only() {
        let view = |path: &str| as_claude(&event(json!({"type":"ImageView", "path":path})));
        let lines = view("file:///mnt/data/a%20b.png");
        let line: Value = serde_json::from_str(&lines[0]).unwrap();
        assert_eq!(
            line["message"]["content"][0],
            json!({"type":"image_view","path":"/mnt/data/a b.png"})
        );
        assert!(view("https://example.com/x.png").is_empty());
        assert!(view("file://example.com/x.png").is_empty());
    }

    fn kinds(lines: &[String]) -> Vec<(String, String)> {
        lines
            .iter()
            .map(|l| {
                let v: Value = serde_json::from_str(l).unwrap();
                let c = &v["message"]["content"];
                let what = if c.is_string() {
                    "prompt".to_string()
                } else {
                    let b = &c[0];
                    match b["type"].as_str().unwrap() {
                        "tool_use" => format!("{} {}", b["name"].as_str().unwrap(), b["input"]),
                        "tool_result" => format!("result error={}", b["is_error"]),
                        t => t.to_string(),
                    }
                };
                (v["type"].as_str().unwrap().to_string(), what)
            })
            .collect()
    }

    #[test]
    fn prompts_and_replies_become_messages() {
        let prompt = as_claude(&event(
            json!({ "type": "UserMessage", "content": [{ "type": "local_image", "path": "/a.png" }, { "type": "text", "text": "fix it" }] }),
        ));
        let reply = as_claude(&event(
            json!({ "type": "AgentMessage", "content": [{ "type": "Text", "text": "Done." }], "phase": "final_answer" }),
        ));
        assert_eq!(kinds(&prompt), [("user".into(), "prompt".into())]);
        assert_eq!(kinds(&reply), [("assistant".into(), "text".into())]);
    }

    #[test]
    fn a_command_is_a_call_and_its_result() {
        let failed = as_claude(&event(json!({
            "type": "CommandExecution", "id": "e1", "command": ["/bin/zsh", "-lc", "npm test"],
            "parsed_cmd": [{ "type": "unknown", "cmd": "npm test" }], "status": "failed", "exit_code": 1
        })));
        assert_eq!(
            kinds(&failed),
            [
                ("assistant".into(), r#"Bash {"command":"npm test"}"#.into()),
                ("user".into(), "result error=true".into())
            ]
        );
        let read = as_claude(&event(json!({
            "type": "CommandExecution", "id": "e2", "command": ["/bin/zsh", "-lc", "cat src/a.ts"],
            "parsed_cmd": [{ "type": "read", "cmd": "cat src/a.ts", "path": "/r/src/a.ts" }], "status": "completed", "exit_code": 0
        })));
        assert_eq!(kinds(&read)[0].1, r#"Read {"file_path":"/r/src/a.ts"}"#);
        assert_eq!(kinds(&read)[1].1, "result error=false");
    }

    #[test]
    fn a_file_change_is_an_edit_per_file() {
        let lines = as_claude(&event(json!({
            "type": "FileChange", "id": "f1",
            "changes": { "/r/a.ts": { "type": "update" }, "/r/b.ts": { "type": "add" } }
        })));
        let edits: Vec<_> = kinds(&lines)
            .into_iter()
            .filter(|(k, _)| k == "assistant")
            .map(|(_, w)| w)
            .collect();
        assert_eq!(
            edits,
            [
                r#"Edit {"file_path":"/r/a.ts"}"#,
                r#"Write {"file_path":"/r/b.ts"}"#
            ]
        );
    }

    /// What each result line of `lines` logs beside its result.
    fn logged(lines: &[String]) -> Vec<Value> {
        lines
            .iter()
            .map(|l| serde_json::from_str::<Value>(l).unwrap())
            .filter(|v| v["type"] == "user")
            .map(|v| v["toolUseResult"].clone())
            .collect()
    }

    #[test]
    fn a_moved_file_keeps_its_old_path_and_its_patch() {
        let lines = as_claude(&event(json!({
            "type": "FileChange", "id": "f1", "status": "completed",
            "changes": { "/r/old.ts": { "type": "update", "move_path": "/r/new.ts",
                "unified_diff": "--- a/old.ts\n+++ b/new.ts\n@@ -3,2 +3 @@\n a\n-b\n@@ -10 +9,2 @@\n-c\n+C\n+D\n" } }
        })));
        assert_eq!(kinds(&lines)[0].1, r#"Edit {"file_path":"/r/new.ts"}"#);
        assert_eq!(
            logged(&lines),
            [json!({ "movedFrom": "/r/old.ts", "structuredPatch": [
                { "oldStart": 3, "oldLines": 2, "newStart": 3, "newLines": 1, "lines": [" a", "-b"] },
                { "oldStart": 10, "oldLines": 1, "newStart": 9, "newLines": 2, "lines": ["-c", "+C", "+D"] }
            ] })]
        );
    }

    #[test]
    fn an_added_and_a_deleted_file_carry_their_content_in_either_shape() {
        let lines = as_claude(&event(json!({
            "type": "FileChange", "id": "f1",
            "changes": [
                { "path": "/r/n.ts", "kind": { "type": "add" }, "diff": "x\ny\n" },
                { "path": "/r/gone.ts", "kind": { "type": "delete" }, "diff": "z\n" }
            ]
        })));
        assert_eq!(
            logged(&lines),
            [
                json!({ "type": "create", "content": "x\ny\n" }),
                json!({ "type": "delete", "content": "z\n" })
            ]
        );
        let failed = as_claude(&event(json!({
            "type": "FileChange", "id": "f2", "status": "failed",
            "changes": { "/r/a.ts": { "type": "delete", "content": "q" } }
        })));
        assert_eq!(
            logged(&failed),
            [Value::Null],
            "a failed change shows nothing it didn't do"
        );
    }

    #[test]
    fn a_turn_over_is_the_line_claude_code_ends_one_with() {
        let over = |turn: &str| {
            as_claude(
                &json!({ "timestamp": "2026-12-20T01:51:17.839Z", "type": "event_msg",
                    "payload": { "type": "task_complete", "turn_id": turn, "root_turn_id": "t1" } })
                .to_string(),
            )
        };
        let line: Value = serde_json::from_str(&over("t1")[0]).unwrap();
        assert_eq!(line["subtype"], "turn_duration");
        assert_eq!(line["timestamp"], "2026-12-20T01:51:17.839Z");
        assert!(
            over("t2").is_empty(),
            "a subagent's turn isn't the thread's"
        );
    }

    #[test]
    fn the_rest_of_the_log_is_left_out() {
        assert!(as_claude(
            r#"{"type":"response_item","payload":{"type":"message","role":"user"}}"#
        )
        .is_empty());
        assert!(as_claude(&event(json!({ "type": "Reasoning" }))).is_empty());
    }
}
