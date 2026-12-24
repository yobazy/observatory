//! An OpenCode thread's conversation, retold as Claude Code log lines as
//! `codex_log.rs` retells Codex's, so the turn summary (`turns.rs`) and the
//! reader (`transcript.rs`) read it the same way. OpenCode keeps every
//! conversation in one SQLite database and rewrites a record as it fills in
//! (a call's result lands on the call), so there's no end of a file to read
//! on from: a conversation that changed is told again from its start.

use rusqlite::{Connection, OpenFlags, OptionalExtension};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::Duration;

use crate::codex_log::hunks_of;

/// How a call the CLI cut short reads in Claude Code's log.
const INTERRUPTED: &str = "[Request interrupted by user]";

/// The database, if OpenCode has one here.
pub(crate) fn database() -> Option<PathBuf> {
    let data = match std::env::var_os("XDG_DATA_HOME") {
        Some(dir) => PathBuf::from(dir),
        None => PathBuf::from(std::env::var_os("HOME")?).join(".local/share"),
    };
    Some(data.join("opencode/opencode.db")).filter(|p| p.is_file())
}

fn open(db: &Path) -> rusqlite::Result<Connection> {
    let c = Connection::open_with_flags(db, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    c.busy_timeout(Duration::from_millis(500))?;
    Ok(c)
}

/// One conversation in the database, and how it stood when last read.
#[derive(Default)]
pub(crate) struct Source {
    session: String,
    stamp: Option<Stamp>,
}

/// Its records' count and newest change, messages then parts.
type Stamp = (i64, i64, i64, i64);

impl Source {
    pub(crate) fn new(session: &str) -> Source {
        Source {
            session: session.to_string(),
            stamp: None,
        }
    }

    /// The whole conversation as Claude Code lines, or none when nothing
    /// changed since the last call.
    pub(crate) fn changed(&mut self, db: &Path) -> rusqlite::Result<Option<Vec<String>>> {
        let mut c = open(db)?;
        // One view of the database, so the stamp is of the records read.
        let c = c.transaction()?;
        let count = |table: &str| {
            c.query_row(
                &format!("SELECT count(*), coalesce(max(time_updated), 0) FROM {table} WHERE session_id = ?1"),
                [&self.session],
                |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)),
            )
        };
        let ((m, m_at), (p, p_at)) = (count("message")?, count("part")?);
        let stamp = Some((m, m_at, p, p_at));
        if stamp == self.stamp {
            return Ok(None);
        }
        let lines = lines(&c, &self.session)?;
        self.stamp = stamp;
        Ok(Some(lines))
    }
}

/// What the call `part` gave back, whole: for a step opened in the reader.
pub(crate) fn output(db: &Path, session: &str, part: &str) -> rusqlite::Result<Option<String>> {
    let data: Option<String> = open(db)?
        .query_row(
            "SELECT data FROM part WHERE id = ?1 AND session_id = ?2",
            [part, session],
            |r| r.get(0),
        )
        .optional()?;
    let part: Option<Value> = data.and_then(|d| serde_json::from_str(&d).ok());
    Ok(part.and_then(|p| {
        let state = &p["state"];
        let said = state["output"].as_str().or(state["error"].as_str())?;
        Some(said.to_string())
    }))
}

/// The provider that gave the conversation's latest reply ("ollama").
pub(crate) fn provider(db: &Path, session: &str) -> rusqlite::Result<Option<String>> {
    let c = open(db)?;
    let mut messages = c.prepare(
        "SELECT data FROM message WHERE session_id = ?1 ORDER BY time_created DESC, id DESC",
    )?;
    let mut rows = messages.query([session])?;
    while let Some(row) = rows.next()? {
        let message: Value = serde_json::from_str(&row.get::<_, String>(0)?).unwrap_or_default();
        if message["role"] == "assistant" {
            return Ok(message["providerID"].as_str().map(str::to_string));
        }
    }
    Ok(None)
}

