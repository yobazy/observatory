//! What a finished thread last said, read from its own log on this machine.
//! reply.rs judges it.

use super::waiting::{is_resumed, Waiting};
use crate::codex_log;
use crate::health::context::is_limit_text;
use crate::turns::typed_prompt;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader};
use std::path::Path;

/// The end of a thread's conversation.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Word {
    /// Its last reply, whole.
    pub reply: String,
    /// What else it said since your last message, before a tool call or a
    /// job's news.
    pub turn: Vec<String>,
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
    /// What's queued in its terminal and not taken up.
    waiting: Waiting,
    /// When it set itself to go on (ms); far off for one with no end.
    wakes: Option<i64>,
    crons: i64,
    /// Jobs it left running in the background and hasn't heard the end of, by
    /// the call that started each, with the job's own id once it's known.
    jobs: HashMap<String, String>,
}

pub(super) fn text(v: &Value, key: &str) -> String {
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

/// The jobs its news says have ended, by their calls and their own ids: it has
/// their status, which what a watch sends as it goes doesn't.
fn ended(raw: &str) -> Vec<&str> {
    raw.split("<task-notification>")
        .skip(1)
        .filter(|n| n.contains("<status>"))
        .flat_map(|n| {
            ["<tool-use-id>", "<task-id>"]
                .into_iter()
                .filter_map(move |k| Some(n.split_once(k)?.1.split_once('<')?.0))
        })
        .collect()
}

/// The job a tool's result says goes on in the background: a command, asked
/// for or moved there at its time limit or by you, an agent or a workflow, or
/// an agent that had ended and was sent a message.
fn goes_on(result: &Value) -> Option<String> {
    let id = |k: &str| Some(text(result, k)).filter(|t| !t.is_empty());
    let launched = text(result, "status") == "async_launched";
    id("backgroundTaskId")
        .or_else(|| id("resumedAgentId"))
        .or_else(|| {
            let own = id("agentId").or_else(|| id("taskId"));
            launched.then(|| own.unwrap_or_default())
        })
}

/// When the line was logged (ms), 0 when it doesn't say.
pub(super) fn at(l: &Value) -> i64 {
    chrono::DateTime::parse_from_rfc3339(&text(l, "timestamp")).map_or(0, |t| t.timestamp_millis())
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
        if ["queue-operation", "attachment", "user"].contains(&text(&l, "type").as_str()) {
            // Not from a file it read: a result's own text doesn't count.
            let result = blocks(content)
                .iter()
                .any(|b| text(b, "type") == "tool_result");
            if !result {
                self.over(&ended(raw));
            }
            let call = content.pointer("/0/tool_use_id").and_then(Value::as_str);
            if let (Some(call), Some(job)) = (call, l.get("toolUseResult").and_then(goes_on)) {
                self.jobs.insert(call.into(), job);
            }
        }
        match text(&l, "type").as_str() {
            "queue-operation" => self.waiting.operation(&l),
            "system" if text(&l, "subtype") == "informational" => self.waiting.notice(&l),
            "attachment" if is_resumed(&l) => self.waiting.resumed(&l),
            "user" => self.user(content, is("isMeta") || is("isCompactSummary"), at(&l)),
            "assistant" => self.assistant(content, is("isApiErrorMessage"), &l),
            _ => {}
        }
    }

    fn over(&mut self, ids: &[&str]) {
        self.jobs
            .retain(|call, job| !ids.contains(&call.as_str()) && !ids.contains(&job.as_str()));
    }

    fn user(&mut self, content: &Value, meta: bool, at: i64) {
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
            let mut said_all = std::mem::take(&mut self.word.turn);
            said_all.push(std::mem::take(&mut self.word.reply));
            let reply = said_all.join("\n\n").trim().to_string();
            if !reply.is_empty() {
                self.word.earlier.push((reply, said));
            }
            self.pending.clear();
            (self.last, self.interrupted) = (false, false);
            self.wakes = self.wakes.filter(|until| at < *until);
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
                        let before = std::mem::replace(&mut self.word.reply, t);
                        if !before.is_empty() {
                            self.word.turn.push(before);
                        }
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
                        "ScheduleWakeup" => {
                            let wait = input.get("delaySeconds").and_then(Value::as_f64);
                            let wait = (wait.unwrap_or(3600.0) * 1000.0) as i64;
                            self.wakes = (!yes("stop")).then(|| at(l) + wait);
                        }
                        "Monitor" if yes("persistent") => self.wakes = Some(i64::MAX),
                        "Monitor" => drop(self.jobs.insert(text(b, "id"), String::new())),
                        "TaskStop" | "KillShell" => {
                            let id = ["task_id", "shell_id"].map(|k| text(input, k));
                            let id: Vec<&str> = id.iter().map(String::as_str).collect();
                            self.over(
                                &id.into_iter().filter(|i| !i.is_empty()).collect::<Vec<_>>(),
                            );
                        }
                        "CronCreate" => self.crons += 1,
                        "CronDelete" => self.crons = (self.crons - 1).max(0),
                        _ if yes("run_in_background") => {
                            self.jobs.insert(text(b, "id"), String::new());
                        }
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
        } else if self.waiting.any() {
            "has a message it hasn't taken up"
        } else if self.wakes.is_some() || self.crons > 0 {
            "is set to carry on by itself later"
        } else if !self.jobs.is_empty() {
            "left something running in the background"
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
