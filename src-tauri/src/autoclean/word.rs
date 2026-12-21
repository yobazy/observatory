//! What a finished thread last said, read from its own log on this machine.
//! reply.rs judges it.

use crate::codex_log;
use crate::health::context::is_limit_text;
use crate::turns::typed_prompt;
use serde_json::Value;
use std::collections::HashSet;
use std::io::{BufRead, BufReader};
use std::path::Path;

/// The end of a thread's conversation.
#[derive(Debug, Default, PartialEq)]
pub struct Word {
    /// Its last reply, whole.
    pub reply: String,
    /// The replies before it, each with what you said next.
    pub earlier: Vec<(String, String)>,
}

#[derive(Default)]
struct Reading {
    word: Word,
    /// The turn's own words are its reply so far: nothing came after them.
    last: bool,
    /// Something reached it since its last words.
    unsettled: bool,
    interrupted: bool,
    error: Option<&'static str>,
    /// A Codex turn still going.
    open: bool,
    /// Tool calls with no result.
    pending: HashSet<String>,
    /// Messages queued in its terminal and not taken up.
    queued: i64,
    /// It set itself a time to go on.
    wakes: bool,
    crons: i64,
}

fn text(v: &Value, key: &str) -> String {
    v.get(key).and_then(Value::as_str).unwrap_or("").to_string()
}

fn blocks(content: &Value) -> Vec<&Value> {
    content
        .as_array()
        .map(|b| b.iter().collect())
        .unwrap_or_default()
}

/// What the CLI logs of its own commands (`/compact`), which asks nothing.
fn local_command(content: &Value) -> bool {
    let first = match content {
        Value::String(s) => s.as_str(),
        _ => content
            .pointer("/0/text")
            .and_then(Value::as_str)
            .unwrap_or(""),
    };
    let t = first.trim_start();
    ["<command-", "<local-command", "<bash-", "<system-reminder>"]
        .iter()
        .any(|p| t.starts_with(p))
}

impl Reading {
    fn line(&mut self, raw: &str) {
        let Ok(l) = serde_json::from_str::<Value>(raw) else {
            return;
        };
        let is = |k: &str| l.get(k).and_then(Value::as_bool) == Some(true);
        if is("isSidechain") {
            return;
        }
        if text(&l, "subtype") == "codex_turn" {
            self.open = is("open");
            return;
        }
        let content = l.pointer("/message/content").unwrap_or(&Value::Null);
        match text(&l, "type").as_str() {
            "queue-operation" => match text(&l, "operation").as_str() {
                "enqueue" => self.queued += 1,
                "popAll" => self.queued = 0,
                _ => self.queued = (self.queued - 1).max(0),
            },
            "user" => self.user(content, is("isMeta") || is("isCompactSummary")),
            "assistant" => self.assistant(content, is("isApiErrorMessage"), &l),
            _ => {}
        }
    }

    fn user(&mut self, content: &Value, meta: bool) {
        let mut result = false;
        for b in blocks(content) {
            if text(b, "type") == "tool_result" {
                result = true;
                self.pending.remove(&text(b, "tool_use_id"));
            }
            if text(b, "text").starts_with("[Request interrupted") {
                self.interrupted = true;
                return;
            }
        }
        if result || meta || content.is_null() {
            return;
        }
        if let Some(said) = typed_prompt(content) {
            let reply = std::mem::take(&mut self.word.reply);
            if !reply.is_empty() {
                self.word.earlier.push((reply, said));
            }
            self.pending.clear();
            (self.last, self.interrupted, self.wakes) = (false, false, false);
            (self.unsettled, self.error) = (false, None);
        } else if !local_command(content) {
            self.unsettled = true;
        }
    }

    fn assistant(&mut self, content: &Value, api_error: bool, l: &Value) {
        let synthetic = l.pointer("/message/model").and_then(Value::as_str) == Some("<synthetic>");
        for b in blocks(content) {
            match text(b, "type").as_str() {
                "text" => {
                    let t = text(b, "text");
                    if api_error || is_limit_text(&t) && synthetic {
                        let limit = text(l, "error") == "rate_limit" || is_limit_text(&t);
                        self.error = Some(if limit {
                            "stopped at a usage limit"
                        } else {
                            "stopped on an error"
                        });
                        continue;
                    }
                    if t.trim().is_empty() || synthetic {
                        continue;
                    }
                    if self.last {
                        self.word.reply.push_str("\n\n");
                        self.word.reply.push_str(&t);
                    } else {
                        self.word.reply = t;
                    }
                    (self.last, self.unsettled) = (true, false);
                    (self.interrupted, self.error) = (false, None);
                }
                "tool_use" => {
                    (self.last, self.interrupted, self.error) = (false, false, None);
                    self.pending.insert(text(b, "id"));
                    let input = b.get("input").unwrap_or(&Value::Null);
                    let yes = |k: &str| input.get(k).and_then(Value::as_bool) == Some(true);
                    match text(b, "name").as_str() {
                        "ScheduleWakeup" => self.wakes = !yes("stop"),
                        "Monitor" if yes("persistent") => self.wakes = true,
                        "CronCreate" => self.crons += 1,
                        "CronDelete" => self.crons = (self.crons - 1).max(0),
                        _ => {}
                    }
                }
                _ => {}
            }
        }
    }

    /// The conversation's end, or why it isn't one.
    fn end(self) -> Result<Word, String> {
        let why = if let Some(e) = self.error {
            e
        } else if self.interrupted {
            "was stopped midway"
        } else if self.open || !self.pending.is_empty() {
            "hasn't ended its turn"
        } else if self.queued > 0 {
            "has a message it hasn't taken up"
        } else if self.wakes || self.crons > 0 {
            "is set to carry on by itself later"
        } else if self.unsettled {
            "hasn't answered what reached it last"
        } else if !self.last || self.word.reply.trim().is_empty() {
            "ended without a reply"
        } else {
            return Ok(self.word);
        };
        Err(why.into())
    }
}

/// The last thing the thread whose log this is said, or why it can't be
/// taken as done: "stopped at a usage limit", said after the thread's name.
pub fn last_word(log: &Path, codex: bool) -> Result<Word, String> {
    let unread = |e: std::io::Error| format!("has a log that can't be read ({e})");
    let mut from = BufReader::new(std::fs::File::open(log).map_err(unread)?);
    let mut r = Reading::default();
    let mut line = Vec::new();
    loop {
        line.clear();
        if from.read_until(b'\n', &mut line).map_err(unread)? == 0 {
            return r.end();
        }
        if line.last() != Some(&b'\n') {
            return Err("is still writing its log".into());
        }
        let raw = String::from_utf8_lossy(&line);
        if codex {
            codex_log::as_claude(&raw).iter().for_each(|l| r.line(l));
        } else {
            r.line(&raw);
        }
    }
}
