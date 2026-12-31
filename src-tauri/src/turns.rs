//! What a Claude Code thread did in its latest turn, read from its log
//! (`~/.claude/projects/<cwd>/<session>.jsonl`): the prompt that started it,
//! each tool call with whether it worked, and the last thing Claude said. The
//! webview turns this into the one-line summary above the terminal. A turn
//! starts at a prompt you typed; tool results, task notifications and other
//! messages the harness adds belong to the turn they arrive in. Logs only
//! grow, so each is read from where the last call stopped.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader, Seek, SeekFrom};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use crate::codex_log;
use crate::gemini_log;
use crate::opencode_log::Source;
use crate::thread_edits::{log_for, plain_id};
use crate::usage::parse_time;

/// Steps kept per turn; a longer turn keeps its latest.
const MAX_STEPS: usize = 300;
/// Characters kept of a prompt, a command or what Claude said.
const MAX_TEXT: usize = 600;

#[derive(Default)]
pub struct TurnsState(Arc<Mutex<HashMap<String, Reading>>>);

#[derive(Default)]
struct Reading {
    log: PathBuf,
    /// A Codex rollout, read through `codex_log`.
    codex: bool,
    /// An Antigravity (Gemini) transcript, read through `gemini_log`.
    gemini: bool,
    /// An OpenCode conversation, read through `opencode_log`.
    opencode: Option<Source>,
    /// Bytes of the log already read (always up to a line break).
    offset: u64,
    turn: Option<Turn>,
    /// Prompts seen so far: which turn this is.
    turns: u32,
    /// Tool calls still waiting on a result, by tool-use id, to their step.
    pending: HashMap<String, usize>,
    /// Whether a turn is open, as a Codex log last said.
    open: Option<bool>,
}

#[derive(Clone, Serialize, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Turn {
    /// Which turn of the thread this is, from 1.
    number: u32,
    prompt: String,
    /// Unix seconds.
    started: i64,
    /// When the log last moved in this turn (Unix seconds).
    last: i64,
    pub(crate) steps: Vec<Step>,
    /// Steps dropped from the front of a long turn.
    dropped: u32,
    /// The last thing Claude said, if anything yet.
    pub(crate) said: Option<String>,
    /// Its end, which `said` cuts off: where a reply says whether the thread
    /// is safe to close.
    said_end: Option<String>,
    interrupted: bool,
    /// Whether the thread is mid-turn, where its log says so (Codex's does).
    #[serde(skip_serializing_if = "Option::is_none")]
    open: Option<bool>,
}

