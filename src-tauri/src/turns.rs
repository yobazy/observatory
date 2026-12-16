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
use crate::thread_edits::{find_log, plain_id};
use crate::usage::{logs_root, parse_time};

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
    /// Bytes of the log already read (always up to a line break).
    offset: u64,
    turn: Option<Turn>,
    /// Prompts seen so far: which turn this is.
    turns: u32,
    /// Tool calls still waiting on a result, by tool-use id, to their step.
    pending: HashMap<String, usize>,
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

/// A prompt you typed, as opposed to what the harness adds as a user message:
/// command output, task notifications, skill text, another session's message.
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
        || t.starts_with("Base directory for this skill");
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

    /// Read what the log gained since the last call.
    fn catch_up(&mut self) {
        let Ok(len) = std::fs::metadata(&self.log).map(|m| m.len()) else {
            return;
        };
        // A log that shrank was rewritten: read it again from the top.
        if len < self.offset {
            *self = Reading {
                log: self.log.clone(),
                codex: self.codex,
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
            } else if text.contains("\"message\"") {
                self.read_line(text);
            }
        }
    }
}

/// The latest turn of `session` (a Claude Code session id, or a Codex one
/// when `kind` is "codex"), or none when it has no log on this machine or no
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
            let codex = kind.as_deref() == Some("codex");
            let log = if codex {
                codex_log::find_log(&session)
            } else {
                let root = logs_root().ok_or("no home folder to find Claude Code's logs in")?;
                find_log(&root, &session)
            };
            let Some(log) = log else {
                return Ok(None);
            };
            readings.insert(
                session.clone(),
                Reading {
                    log,
                    codex,
                    ..Reading::default()
                },
            );
        }
        let reading = readings.get_mut(&session).expect("just inserted");
        reading.catch_up();
        Ok(reading.turn.clone())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(lines: &[&str]) -> Reading {
        let mut r = Reading::default();
        for l in lines {
            r.read_line(l);
        }
        r
    }

    const PROMPT: &str = r#"{"type":"user","timestamp":"2026-10-14T01:00:00Z","message":{"content":"fix the build"}}"#;
    const BASH: &str = r#"{"type":"assistant","timestamp":"2026-10-14T01:00:05Z","message":{"content":[{"type":"text","text":"Running it"},{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"npm test","description":"Run the tests"}},{"type":"tool_use","id":"t2","name":"Edit","input":{"file_path":"/r/a.ts"}}]}}"#;
    const RESULTS: &str = r#"{"type":"user","timestamp":"2026-10-14T01:00:09Z","message":{"content":[{"type":"tool_result","tool_use_id":"t1","is_error":true},{"type":"tool_result","tool_use_id":"t2"}]}}"#;

    #[test]
    fn a_turn_collects_its_steps_and_their_results() {
        let r = read(&[PROMPT, BASH, RESULTS]);
        let t = r.turn.unwrap();
        assert_eq!(t.number, 1);
        assert_eq!(t.prompt, "fix the build");
        assert_eq!(t.said.as_deref(), Some("Running it"));
        assert_eq!(t.steps.len(), 2);
        assert_eq!(t.steps[0].target, "npm test");
        assert_eq!(t.steps[0].note.as_deref(), Some("Run the tests"));
        assert_eq!(t.steps[0].ok, Some(false));
        assert_eq!(t.steps[1].target, "/r/a.ts");
        assert_eq!(t.steps[1].ok, Some(true));
        assert_eq!(t.last - t.started, 9);
    }

    #[test]
    fn a_failed_call_keeps_what_its_result_said() {
        let failed = r#"{"type":"user","timestamp":"2026-10-14T01:00:09Z","message":{"content":[{"type":"tool_result","tool_use_id":"t1","is_error":true,"content":"Exit code 1\nError: cannot find module './x'"},{"type":"tool_result","tool_use_id":"t2","content":[{"type":"text","text":"ok"}]}]}}"#;
        let t = read(&[PROMPT, BASH, failed]).turn.unwrap();
        assert_eq!(
            t.steps[0].error.as_deref(),
            Some("Exit code 1\nError: cannot find module './x'")
        );
        assert_eq!(t.steps[1].error, None);
        // No content, no text: as before.
        let t = read(&[PROMPT, BASH, RESULTS]).turn.unwrap();
        assert_eq!(t.steps[0].error, None);
    }

    #[test]
    fn a_new_prompt_starts_a_new_turn() {
        let next = r#"{"type":"user","timestamp":"2026-10-14T02:00:00Z","message":{"content":[{"type":"text","text":"now push it"}]}}"#;
        let t = read(&[PROMPT, BASH, RESULTS, next]).turn.unwrap();
        assert_eq!(
            (t.number, t.prompt.as_str(), t.steps.len()),
            (2, "now push it", 0)
        );
    }

    #[test]
    fn what_the_harness_adds_stays_in_the_turn() {
        let lines = [
            r#"{"type":"user","isMeta":true,"message":{"content":"Caveat: local command"}}"#,
            r#"{"type":"user","message":{"content":"<task-notification>done</task-notification>"}}"#,
            r#"{"type":"user","message":{"content":"Another Claude session sent a message: hi"}}"#,
            r#"{"type":"user","isSidechain":true,"message":{"content":"subagent prompt"}}"#,
        ];
        let mut all = vec![PROMPT];
        all.extend(lines);
        let t = read(&all).turn.unwrap();
        assert_eq!((t.number, t.prompt.as_str()), (1, "fix the build"));
    }

    #[test]
    fn a_message_thats_only_a_paste_is_a_prompt() {
        let paste = r#"{"type":"user","message":{"content":[{"type":"text","text":"\n\n<pasted_content id=\"3aef\">\nRegister client\nLegal name\n</pasted_content id=\"3aef\">\n"}]}}"#;
        let t = read(&[PROMPT, BASH, RESULTS, paste]).turn.unwrap();
        assert_eq!(
            (t.number, t.prompt.as_str()),
            (2, "Register client\nLegal name")
        );
        let note = r#"{"type":"user","message":{"content":"Heres our convo: \n\n<pasted_content id=\"3aef\">\nhi\n</pasted_content id=\"3aef\">\n"}}"#;
        let t = read(&[note]).turn.unwrap();
        assert_eq!(t.prompt, "Heres our convo: \n\nhi");
    }

    fn with_pictures(text: &str, pictures: usize) -> serde_json::Value {
        let mut blocks = vec![serde_json::json!({"type": "text", "text": text})];
        blocks.extend(
            (0..pictures).map(|_| serde_json::json!({"type": "image", "source": {"data": ""}})),
        );
        serde_json::Value::Array(blocks)
    }

    #[test]
    fn a_picture_keeps_the_words_after_it() {
        let p = typed_prompt(&with_pictures("[Image #1] what's wrong here?", 1));
        assert_eq!(p.as_deref(), Some("what's wrong here?"));
    }

    #[test]
    fn several_pictures_keep_the_words_after_them() {
        let p = typed_prompt(&with_pictures("[Image #1] [Image #2]\ncompare these", 2));
        assert_eq!(p.as_deref(), Some("compare these"));
        let p = typed_prompt(&with_pictures("[Image #1] this one, then [Image #2]", 2));
        assert_eq!(p.as_deref(), Some("this one, then [Image #2]"));
    }

    #[test]
    fn a_message_of_only_pictures_says_so() {
        let p = typed_prompt(&with_pictures("[Image #1] [Image #2]\n", 2));
        assert_eq!(p.as_deref(), Some("[image]"));
        // Older logs put each tag in a block of its own.
        let blocks = serde_json::json!([
            {"type": "text", "text": "[Image #1]"},
            {"type": "image", "source": {"data": ""}},
            {"type": "text", "text": "look at this"},
        ]);
        assert_eq!(typed_prompt(&blocks).as_deref(), Some("look at this"));
    }

    #[test]
    fn words_that_only_mention_an_image_stay() {
        let text = "the [Image #1] tag hides my words";
        assert_eq!(typed_prompt(&with_pictures(text, 0)).as_deref(), Some(text));
        let text = "[Image of the logo] is wrong";
        assert_eq!(typed_prompt(&with_pictures(text, 0)).as_deref(), Some(text));
        assert_eq!(
            typed_prompt(&serde_json::json!(text)).as_deref(),
            Some(text)
        );
    }

    #[test]
    fn an_interrupt_marks_the_turn() {
        let stop = r#"{"type":"user","message":{"content":[{"type":"text","text":"[Request interrupted by user]"}]}}"#;
        let r = read(&[PROMPT, BASH, stop]);
        let t = r.turn.unwrap();
        assert!(t.interrupted);
        assert_eq!((t.number, t.prompt.as_str()), (1, "fix the build"));
    }

    #[test]
    fn a_long_turn_keeps_its_latest_steps() {
        let mut r = read(&[PROMPT]);
        for i in 0..MAX_STEPS + 5 {
            r.read_line(&format!(
                r#"{{"type":"assistant","message":{{"content":[{{"type":"tool_use","id":"x{i}","name":"Read","input":{{"file_path":"/f{i}"}}}}]}}}}"#
            ));
        }
        r.read_line(&format!(
            r#"{{"type":"user","message":{{"content":[{{"type":"tool_result","tool_use_id":"x{}"}}]}}}}"#,
            MAX_STEPS + 4
        ));
        let t = r.turn.unwrap();
        assert_eq!((t.steps.len(), t.dropped), (MAX_STEPS, 5));
        assert_eq!(t.steps[0].target, "/f5");
        assert_eq!(t.steps.last().unwrap().ok, Some(true));
    }

    #[test]
    fn questions_name_what_they_ask() {
        let ask = r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"q","name":"AskUserQuestion","input":{"questions":[{"question":"Which port?"}]}}]}}"#;
        let t = read(&[PROMPT, ask]).turn.unwrap();
        assert_eq!(t.steps[0].target, "Which port?");
    }

    #[test]
    fn a_codex_thread_reads_as_a_turn() {
        let item = |at: &str, item: &str| {
            format!(
                r#"{{"timestamp":"{at}","type":"event_msg","payload":{{"type":"item_completed","item":{item}}}}}"#
            )
        };
        let mut r = Reading {
            codex: true,
            ..Reading::default()
        };
        for raw in [
            item(
                "2026-10-14T01:00:00Z",
                r#"{"type":"UserMessage","content":[{"type":"text","text":"fix the build"}]}"#,
            ),
            item(
                "2026-10-14T01:00:04Z",
                r#"{"type":"CommandExecution","id":"e1","command":["zsh","-lc","npm test"],"parsed_cmd":[{"type":"unknown","cmd":"npm test"}],"status":"failed","exit_code":1}"#,
            ),
            item(
                "2026-10-14T01:00:09Z",
                r#"{"type":"FileChange","id":"f1","changes":{"/r/a.ts":{"type":"update"}}}"#,
            ),
            item(
                "2026-10-14T01:00:12Z",
                r#"{"type":"AgentMessage","content":[{"type":"Text","text":"Fixed it."}]}"#,
            ),
        ] {
            for l in codex_log::as_claude(&raw) {
                r.read_line(&l);
            }
        }
        let turn = r.turn.expect("a turn");
        assert_eq!(turn.prompt, "fix the build");
        assert_eq!(turn.said.as_deref(), Some("Fixed it."));
        let steps: Vec<_> = turn.steps.iter().map(|s| (s.tool.as_str(), s.ok)).collect();
        assert_eq!(steps, [("Bash", Some(false)), ("Edit", Some(true))]);
        assert_eq!(turn.last - turn.started, 12);
        assert_eq!(turn.said_end.as_deref(), Some("Fixed it."));
    }

    #[test]
    fn a_long_reply_keeps_its_end() {
        let long = format!("{}\n\n**✅ Safe to close.**", "word ".repeat(400));
        let end = tail(&long);
        assert!(end.starts_with('…'));
        assert!(end.ends_with("**✅ Safe to close.**"));
        assert_eq!(end.chars().count(), MAX_TAIL + 1);
        assert_eq!(tail("  short  "), "short");
    }
}