fn lines(c: &Connection, session: &str) -> rusqlite::Result<Vec<String>> {
    let mut parts = c.prepare("SELECT id, data FROM part WHERE message_id = ?1 ORDER BY id")?;
    let mut messages = c.prepare(
        "SELECT id, time_created, data FROM message WHERE session_id = ?1 ORDER BY time_created, id",
    )?;
    let mut rows = messages.query([session])?;
    let mut out = vec![];
    while let Some(row) = rows.next()? {
        let (id, at, data): (String, i64, String) = (row.get(0)?, row.get(1)?, row.get(2)?);
        let Ok(message) = serde_json::from_str::<Value>(&data) else {
            continue;
        };
        let parts = parts
            .query_map([&id], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<rusqlite::Result<Vec<(String, String)>>>()?
            .into_iter()
            .filter_map(|(id, data)| Some((id, serde_json::from_str(&data).ok()?)))
            .collect::<Vec<(String, Value)>>();
        out.extend(as_claude(&message, &parts, at));
    }
    Ok(out)
}

/// Unix ms as a log's timestamp; none for a time that isn't there.
fn time(ms: Option<i64>) -> Value {
    ms.and_then(chrono::DateTime::from_timestamp_millis)
        .map(|t| t.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string())
        .into()
}

fn line(kind: &str, ms: Option<i64>, content: Value) -> Value {
    json!({ "type": kind, "timestamp": time(ms), "message": { "content": content } })
}

/// The Claude Code lines that tell one message: `parts` are its pieces in
/// order, each with its id, and `at` when it was sent.
fn as_claude(message: &Value, parts: &[(String, Value)], at: i64) -> Vec<String> {
    let lines = if message["role"] == "user" {
        asked(parts, at)
    } else {
        answered(message, parts, at)
    };
    lines.iter().map(Value::to_string).collect()
}

/// What you typed, and the pictures with it. What the CLI adds itself (a
/// file's text, its "continue" after compacting) is marked synthetic.
fn asked(parts: &[(String, Value)], at: i64) -> Vec<Value> {
    let blocks: Vec<Value> = parts
        .iter()
        .filter_map(|(_, p)| match p["type"].as_str()? {
            "text" if p["synthetic"] != true && p["ignored"] != true => {
                Some(json!({ "type": "text", "text": p["text"] }))
            }
            "file" if p["mime"].as_str()?.starts_with("image/") => Some(json!({ "type": "image" })),
            _ => None,
        })
        .collect();
    if blocks.is_empty() {
        return vec![];
    }
    vec![line("user", Some(at), blocks.into())]
}

fn answered(message: &Value, parts: &[(String, Value)], at: i64) -> Vec<Value> {
    let mut out = vec![];
    // The recap it writes when it compacts the conversation.
    let recap = message["summary"] == true;
    for (id, p) in parts {
        let ms = |key: &str| p["time"][key].as_i64();
        let text = p["text"].as_str().unwrap_or("");
        match p["type"].as_str() {
            Some("text") if recap && !text.is_empty() => {
                let mut l = line("user", ms("end").or(Some(at)), text.into());
                l["isCompactSummary"] = true.into();
                out.push(l);
            }
            Some("text") if !text.is_empty() => out.push(line(
                "assistant",
                ms("end").or(ms("start")).or(Some(at)),
                json!([{ "type": "text", "text": text }]),
            )),
            Some("reasoning") if !text.is_empty() => out.push(line(
                "assistant",
                ms("end").or(Some(at)),
                json!([{ "type": "thinking", "thinking": text }]),
            )),
            Some("tool") => out.extend(call(id, p, at)),
            _ => {}
        }
    }
    let done = message["time"]["completed"].as_i64();
    let error = &message["error"];
    if error["name"] == "MessageAbortedError" {
        out.push(line(
            "user",
            done.or(Some(at)),
            json!([{ "type": "text", "text": INTERRUPTED }]),
        ));
    } else if !error.is_null() {
        let said = error["data"]["message"]
            .as_str()
            .or(error["name"].as_str())
            .unwrap_or("OpenCode stopped on an error");
        out.push(line(
            "assistant",
            done.or(Some(at)),
            json!([{ "type": "text", "text": said }]),
        ));
    }
    // A message that ends on its calls is followed by another; any other end
    // is the turn's.
    let carries_on = matches!(message["finish"].as_str(), Some("tool-calls" | "unknown"));
    if done.is_some() && !carries_on && !recap {
        out.push(json!({ "type": "system", "subtype": "turn_duration", "timestamp": time(done) }));
    }
    out
}

/// A call, and its result once it has one.
fn call(id: &str, p: &Value, at: i64) -> Vec<Value> {
    let state = &p["state"];
    let (tool, input) = as_tool(p["tool"].as_str().unwrap_or("tool"), &state["input"]);
    let started = state["time"]["start"].as_i64().or(Some(at));
    let mut out = vec![line(
        "assistant",
        started,
        json!([{ "type": "tool_use", "id": id, "name": tool, "input": input }]),
    )];
    let meta = &state["metadata"];
    let (ok, said) = match state["status"].as_str() {
        Some("completed") => {
            let said = state["output"].as_str().unwrap_or("");
            // A command that failed is still a call that completed.
            match meta["exit"].as_i64().filter(|code| *code != 0) {
                Some(code) => (false, format!("Exit code {code}\n{said}")),
                None => (true, said.to_string()),
            }
        }
        Some("error") if meta["interrupted"] == true => (false, INTERRUPTED.to_string()),
        Some("error") => (false, state["error"].as_str().unwrap_or("").to_string()),
        _ => return out,
    };
    let mut back = line(
        "user",
        state["time"]["end"].as_i64().or(started),
        json!([{ "type": "tool_result", "tool_use_id": id, "is_error": !ok, "content": said }]),
    );
    if let Some(diff) = meta["diff"].as_str().filter(|_| ok) {
        back["toolUseResult"] = json!({ "structuredPatch": hunks_of(diff) });
    }
    out.push(back);
    out
}

/// An OpenCode tool as the Claude Code one that does the same, with its
/// input under that one's names. Any other keeps its own.
fn as_tool<'a>(tool: &'a str, input: &Value) -> (&'a str, Value) {
    let (name, renames): (&str, &[(&str, &str)]) = match tool {
        "bash" => ("Bash", &[]),
        "read" => ("Read", &[("filePath", "file_path")]),
        "write" => ("Write", &[("filePath", "file_path")]),
        "edit" => (
            "Edit",
            &[
                ("filePath", "file_path"),
                ("oldString", "old_string"),
                ("newString", "new_string"),
                ("replaceAll", "replace_all"),
            ],
        ),
        "grep" => ("Grep", &[]),
        "glob" => ("Glob", &[]),
        "list" => ("Glob", &[("path", "pattern")]),
        "webfetch" => ("WebFetch", &[]),
        "websearch" => ("WebSearch", &[]),
        "todowrite" => ("TodoWrite", &[]),
        "task" => ("Task", &[]),
        "skill" => ("Skill", &[("name", "skill")]),
        "question" => ("AskUserQuestion", &[]),
        other => (other, &[]),
    };
    let mut input = input.clone();
    if let Some(fields) = input.as_object_mut() {
        for (from, to) in renames {
            if let Some(v) = fields.remove(*from) {
                fields.insert(to.to_string(), v);
            }
        }
    }
    (name, input)
}

#[cfg(test)]
#[path = "opencode_log_tests.rs"]
pub(crate) mod tests;
