//! What the assistant is answering now, read from the end of its log: the
//! newest message that reached it, whoever sent it. A background task's
//! notice that lands inside a turn isn't one; one that opened the turn is,
//! and it's nobody's words.

use crate::thread_edits::log_for;
use crate::turns::typed_prompt;
use serde_json::Value;
use std::io::{Read, Seek, SeekFrom};

/// How far back it's looked for: a turn that only goes somewhere is short.
const TAIL: u64 = 2 << 20;

#[derive(Clone, Debug, PartialEq)]
pub struct Heard {
    /// The message, as one line.
    pub text: String,
    /// When it reached the log, in ms.
    pub at: i64,
}

pub fn one_line(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

const NOBODYS: &str = "your turn wasn't started by a message from the user";
const UNREAD: &str = "your conversation can't be read";

/// The newest message in `log`; an error when what's newest isn't one.
pub fn newest_in(log: &str) -> Result<Heard, String> {
    let notice = |t: &str| t.trim_start().starts_with("<task-notification>");
    for line in log.lines().rev().filter(|l| !l.trim().is_empty()) {
        let v: Value = serde_json::from_str(line).map_err(|_| UNREAD)?;
        let said = |content: &Value| -> Result<Heard, String> {
            let text = typed_prompt(content).ok_or(NOBODYS)?;
            let at = v["timestamp"].as_str().unwrap_or("");
            Ok(Heard {
                text: one_line(&text),
                at: crate::health::context::parse_ms(at).ok_or(UNREAD)?,
            })
        };
        match v["type"].as_str().unwrap_or("") {
            "user" => {
                let content = &v["message"]["content"];
                let result = |b: &Value| b["type"] == "tool_result";
                if content
                    .as_array()
                    .is_some_and(|c| !c.is_empty() && c.iter().all(result))
                {
                    continue;
                }
                if v["isMeta"] == true || v["isSidechain"] == true {
                    return Err(NOBODYS.into());
                }
                return said(content);
            }
            // Written while it works, and read by it since.
            "attachment" if v["attachment"]["type"] == "queued_command" => {
                if v["attachment"]["commandMode"] != "task-notification" {
                    return said(&v["attachment"]["prompt"]);
                }
            }
            // Written while it works, and not read yet.
            "queue-operation" if v["operation"] == "enqueue" => match v["content"].as_str() {
                Some(t) if notice(t) => {}
                _ => return said(&v["content"]),
            },
            _ => {}
        }
    }
    Err("the user's message is too far back".into())
}

/// The end of the conversation `session`, whole lines only.
fn tail(session: &str) -> Result<String, String> {
    let unread = |_| UNREAD.to_string();
    let path = log_for(session, Some("claude"))?.ok_or(UNREAD)?;
    let mut f = std::fs::File::open(path).map_err(unread)?;
    let len = f.metadata().map_err(unread)?.len();
    f.seek(SeekFrom::Start(len.saturating_sub(TAIL)))
        .map_err(unread)?;
    let mut bytes = Vec::new();
    f.read_to_end(&mut bytes).map_err(unread)?;
    let text = String::from_utf8_lossy(&bytes);
    // The first may be cut, and the last still being written.
    let from = if len > TAIL {
        text.find('\n').map_or(text.len(), |i| i + 1)
    } else {
        0
    };
    let to = text.rfind('\n').map_or(0, |i| i + 1);
    Ok(text.get(from..to).unwrap_or("").to_string())
}

pub fn newest(session: &str) -> Result<Heard, String> {
    newest_in(&tail(session)?)
}
