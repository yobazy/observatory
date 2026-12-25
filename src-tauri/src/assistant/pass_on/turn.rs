//! What began the turn the assistant is in, read from the end of its log: the
//! last message, with nothing after it but the assistant's own work. What
//! else may stand there (a turn that ended, a note or a message that arrived
//! meanwhile) means the turn isn't that message's alone any more, and any
//! doubt is an error.

use crate::thread_edits::log_for;
use crate::turns::typed_prompt;
use serde_json::Value;
use std::io::{Read, Seek, SeekFrom};

/// A turn whose start is further back than this isn't one that only passes
/// something on.
const TAIL: u64 = 2 << 20;

#[derive(Clone, Debug, PartialEq)]
pub struct Began {
    /// The message, as one line.
    pub text: String,
    /// When it reached the log, in ms.
    pub at: i64,
}

pub fn one_line(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

const MORE: &str = "more has arrived in this turn than the user's message";

/// The message the log's last turn began with, if that's all that began it.
pub fn began_in(log: &str) -> Result<Began, String> {
    for line in log.lines().rev().filter(|l| !l.trim().is_empty()) {
        let v: Value = serde_json::from_str(line).map_err(|_| "your log can't be read")?;
        match v["type"].as_str().unwrap_or("") {
            "user" => {
                let content = &v["message"]["content"];
                let result = |b: &Value| b["type"] == "tool_result";
                let results = |c: &Vec<Value>| !c.is_empty() && c.iter().all(result);
                if content.as_array().is_some_and(results) {
                    continue;
                }
                if v["isMeta"] == true || v["isSidechain"] == true {
                    return Err(MORE.into());
                }
                let text = typed_prompt(content).ok_or(MORE)?;
                let at = v["timestamp"].as_str().unwrap_or("");
                return Ok(Began {
                    text: one_line(&text),
                    at: crate::health::context::parse_ms(at).ok_or("your log can't be read")?,
                });
            }
            "system" if v["subtype"] == "turn_duration" || v["subtype"] == "stop_hook_summary" => {
                return Err("the turn the user's message began is over".into());
            }
            "attachment" if v["attachment"]["type"] == "queued_command" => {
                return Err(MORE.into());
            }
            _ => {}
        }
    }
    Err("the user's message is too far back".into())
}

pub fn began(session: &str) -> Result<Began, String> {
    let unread = |_| "your conversation can't be read".to_string();
    let path = log_for(session, Some("claude"))?.ok_or("your conversation can't be read")?;
    let mut f = std::fs::File::open(path).map_err(unread)?;
    let len = f.metadata().map_err(unread)?.len();
    f.seek(SeekFrom::Start(len.saturating_sub(TAIL)))
        .map_err(unread)?;
    let mut bytes = Vec::new();
    f.read_to_end(&mut bytes).map_err(unread)?;
    let text = String::from_utf8_lossy(&bytes);
    // One still being written could be the one that says otherwise.
    if !text.ends_with('\n') {
        return Err("your conversation is still being written".into());
    }
    // The first may be cut.
    let from = if len > TAIL {
        text.find('\n').map_or(text.len(), |i| i + 1)
    } else {
        0
    };
    began_in(&text[from..])
}
