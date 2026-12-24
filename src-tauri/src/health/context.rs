//! How full a thread's context is, and what its log says about compactions
//! and usage limits, read from the log the CLI writes (S85). nebula runs
//! Claude Code's TUI, not the SDK, so there's no `get_context_usage`: the
//! newest main-thread request's usage says it (input + cache read + cache
//! write), as Claude Code's own status line counts it. Codex says it on its
//! token_count events (`last_token_usage` against `model_context_window`).
//!
//! A `Scan` reads a log a growing piece at a time, from where it left off, so
//! a tick costs a `stat` when nothing was written.

use serde::Serialize;
use serde_json::Value;

use crate::codex_log::is_nested;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

/// Claude's usual window, and the one a `[1m]` model (or a request past the
/// usual one) has.
pub const CLAUDE_WINDOW: u64 = 200_000;
pub const CLAUDE_LONG_WINDOW: u64 = 1_000_000;
/// Codex's window when a log doesn't say.
pub const CODEX_WINDOW: u64 = 272_000;
/// The most read from a log in one go; the rest is read on the next tick.
const MAX_READ: u64 = 8 << 20;

/// What the newest request used.
#[derive(Clone, Debug, PartialEq)]
pub struct Usage {
    pub tokens: u64,
    /// When the request's reply was logged, ms.
    pub at: i64,
    pub model: Option<String>,
    /// It wrote a one-hour prompt cache (Claude only).
    pub cache_1h: bool,
    /// The window the log names (Codex only).
    pub window: Option<u64>,
}

/// Claude Code's `compact_boundary`: where it compacted, and how big the
/// context was before.
#[derive(Clone, Debug, PartialEq)]
pub struct Boundary {
    pub at: i64,
    pub before: u64,
    /// "auto" (its own) or "manual" (a `/compact`, ours included).
    pub trigger: String,
    /// The recap it wrote, in characters, once the line after has come.
    pub summary_chars: u64,
}

/// The thread's last word was a usage limit: its line, and when.
#[derive(Clone, Debug, PartialEq)]
pub struct Stop {
    pub at: i64,
    pub text: String,
}

#[derive(Default)]
pub struct Scan {
    pub path: PathBuf,
    offset: u64,
    /// A line cut off at the end of the last read.
    partial: String,
    pub codex: bool,
    /// Read to the log's end: until then (a long log takes several goes) a
    /// stop it shows may be an old one, and none may be one not reached yet.
    pub whole: bool,
    pub usage: Option<Usage>,
    /// The first request's size: the system prompt and tools, about.
    pub first_tokens: Option<u64>,
    pub boundaries: Vec<Boundary>,
    pub stop: Option<Stop>,
    /// When you last sent it something, ms.
    pub last_prompt_at: i64,
    /// When anything was last logged, ms.
    pub last_at: i64,
}

pub fn parse_ms(ts: &str) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(ts)
        .ok()
        .map(|d| d.timestamp_millis())
}

fn num(v: &Value, key: &str) -> u64 {
    v.get(key).and_then(Value::as_u64).unwrap_or(0)
}

/// What a limit stop says, from Claude's and Codex's own words.
pub fn is_limit_text(text: &str) -> bool {
    let t = text.to_lowercase();
    [
        "usage limit",
        "hit your limit",
        "limit reached",
        "rate limit",
        "quota exceeded",
        "limit will reset",
    ]
    .iter()
    .any(|k| t.contains(k))
}