#[derive(Clone, Serialize, Debug, PartialEq)]
pub struct Step {
    pub(crate) tool: String,
    /// What it acted on: a file, a command, a pattern, a URL, a question.
    pub(crate) target: String,
    /// The call's own note on what it's for (a command's description).
    note: Option<String>,
    /// Whether it worked, once its result is in.
    pub(crate) ok: Option<bool>,
    /// What a failed call's result said, clipped: how the webview tells one
    /// error repeating from several different ones (stuck.ts).
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
    at: i64,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct Line {
    #[serde(rename = "type")]
    kind: Option<String>,
    timestamp: Option<String>,
    is_meta: bool,
    is_sidechain: bool,
    /// The CLI's recap of what came before, from compacting the conversation.
    is_compact_summary: bool,
    message: Option<Message>,
    subtype: Option<String>,
    /// With subtype `codex_turn` (`codex_log`).
    open: Option<bool>,
}

#[derive(Deserialize)]
struct Message {
    content: Option<serde_json::Value>,
}

pub(crate) fn clip(s: &str) -> String {
    let s = s.trim();
    match s.char_indices().nth(MAX_TEXT) {
        Some((i, _)) => format!("{}…", &s[..i]),
        None => s.to_string(),
    }
}

/// Characters kept of the end of what Claude said: a verdict and a DONE line after it.
const MAX_TAIL: usize = 1200;

/// The last `MAX_TAIL` characters of `s`, trimmed.
fn tail(s: &str) -> String {
    let s = s.trim();
    let n = s.chars().count();
    match s.char_indices().nth(n.saturating_sub(MAX_TAIL)) {
        Some((i, _)) if n > MAX_TAIL => format!("…{}", &s[i..]),
        _ => s.to_string(),
    }
}

/// Characters kept of a failed call's result.
const MAX_ERROR: usize = 300;

/// A tool result's text (a string, or its text blocks), clipped; none when
/// it says nothing.
fn result_text(content: Option<&serde_json::Value>) -> Option<String> {
    let text = match content? {
        serde_json::Value::String(s) => s.clone(),
        serde_json::Value::Array(blocks) => blocks
            .iter()
            .filter_map(|b| b.get("text").and_then(|t| t.as_str()))
            .collect::<Vec<_>>()
            .join("\n"),
        _ => return None,
    };
    let text = text.trim();
    if text.is_empty() {
        return None;
    }
    Some(match text.char_indices().nth(MAX_ERROR) {
        Some((i, _)) => format!("{}…", &text[..i]),
        None => text.to_string(),
    })
}

fn text_of(v: &serde_json::Value, key: &str) -> Option<String> {
    v.get(key).and_then(|x| x.as_str()).map(clip)
}

/// What a tool call acted on, by the inputs each kind of tool takes.
pub(crate) fn target_of(input: &serde_json::Value) -> String {
    for key in [
        "file_path",
        "notebook_path",
        "command",
        "pattern",
        "url",
        "query",
        "description",
        "skill",
    ] {
        if let Some(t) = text_of(input, key) {
            return t;
        }
    }
    input
        .get("questions")
        .and_then(|q| q.get(0))
        .and_then(|q| text_of(q, "question"))
        .unwrap_or_default()
}

/// How Codex's own first message starts: the folder, then its AGENTS.md.
pub(crate) const AGENTS_MD: &str = "# AGENTS.md instructions for ";

/// A prompt you typed, as opposed to what the harness adds as a user message:
/// command output, task notifications, skill text, another session's message,
/// the AGENTS.md Codex starts a conversation with.
/// A picture you attach puts `[Image #1]` before your words; that tag is
/// dropped, and a message of only pictures reads as "[image]".
pub(crate) fn typed_prompt(content: &serde_json::Value) -> Option<String> {
    let mut pictures = false;
    let mut words = |t: &str| {
        let rest = after_image_tags(t);
        pictures |= rest.len() < t.len();
        rest.to_string()
    };
    let text = match content {
        serde_json::Value::String(s) => words(s),
        serde_json::Value::Array(blocks) => {
            if blocks
                .iter()
                .any(|b| b.get("type").and_then(|t| t.as_str()) == Some("tool_result"))
            {
                return None;
            }
            let texts = blocks
                .iter()
                .filter_map(|b| b.get("text").and_then(|t| t.as_str()))
                .map(&mut words)
                .filter(|t| !t.trim().is_empty())
                .collect::<Vec<_>>()
                .join("\n");
            pictures |= blocks
                .iter()
                .any(|b| b.get("type").and_then(|t| t.as_str()) == Some("image"));
            texts
        }
        _ => return None,
    };
    let text = unwrap_pastes(&text);
    let t = text.trim_start();
    if t.trim_end().is_empty() && pictures {
        return Some("[image]".to_string());
    }
    let harness = t.starts_with('<')
        || t.starts_with("Another Claude session sent a message")
        || t.starts_with("Base directory for this skill")
        || t.starts_with(AGENTS_MD);
    (!t.is_empty() && !harness).then(|| t.trim_end().to_string())
}

/// `text` past the `[Image #N]` tags it starts with.
fn after_image_tags(text: &str) -> &str {
    let mut rest = text;
    loop {
        let Some(n) = rest.trim_start().strip_prefix("[Image #") else {
            return rest;
        };
        let digits = n.len() - n.trim_start_matches(|c: char| c.is_ascii_digit()).len();
        match n[digits..].strip_prefix(']') {
            Some(after) if digits > 0 => rest = after,
            _ => return rest,
        }
    }
}

/// Text you pasted arrives between `<pasted_content id="…">` lines; drop the
/// wrapper so a message that's only a paste isn't taken for harness text.
fn unwrap_pastes(text: &str) -> String {
    if !text.contains("<pasted_content") {
        return text.to_string();
    }
    text.lines()
        .filter(|l| {
            let l = l.trim();
            !(l.starts_with("<pasted_content") || l.starts_with("</pasted_content"))
                || !l.ends_with('>')
        })
        .collect::<Vec<_>>()
        .join("\n")
}

impl Reading {
    fn read_line(&mut self, raw: &str) {
        let Ok(l) = serde_json::from_str::<Line>(raw) else {
            return;
        };
        if l.is_sidechain {
            return;
        }
        if l.subtype.as_deref() == Some("codex_turn") {
            self.open = l.open;
            return;
        }
        let Some(content) = l.message.and_then(|m| m.content) else {
            return;
        };
        let at = l.timestamp.as_deref().and_then(parse_time).unwrap_or(0);
        match l.kind.as_deref() {
            Some("user") => self.user(&content, l.is_meta || l.is_compact_summary, at),
            Some("assistant") => self.assistant(&content, at),
            _ => {}
        }
    }