fn content_text(content: &Value) -> String {
    match content {
        Value::String(s) => s.clone(),
        Value::Array(blocks) => blocks
            .iter()
            .filter_map(|b| b.get("text").and_then(Value::as_str))
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

impl Scan {
    pub fn new(path: PathBuf, codex: bool) -> Scan {
        Scan {
            path,
            codex,
            ..Scan::default()
        }
    }

    /// Read what the log gained. True when anything was read.
    pub fn catch_up(&mut self) -> bool {
        let Ok(len) = std::fs::metadata(&self.path).map(|m| m.len()) else {
            return false;
        };
        if len < self.offset {
            // Written afresh: start over.
            let (path, codex) = (std::mem::take(&mut self.path), self.codex);
            *self = Scan::new(path, codex);
        }
        self.whole = len == self.offset;
        if self.whole {
            return false;
        }
        let Ok(mut f) = std::fs::File::open(&self.path) else {
            return false;
        };
        if f.seek(SeekFrom::Start(self.offset)).is_err() {
            return false;
        }
        let mut buf = Vec::new();
        let _ = f.take(MAX_READ).read_to_end(&mut buf);
        self.offset += buf.len() as u64;
        self.whole = self.offset >= len;
        let text = std::mem::take(&mut self.partial) + &String::from_utf8_lossy(&buf);
        let mut lines: Vec<&str> = text.split('\n').collect();
        let rest = lines.pop().unwrap_or("").to_string();
        for line in lines {
            self.line(line);
        }
        self.partial = rest;
        true
    }

    /// Take in one line of the log.
    pub fn line(&mut self, line: &str) {
        let Ok(v) = serde_json::from_str::<Value>(line) else {
            return;
        };
        if self.codex {
            self.codex_line(&v)
        } else {
            self.claude_line(&v)
        }
    }

    fn claude_line(&mut self, v: &Value) {
        if v.get("isSidechain").and_then(Value::as_bool) == Some(true) {
            return;
        }
        let Some(at) = v
            .get("timestamp")
            .and_then(Value::as_str)
            .and_then(parse_ms)
        else {
            return;
        };
        let kind = v.get("type").and_then(Value::as_str).unwrap_or("");
        let msg = v.get("message").unwrap_or(&Value::Null);
        match kind {
            "assistant" => {
                self.last_at = self.last_at.max(at);
                let model = msg.get("model").and_then(Value::as_str);
                let error = v.get("isApiErrorMessage").and_then(Value::as_bool) == Some(true)
                    || model == Some("<synthetic>");
                if error {
                    let text = content_text(msg.get("content").unwrap_or(&Value::Null));
                    // A busy server is a rate_limit too, and says it isn't yours.
                    let limit = (v.get("error").and_then(Value::as_str) == Some("rate_limit")
                        || is_limit_text(&text))
                        && !text.contains("not your usage limit");
                    self.stop = limit.then(|| Stop {
                        at,
                        text: text.split_whitespace().collect::<Vec<_>>().join(" "),
                    });
                    return;
                }
                self.stop = None;
                let Some(u) = msg.get("usage") else {
                    return;
                };
                let tokens = num(u, "input_tokens")
                    + num(u, "cache_read_input_tokens")
                    + num(u, "cache_creation_input_tokens");
                if tokens == 0 {
                    return;
                }
                let cache_1h = u
                    .get("cache_creation")
                    .map(|c| num(c, "ephemeral_1h_input_tokens") > 0)
                    .unwrap_or(false);
                self.first_tokens.get_or_insert(tokens);
                self.usage = Some(Usage {
                    tokens,
                    at,
                    model: model.map(String::from),
                    cache_1h,
                    window: None,
                });
            }
            "user" => {
                if v.get("isCompactSummary").and_then(Value::as_bool) == Some(true) {
                    let chars = content_text(msg.get("content").unwrap_or(&Value::Null))
                        .chars()
                        .count() as u64;
                    if let Some(b) = self.boundaries.last_mut() {
                        b.summary_chars = chars;
                    }
                    return;
                }
                if v.get("isMeta").and_then(Value::as_bool) == Some(true) {
                    return;
                }
                self.last_at = self.last_at.max(at);
                let content = msg.get("content").unwrap_or(&Value::Null);
                let tool_result = content.as_array().is_some_and(|blocks| {
                    blocks
                        .iter()
                        .any(|b| b.get("type").and_then(Value::as_str) == Some("tool_result"))
                });
                if !tool_result {
                    self.last_prompt_at = self.last_prompt_at.max(at);
                    self.stop = None;
                }
            }
            "system" if v.get("subtype").and_then(Value::as_str) == Some("compact_boundary") => {
                let meta = v.get("compactMetadata").unwrap_or(&Value::Null);
                self.boundaries.push(Boundary {
                    at,
                    before: num(meta, "preTokens"),
                    trigger: meta
                        .get("trigger")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string(),
                    summary_chars: 0,
                });
                if self.boundaries.len() > 20 {
                    self.boundaries.remove(0);
                }
            }
            _ => {}
        }
    }

    fn codex_line(&mut self, v: &Value) {
        let Some(at) = v
            .get("timestamp")
            .and_then(Value::as_str)
            .and_then(parse_ms)
        else {
            return;
        };
        let p = v.get("payload").unwrap_or(&Value::Null);
        let kind = v.get("type").and_then(Value::as_str).unwrap_or("");
        let ptype = p.get("type").and_then(Value::as_str).unwrap_or("");
        match (kind, ptype) {
            ("turn_context", _) => {
                if let Some(m) = p.get("model").and_then(Value::as_str) {
                    if let Some(u) = &mut self.usage {
                        u.model = Some(m.to_string());
                    } else {
                        self.usage = Some(Usage {
                            tokens: 0,
                            at,
                            model: Some(m.to_string()),
                            cache_1h: false,
                            window: None,
                        });
                    }
                }
            }
            ("event_msg", "token_count") => {
                let info = p.get("info").unwrap_or(&Value::Null);
                let last = info.get("last_token_usage").unwrap_or(&Value::Null);
                let tokens = match num(last, "total_tokens") {
                    0 => num(last, "input_tokens") + num(last, "output_tokens"),
                    n => n,
                };
                if tokens == 0 {
                    return;
                }
                let model = self.usage.as_ref().and_then(|u| u.model.clone());
                self.first_tokens.get_or_insert(tokens);
                self.usage = Some(Usage {
                    tokens,
                    at,
                    model,
                    cache_1h: false,
                    window: info.get("model_context_window").and_then(Value::as_u64),
                });
            }
            ("event_msg", "user_message") => {
                self.last_at = self.last_at.max(at);
                self.last_prompt_at = self.last_prompt_at.max(at);
                self.stop = None;
            }
            // Each turn's start and end. One that a limit ended says so, in
            // Codex's whole message (0.178 and 0.180, both recorded).
            ("event_msg", "task_started" | "task_complete") if is_nested(p) => {}
            ("event_msg", "task_started") => self.stop = None,
            ("event_msg", "task_complete") => {
                let said = |k: &str| p.pointer(k).and_then(Value::as_str);
                if said("/error/codex_error_info") == Some("usage_limit_exceeded") {
                    self.stop = said("/error/message").map(|text| Stop {
                        at,
                        text: text.to_string(),
                    });
                }
            }
            ("event_msg", "error") => {
                let text = p.get("message").and_then(Value::as_str).unwrap_or("");
                if is_limit_text(text) {
                    self.stop = Some(Stop {
                        at,
                        text: text.to_string(),
                    });
                }
            }
            ("event_msg", "agent_message") | ("response_item", _) => {
                self.last_at = self.last_at.max(at);
                if ptype == "agent_message" || ptype == "message" {
                    self.stop = None;
                }
            }
            _ => {}
        }
    }

    /// The newest compaction the log has after `since` (ms), whatever ran it.
    pub fn boundary_since(&self, since: i64) -> Option<&Boundary> {
        self.boundaries.iter().rev().find(|b| b.at >= since)
    }

    /// The context's size right after `b`: exact once a request has gone
    /// since, else the first request's size and the recap's (4 characters
    /// to a token), as a guess.
    pub fn after(&self, b: &Boundary) -> (u64, bool) {
        match &self.usage {
            Some(u) if u.at > b.at => (u.tokens, false),
            _ => (
                self.first_tokens.unwrap_or(0).min(b.before) + b.summary_chars / 4,
                true,
            ),
        }
    }
}

/// How full a thread's context is, as the apps show it.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadContext {
    pub used: u64,
    pub window: u64,
    pub model: Option<String>,
    /// When it was measured, ms.
    pub at: i64,
    /// A guess, after a compaction and before the next request.
    pub estimated: bool,
}

/// The window a Claude thread has: a `[1m]` model's, or one already past
/// the usual window, else the usual.
pub fn claude_window(model: Option<&str>, setting: Option<&str>, used: u64) -> u64 {
    let long = |m: Option<&str>| m.is_some_and(|m| m.to_lowercase().contains("[1m]"));
    if long(model) || long(setting) || used > CLAUDE_WINDOW {
        CLAUDE_LONG_WINDOW
    } else {
        CLAUDE_WINDOW
    }
}

/// The scan as the meter shows it; `setting` is the model the thread (or
/// Claude Code's settings) asked for, which may say `[1m]`.
pub fn context_of(scan: &Scan, setting: Option<&str>) -> Option<ThreadContext> {
    let u = scan.usage.as_ref().filter(|u| u.tokens > 0)?;
    let newer = scan.boundaries.last().filter(|b| b.at > u.at);
    let (used, at, estimated) = match newer {
        Some(b) => {
            let (after, guess) = scan.after(b);
            (after, b.at, guess)
        }
        None => (u.tokens, u.at, false),
    };
    let window = if scan.codex {
        u.window.unwrap_or(CODEX_WINDOW)
    } else {
        claude_window(u.model.as_deref(), setting, u.tokens.max(used))
    };
    Some(ThreadContext {
        used,
        window,
        model: u.model.clone(),
        at,
        estimated,
    })
}

/// The model Claude Code's own settings pick, for when a thread names none.
pub fn claude_settings_model() -> Option<String> {
    let dir = std::env::var_os("CLAUDE_CONFIG_DIR")
        .map(PathBuf::from)
        .or_else(|| dirs::home_dir().map(|h| h.join(".claude")))?;
    read_json(&dir.join("settings.json"))?
        .get("model")?
        .as_str()
        .map(String::from)
}

/// Whether Claude Code's own auto-compact is on (`autoCompactEnabled`, on
/// unless set false): someone who turned it off doesn't want compaction
/// they didn't ask for.
pub fn claude_auto_compact_on() -> bool {
    let file = match std::env::var_os("CLAUDE_CONFIG_DIR") {
        Some(dir) => PathBuf::from(dir).join(".claude.json"),
        None => match dirs::home_dir() {
            Some(h) => h.join(".claude.json"),
            None => return true,
        },
    };
    read_json(&file)
        .and_then(|v| v.get("autoCompactEnabled")?.as_bool())
        .unwrap_or(true)
}

fn read_json(path: &Path) -> Option<Value> {
    serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()
}