    fn user(&mut self, content: &serde_json::Value, meta: bool, at: i64) {
        if let serde_json::Value::Array(blocks) = content {
            for b in blocks {
                if b.get("type").and_then(|t| t.as_str()) == Some("text")
                    && b.get("text")
                        .and_then(|t| t.as_str())
                        .is_some_and(|t| t.starts_with("[Request interrupted"))
                {
                    if let Some(turn) = &mut self.turn {
                        turn.interrupted = true;
                        turn.last = at.max(turn.last);
                    }
                    return;
                }
                if b.get("type").and_then(|t| t.as_str()) != Some("tool_result") {
                    continue;
                }
                let id = b.get("tool_use_id").and_then(|t| t.as_str()).unwrap_or("");
                let Some(i) = self.pending.remove(id) else {
                    continue;
                };
                if let Some(step) = self.turn.as_mut().and_then(|t| t.steps.get_mut(i)) {
                    let failed = b.get("is_error").and_then(|e| e.as_bool()).unwrap_or(false);
                    step.ok = Some(!failed);
                    step.error = failed.then(|| result_text(b.get("content"))).flatten();
                }
            }
        }
        if meta {
            return;
        }
        if let Some(prompt) = typed_prompt(content) {
            self.turns += 1;
            self.pending.clear();
            self.turn = Some(Turn {
                number: self.turns,
                prompt: clip(&prompt),
                started: at,
                last: at,
                ..Turn::default()
            });
        } else if let Some(turn) = &mut self.turn {
            turn.last = at.max(turn.last);
        }
    }

    fn assistant(&mut self, content: &serde_json::Value, at: i64) {
        let Some(turn) = &mut self.turn else {
            return;
        };
        let serde_json::Value::Array(blocks) = content else {
            return;
        };
        turn.last = at.max(turn.last);
        for b in blocks {
            match b.get("type").and_then(|t| t.as_str()) {
                Some("text") => {
                    if let Some(t) = text_of(b, "text").filter(|t| !t.is_empty()) {
                        turn.said = Some(t);
                        turn.said_end = b.get("text").and_then(|x| x.as_str()).map(tail);
                    }
                }
                Some("tool_use") => {
                    let tool = b.get("name").and_then(|n| n.as_str()).unwrap_or("tool");
                    let input = b.get("input").cloned().unwrap_or_default();
                    let note = (tool == "Bash")
                        .then(|| text_of(&input, "description"))
                        .flatten();
                    if turn.steps.len() >= MAX_STEPS {
                        turn.steps.remove(0);
                        turn.dropped += 1;
                        // Every pending index moved down by one.
                        self.pending.retain(|_, i| {
                            if *i == 0 {
                                return false;
                            }
                            *i -= 1;
                            true
                        });
                    }
                    if let Some(id) = b.get("id").and_then(|i| i.as_str()) {
                        self.pending.insert(id.to_string(), turn.steps.len());
                    }
                    turn.steps.push(Step {
                        tool: tool.to_string(),
                        target: target_of(&input),
                        note,
                        ok: None,
                        error: None,
                        at,
                    });
                }
                _ => {}
            }
        }
    }

    /// The latest turn as it stands now.
    fn latest(&self) -> Option<Turn> {
        let turn = self.turn.clone()?;
        Some(Turn {
            open: self.open,
            ..turn
        })
    }

    /// Read what the log gained since the last call.
    fn catch_up(&mut self) {
        if let Some(mut source) = self.opencode.take() {
            // A database that can't be read now keeps what it said before.
            if let Ok(Some(lines)) = source.changed(&self.log) {
                *self = Reading {
                    log: std::mem::take(&mut self.log),
                    ..Reading::default()
                };
                lines.iter().for_each(|l| self.read_line(l));
            }
            self.opencode = Some(source);
            return;
        }
        let Ok(len) = std::fs::metadata(&self.log).map(|m| m.len()) else {
            return;
        };
        // A log that shrank was rewritten: read it again from the top.
        if len < self.offset {
            *self = Reading {
                log: self.log.clone(),
                codex: self.codex,
                gemini: self.gemini,
                ..Reading::default()
            };
        }
        if len == self.offset {
            return;
        }
        let Ok(mut f) = File::open(&self.log) else {
            return;
        };
        if f.seek(SeekFrom::Start(self.offset)).is_err() {
            return;
        }
        let mut reader = BufReader::new(f);
        let mut line = Vec::new();
        loop {
            line.clear();
            let Ok(n) = reader.read_until(b'\n', &mut line) else {
                break;
            };
            // Stop before a line still being written; it's read next time.
            if n == 0 || line.last() != Some(&b'\n') {
                break;
            }
            self.offset += n as u64;
            // Cheap reject before parsing: only messages matter here.
            let Ok(text) = std::str::from_utf8(&line) else {
                continue;
            };
            if self.codex {
                for l in codex_log::as_claude(text) {
                    self.read_line(&l);
                }
            } else if self.gemini {
                for l in gemini_log::as_claude(text) {
                    self.read_line(&l);
                }
            } else if text.contains("\"message\"") {
                self.read_line(text);
            }
        }
    }
}

/// The latest turn of `session` (a Claude Code session id, or a Codex one
/// when `kind` is "codex", OpenCode's when "open_code"), or none when it has no log on this machine or no
/// prompt yet.
pub async fn thread_turn(
    session: String,
    kind: Option<String>,
    state: &TurnsState,
) -> Result<Option<Turn>, String> {
    let readings = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if !plain_id(&session) {
            return Ok(None);
        }
        let mut readings = readings.lock().map_err(|e| e.to_string())?;
        if !readings.contains_key(&session) {
            let Some(log) = log_for(&session, kind.as_deref())? else {
                return Ok(None);
            };
            readings.insert(
                session.clone(),
                Reading {
                    log,
                    codex: kind.as_deref() == Some("codex"),
                    gemini: kind.as_deref() == Some("gemini"),
                    opencode: (kind.as_deref() == Some("open_code")).then(|| Source::new(&session)),
                    ..Reading::default()
                },
            );
        }
        let reading = readings.get_mut(&session).expect("just inserted");
        reading.catch_up();
        Ok(reading.latest())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
#[path = "turns_tests.rs"]
mod tests;
