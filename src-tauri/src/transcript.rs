//! A Claude Code thread as a conversation, for the reader view: your prompts,
//! what Claude said, and each run of tool calls between them folded into one
//! entry of steps. Read from the same log as `turns.rs`, with the same idea
//! of what you typed versus what the harness added, and incrementally.

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::fs::File;
use std::io::{BufRead, BufReader, Seek, SeekFrom};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::State;

use crate::codex_log;
use crate::thread_edits::{find_log, plain_id};
use crate::turns::{target_of, typed_prompt};
use crate::usage::{logs_root, parse_time};

/// Entries kept per thread; a longer thread keeps its latest.
const MAX_ENTRIES: usize = 600;
/// Characters kept of one prompt or one reply.
const MAX_PROMPT: usize = 8_000;
const MAX_REPLY: usize = 40_000;
/// Lines kept of what a failed step printed (half of this), and of a change
/// read from the call alone.
const MAX_DETAIL_LINES: usize = 40;
/// Lines kept of a change the CLI logged as a patch: the reader scrolls it.
const MAX_PATCH_LINES: usize = 400;
/// What the CLI prints for a "! cmd" that outlasted its time limit.
const BACKGROUNDED: &str = "was moved to the background";
/// How the CLI's own note starts, added to stderr when a command `cd`s out of
/// the project. It says nothing about how the command went.
const CWD_RESET: &str = "Shell cwd was reset to ";

#[derive(Default)]
pub struct TranscriptState(Arc<Mutex<HashMap<String, Reading>>>);

#[derive(Default)]
struct Reading {
    log: PathBuf,
    /// A Codex rollout, read through `codex_log`.
    codex: bool,
    offset: u64,
    entries: VecDeque<Entry>,
    /// Entries dropped from the front: the first kept one's number.
    dropped: u64,
    /// Tool calls waiting on a result, by tool-use id: entry number and step.
    pending: HashMap<String, (u64, usize)>,
    /// The entry of a command you ran, until its output comes in.
    ran: Option<u64>,
    /// When the turn ended, in ms, while that's the log's last word: the CLI
    /// is at its prompt. None once another turn starts.
    turn_ended_at: Option<i64>,
    /// What Claude thought since its last reply or step, until the next one
    /// takes it.
    thought: Option<Thought>,
    /// The last line's time, in ms: thinking took from then to its own line.
    last_ms: i64,
    /// A subagent's own log, whose lines are all marked as a sidechain: read
    /// them rather than leave them out.
    sidechain: bool,
    /// Subagent calls by tool-use id, for the CLI's later word on one sent to
    /// the background: entry number and step.
    agents: HashMap<String, (u64, usize)>,
}

#[derive(Clone, Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    /// Its place in the thread, from 0; stable as the thread grows.
    n: u64,
    /// "you", "claude", "steps" or "stopped".
    kind: &'static str,
    text: String,
    /// Unix seconds.
    at: i64,
    steps: Vec<Step>,
    /// What Claude thought before saying this or taking these steps.
    #[serde(skip_serializing_if = "Option::is_none")]
    thought: Option<Thought>,
}

#[derive(Clone, Serialize, Debug, PartialEq)]
pub struct Thought {
    text: String,
    /// How long it thought, when the log's times say.
    secs: Option<i64>,
}

impl Thought {
    /// Two thoughts in a row, as one.
    fn and(self, next: Thought) -> Thought {
        Thought {
            // Capped as a whole too: the run's entry is sent again on every read.
            text: clip_to(&format!("{}\n\n{}", self.text, next.text), MAX_REPLY),
            secs: match (self.secs, next.secs) {
                (Some(a), Some(b)) => Some(a + b),
                (a, b) => a.or(b),
            },
        }
    }
}

#[derive(Clone, Serialize, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Step {
    tool: String,
    target: String,
    ok: Option<bool>,
    /// What it changed, as diff lines ("- old", "+ new"), or the end of
    /// what it printed when it failed.
    #[serde(skip_serializing_if = "Option::is_none")]
    detail: Option<String>,
    /// When it was called and when its result came back, in Unix ms.
    #[serde(skip_serializing_if = "Option::is_none")]
    start_ms: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    end_ms: Option<i64>,
    /// A command's exit code, when the log says it.
    #[serde(skip_serializing_if = "Option::is_none")]
    exit: Option<i32>,
    /// What the call was given, for the tools the reader draws from it: a
    /// TodoWrite's list, a TaskCreate's task, a TaskUpdate's change.
    #[serde(skip_serializing_if = "Option::is_none")]
    input: Option<serde_json::Value>,
    /// What its result gave back, for the tools the reader draws from it: the
    /// id a TaskCreate's task got, the tasks a TaskList or TaskGet saw.
    #[serde(skip_serializing_if = "Option::is_none")]
    output: Option<serde_json::Value>,
    /// A subagent's call: its tool-use id, which its own log is found by.
    #[serde(skip_serializing_if = "Option::is_none")]
    id: Option<String>,
    /// A subagent's call: what its result and the CLI's notes say of it.
    #[serde(skip_serializing_if = "Option::is_none")]
    agent: Option<AgentRun>,
}

/// What the log says of a subagent sent off by a call.
#[derive(Clone, Serialize, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct AgentRun {
    /// The CLI's id for it, which names its log (`agent-<id>.jsonl`).
    #[serde(skip_serializing_if = "Option::is_none")]
    id: Option<String>,
    /// Its kind: "Explore", "general-purpose".
    #[serde(skip_serializing_if = "Option::is_none")]
    kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    tokens: Option<u64>,
    /// How long it ran, as the CLI counted it.
    #[serde(skip_serializing_if = "Option::is_none")]
    ms: Option<i64>,
    /// Sent to the background: its call came back at once, and the CLI says
    /// when it ends with a notification.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    background: bool,
    /// How a background one ended, as that notification says: "completed",
    /// "failed", "killed".
    #[serde(skip_serializing_if = "Option::is_none")]
    ended: Option<String>,
}

/// The tools that send off a subagent: "Task" in older Claude Code.
const SUBAGENTS: [&str; 2] = ["Agent", "Task"];

/// Tools whose input the reader draws, and the fields of it kept (all of
/// them when none are named).
const KEEPS_INPUT: [(&str, &[&str]); 5] = [
    ("TodoWrite", &[]),
    ("TaskCreate", &["subject", "activeForm"]),
    ("TaskUpdate", &["taskId", "status", "subject", "activeForm"]),
    ("Agent", &["subagent_type", "description"]),
    ("Task", &["subagent_type", "description"]),
];

/// A number after `label` in `text`: "subagent_tokens: 1200".
fn number_after(text: &str, label: &str) -> Option<i64> {
    let rest = &text[text.find(label)? + label.len()..];
    let digits: String = rest
        .trim_start_matches([':', ' ', '>'])
        .chars()
        .take_while(char::is_ascii_digit)
        .collect();
    digits.parse().ok()
}

/// What a subagent call's result says of it: what the CLI logged beside it
/// (`logged`, when the line carries only this result), else its words.
fn agent_run(
    input: &serde_json::Value,
    logged: Option<&serde_json::Value>,
    text: &str,
) -> AgentRun {
    let field = |k: &str| logged.and_then(|r| r.get(k));
    let word = |k: &str| field(k).and_then(|v| v.as_str()).map(str::to_string);
    // "agentId: a1b2c3 (…)" in the result's words.
    let said_id = text.find("agentId: ").and_then(|at| {
        let id: String = text[at + 9..]
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
            .collect();
        (!id.is_empty()).then_some(id)
    });
    AgentRun {
        id: word("agentId").or(said_id),
        kind: word("agentType").or_else(|| {
            input
                .get("subagent_type")
                .and_then(|v| v.as_str())
                .map(str::to_string)
        }),
        tokens: field("totalTokens")
            .and_then(|v| v.as_u64())
            .or_else(|| number_after(text, "subagent_tokens").map(|n| n as u64)),
        ms: field("totalDurationMs")
            .and_then(|v| v.as_i64())
            .or_else(|| number_after(text, "duration_ms")),
        background: field("isAsync").and_then(|v| v.as_bool()) == Some(true)
            || word("status").as_deref() == Some("async_launched")
            || text.trim_start().starts_with("Async agent launched"),
        ended: None,
    }
}

/// What the reader keeps of a call's input, if anything.
fn kept_input(tool: &str, input: &serde_json::Value) -> Option<serde_json::Value> {
    let (_, fields) = KEEPS_INPUT.iter().find(|(t, _)| *t == tool)?;
    if fields.is_empty() {
        return Some(input.clone());
    }
    let kept: serde_json::Map<_, _> = fields
        .iter()
        .filter_map(|f| Some((f.to_string(), input.get(*f)?.clone())))
        .collect();
    Some(kept.into())
}

/// A task as a TaskList or TaskGet saw it, with only what the reader draws.
fn task_seen(task: &serde_json::Value) -> Option<serde_json::Value> {
    let text = |k: &str| task.get(k).and_then(|v| v.as_str());
    Some(serde_json::json!({
        "id": text("id")?,
        "subject": text("subject")?,
        "status": text("status").unwrap_or("pending"),
    }))
}

/// What a Task tool's result says that the reader needs to replay the list:
/// the id a TaskCreate's task got, the list a TaskList saw, the task a
/// TaskGet saw. `logged` is what the CLI logged about the result, when the
/// line carries only this one; `text` is the result itself.
fn task_output(
    tool: &str,
    logged: Option<&serde_json::Value>,
    text: &str,
) -> Option<serde_json::Value> {
    match tool {
        "TaskCreate" => {
            let id = logged
                .and_then(|r| r.pointer("/task/id"))
                .and_then(|v| v.as_str())
                .map(str::to_string)
                // "Task #3 created successfully: Run the tests"
                .or_else(|| {
                    let rest = text.trim_start().strip_prefix("Task #")?;
                    let id = rest.split_whitespace().next()?;
                    rest[id.len()..]
                        .trim_start()
                        .starts_with("created")
                        .then(|| id.to_string())
                })?;
            Some(serde_json::json!({ "id": id }))
        }
        "TaskList" => {
            let tasks = logged?.get("tasks")?.as_array()?;
            let tasks: Vec<_> = tasks.iter().filter_map(task_seen).collect();
            Some(serde_json::json!({ "tasks": tasks }))
        }
        "TaskGet" => Some(serde_json::json!({ "task": task_seen(logged?.get("task")?)? })),
        _ => None,
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Transcript {
    entries: Vec<Entry>,
    /// Entries before the first one sent, no longer kept.
    dropped: u64,
    /// When the turn ended, if the log says it has and the CLI takes a
    /// message now. The daemon can still say running: it holds that until
    /// subagents sent off in the background report in.
    turn_ended_at: Option<i64>,
}

/// A meta row the harness adds with the CLI still at its prompt.
fn between_turns(content: &serde_json::Value) -> bool {
    let text = match content {
        serde_json::Value::Array(blocks) => blocks.first().and_then(|b| b.get("text")),
        other => Some(other),
    };
    text.and_then(|t| t.as_str()).is_some_and(|t| {
        t.starts_with("<system-reminder>") || t.starts_with("<local-command-caveat>")
    })
}

/// A log timestamp in Unix ms, to set against the daemon's clock.
fn parse_ms(ts: &str) -> Option<i64> {
    let secs = parse_time(ts)?;
    let digits = ts.get(20..)?.split(|c: char| !c.is_ascii_digit()).next();
    let ms = format!("{:0<3}", digits.unwrap_or(""));
    Some(secs * 1000 + ms.get(..3)?.parse::<i64>().ok()?)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Line {
    #[serde(rename = "type")]
    kind: Option<String>,
    subtype: Option<String>,
    timestamp: Option<String>,
    #[serde(default)]
    is_meta: bool,
    #[serde(default)]
    is_sidechain: bool,
    message: Option<Message>,
    /// What the CLI made of a tool's result: an edit's patch, for one.
    tool_use_result: Option<serde_json::Value>,
    /// A "queue-operation" line: what happened ("enqueue") to the note in
    /// `content`.
    operation: Option<String>,
    content: Option<serde_json::Value>,
    /// An "attachment" line: a queued note handed to Claude mid-turn.
    attachment: Option<Attachment>,
}

#[derive(Deserialize)]
struct Message {
    content: Option<serde_json::Value>,
}

#[derive(Deserialize)]
struct Attachment {
    #[serde(rename = "type")]
    kind: Option<String>,
    prompt: Option<serde_json::Value>,
}

fn clip_to(s: &str, max: usize) -> String {
    let s = s.trim();
    match s.char_indices().nth(max) {
        Some((i, _)) => format!("{}…", &s[..i]),
        None => s.to_string(),
    }
}

/// `input[key]` as one trimmed line of text, or nothing.
fn text_at(input: &serde_json::Value, key: &str) -> String {
    input
        .get(key)
        .and_then(|v| v.as_str())
        .map(|s| clip_to(s.lines().next().unwrap_or(""), 200))
        .unwrap_or_default()
}

/// What a step acted on. An Artifact call says what it did first ("delete
/// https://claude.ai/artifact/…"), since publishing and deleting the same
/// page otherwise read alike.
fn step_target(tool: &str, input: &serde_json::Value) -> String {
    // The plan's tools: the reader names the task from the list it replays.
    match tool {
        "TaskCreate" => return text_at(input, "subject"),
        "TaskUpdate" | "TaskGet" | "TaskList" => return String::new(),
        _ => {}
    }
    let target = target_of(input);
    if tool != "Artifact" {
        return target;
    }
    let action = match input.get("action").and_then(|a| a.as_str()) {
        // An uploaded file or a removed asset isn't the page itself.
        Some("delete") if input.get("path").is_some() => "delete-asset",
        None | Some("publish") if input.get("asset") == Some(&serde_json::Value::Bool(true)) => {
            "upload"
        }
        Some(a) => a,
        None => "publish",
    };
    let what = ["url", "file_path", "type_url"]
        .iter()
        .find_map(|k| input.get(*k).and_then(|v| v.as_str()))
        .unwrap_or(&target);
    format!("{action} {what}").trim_end().to_string()
}

/// What an edit or a write changed, as diff lines, clipped.
fn change_of(tool: &str, input: &serde_json::Value) -> Option<String> {
    let s = |v: &serde_json::Value, k: &str| {
        v.get(k).and_then(|t| t.as_str()).unwrap_or("").to_string()
    };
    let pairs: Vec<(String, String)> = match tool {
        "Edit" => vec![(s(input, "old_string"), s(input, "new_string"))],
        "MultiEdit" => input
            .get("edits")
            .and_then(|e| e.as_array())
            .map(|a| {
                a.iter()
                    .map(|e| (s(e, "old_string"), s(e, "new_string")))
                    .collect()
            })
            .unwrap_or_default(),
        "Write" => vec![(String::new(), s(input, "content"))],
        _ => return None,
    };
    let mut lines = vec![];
    for (i, (old, new)) in pairs.iter().enumerate() {
        if i > 0 {
            lines.push("…".to_string());
        }
        lines.extend(old.lines().map(|l| format!("- {l}")));
        lines.extend(new.lines().map(|l| format!("+ {l}")));
    }
    if lines.is_empty() {
        return None;
    }
    Some(clip_lines(lines))
}

/// Diff lines past `MAX_PATCH_LINES` dropped, saying how many.
fn clip_lines(mut lines: Vec<String>) -> String {
    let more = lines.len().saturating_sub(MAX_PATCH_LINES);
    lines.truncate(MAX_PATCH_LINES);
    if more > 0 {
        lines.push(format!("… {more} more lines"));
    }
    lines.join("\n")
}

/// Tools that change a file.
const EDITS: [&str; 4] = ["Edit", "MultiEdit", "Write", "NotebookEdit"];

/// An edit's change as the CLI logged it, with the lines it landed on: each
/// hunk starts "@@ -old,n +new,m @@", then "- old", "+ new" and "  same"
/// lines. A new file is all added, from line 1.
fn patch_of(result: &serde_json::Value) -> Option<String> {
    let hunks = result.get("structuredPatch").and_then(|p| p.as_array());
    let mut lines = vec![];
    for h in hunks.into_iter().flatten() {
        let num = |k: &str| h.get(k).and_then(|v| v.as_i64()).unwrap_or(0);
        lines.push(format!(
            "@@ -{},{} +{},{} @@",
            num("oldStart"),
            num("oldLines"),
            num("newStart"),
            num("newLines")
        ));
        for l in h
            .get("lines")
            .and_then(|l| l.as_array())
            .into_iter()
            .flatten()
        {
            let l = l.as_str().unwrap_or("");
            let (sign, text) = l.split_at(l.chars().next().map_or(0, char::len_utf8));
            lines.push(match sign {
                "+" | "-" => format!("{sign} {text}"),
                // "\ No newline at end of file" says nothing about the code.
                "\\" => continue,
                _ => format!("  {text}"),
            });
        }
    }
    if lines.is_empty() && result.get("type").and_then(|t| t.as_str()) == Some("create") {
        let content = result.get("content").and_then(|c| c.as_str())?;
        let added: Vec<_> = content.lines().map(|l| format!("+ {l}")).collect();
        lines.push(format!("@@ -0,0 +1,{} @@", added.len()));
        lines.extend(added);
    }
    (!lines.is_empty()).then(|| clip_lines(lines))
}

/// What's between `<tag>` and `</tag>` in `text`.
fn between<'a>(text: &'a str, tag: &str) -> Option<&'a str> {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let from = text.find(&open)? + open.len();
    let to = text[from..].find(&close)? + from;
    Some(&text[from..to])
}

/// What a command printed, without the XML escaping the CLI logs it with.
/// `&amp;` goes last, or an escaped "&lt;" would come out as "<".
fn unescape(text: &str) -> String {
    text.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&#39;", "'")
        .replace("&amp;", "&")
}

/// What a tool's result says, as text.
fn result_text(content: &serde_json::Value) -> String {
    match content {
        serde_json::Value::String(t) => t.clone(),
        serde_json::Value::Array(blocks) => blocks
            .iter()
            .filter_map(|b| b.get("text").and_then(|t| t.as_str()))
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

/// The last lines of what a tool printed, from its result's content.
fn output_tail(content: &serde_json::Value) -> String {
    tail_of(&result_text(content))
}

fn tail_of(text: &str) -> String {
    let lines: Vec<&str> = text.trim_end().lines().collect();
    let from = lines.len().saturating_sub(MAX_DETAIL_LINES / 2);
    clip_to(&lines[from..].join("\n"), 4_000)
}

/// A failed command's exit code, from the line Claude Code puts first in its
/// result ("Exit code 2"), and what it printed after that line.
fn exit_code(text: &str) -> Option<(i32, &str)> {
    let text = text.trim_start();
    let text = text.strip_prefix("Error: ").unwrap_or(text);
    let rest = text.strip_prefix("Exit code ")?;
    let digits: String = rest
        .chars()
        .take_while(|c| c.is_ascii_digit() || *c == '-')
        .collect();
    let code = digits.parse().ok()?;
    let after = &rest[digits.len()..];
    Some((code, after.strip_prefix('\n').unwrap_or(after)))
}

impl Reading {
    fn next_n(&self) -> u64 {
        self.dropped + self.entries.len() as u64
    }

    fn push(&mut self, kind: &'static str, text: String, at: i64) {
        let n = self.next_n();
        // A reply or a run of steps takes the thinking before it; anything
        // else starts afresh.
        let thought = self
            .thought
            .take()
            .filter(|_| kind == "claude" || kind == "steps");
        self.entries.push_back(Entry {
            n,
            kind,
            text,
            at,
            steps: vec![],
            thought,
        });
        if self.entries.len() > MAX_ENTRIES {
            self.entries.pop_front();
            self.dropped += 1;
        }
    }

    fn get_mut(&mut self, n: u64) -> Option<&mut Entry> {
        n.checked_sub(self.dropped)
            .and_then(|i| self.entries.get_mut(i as usize))
    }

    fn read_line(&mut self, raw: &str) {
        let Ok(l) = serde_json::from_str::<Line>(raw) else {
            return;
        };
        if l.is_sidechain && !self.sidechain {
            return;
        }
        let ended = l.timestamp.as_deref().and_then(parse_ms).unwrap_or(0);
        // The CLI's note that something in the background stopped, logged as
        // it's queued and again as it's handed to Claude mid-turn. Neither
        // line is a message; one that lands between turns is (see `user`).
        let queued = match l.kind.as_deref() {
            Some("queue-operation") if l.operation.as_deref() == Some("enqueue") => {
                l.content.as_ref()
            }
            Some("attachment") => l
                .attachment
                .as_ref()
                .filter(|a| a.kind.as_deref() == Some("queued_command"))
                .and_then(|a| a.prompt.as_ref()),
            _ => None,
        };
        if let Some(text) = queued.and_then(|q| q.as_str()) {
            for note in text.split("<task-notification>").skip(1) {
                self.notified(note, ended);
            }
            return;
        }
        let since = self.last_ms;
        if ended > 0 {
            self.last_ms = ended;
        }
        if matches!(
            l.subtype.as_deref(),
            Some("stop_hook_summary" | "turn_duration")
        ) {
            self.turn_ended_at = Some(ended);
            return;
        }
        let Some(content) = l.message.and_then(|m| m.content) else {
            return;
        };
        let at = l.timestamp.as_deref().and_then(parse_time).unwrap_or(0);
        match l.kind.as_deref() {
            Some("user") => self.user(&content, l.tool_use_result.as_ref(), l.is_meta, at, ended),
            Some("assistant") => {
                self.turn_ended_at = None;
                self.assistant(&content, at, ended, since);
            }
            _ => {}
        }
    }

    /// `result` is what the CLI logged about a tool's result beside it: an
    /// edit's patch, with the lines it landed on.
    fn user(
        &mut self,
        content: &serde_json::Value,
        result: Option<&serde_json::Value>,
        meta: bool,
        at: i64,
        ended: i64,
    ) {
        // A turn starting, or carrying on: a peer's message or a task's
        // notification starts one of its own, even as a meta row. A command you
        // ran, "! cmd", happens at the prompt and starts nothing.
        let ran = content.as_str().is_some_and(|t| t.starts_with("<bash-"));
        if !ran && !(meta && between_turns(content)) {
            self.turn_ended_at = None;
        }
        if let serde_json::Value::Array(blocks) = content {
            // Which result the line's patch belongs to is only clear when it
            // carries one.
            let results = blocks
                .iter()
                .filter(|b| b.get("type").and_then(|t| t.as_str()) == Some("tool_result"))
                .count();
            let logged = result.filter(|_| results == 1);
            let patch = logged.and_then(patch_of);
            for b in blocks {
                let kind = b.get("type").and_then(|t| t.as_str());
                if kind == Some("text")
                    && b.get("text")
                        .and_then(|t| t.as_str())
                        .is_some_and(|t| t.starts_with("[Request interrupted"))
                {
                    self.push("stopped", String::new(), at);
                    self.turn_ended_at = Some(ended);
                    return;
                }
                if kind != Some("tool_result") {
                    continue;
                }
                let id = b.get("tool_use_id").and_then(|t| t.as_str()).unwrap_or("");
                let Some((n, i)) = self.pending.remove(id) else {
                    continue;
                };
                let failed = b.get("is_error").and_then(|e| e.as_bool()).unwrap_or(false);
                let text = b.get("content").map(result_text).unwrap_or_default();
                if let Some(step) = self.get_mut(n).and_then(|e| e.steps.get_mut(i)) {
                    step.ok = Some(!failed);
                    step.end_ms = (ended > 0).then_some(ended);
                    if !failed {
                        step.output = task_output(&step.tool, logged, &text);
                    }
                    if step.agent.is_some() {
                        let input = step.input.clone().unwrap_or_default();
                        let mut run = agent_run(&input, logged, &text);
                        // You stopped it: it didn't fail.
                        if failed && text.trim_start().starts_with("[Request interrupted") {
                            run.ended = Some("interrupted".into());
                        }
                        step.agent = Some(run);
                    }
                    let command = step.tool == "Bash";
                    if failed {
                        // The exit code shows beside the command, so its
                        // output starts after the line that says it.
                        let (exit, printed) = match exit_code(&text).filter(|_| command) {
                            Some((code, rest)) => (Some(code), rest),
                            None => (None, text.as_str()),
                        };
                        step.exit = exit;
                        step.detail = Some(tail_of(printed)).filter(|t| !t.is_empty());
                    } else if command && !text.contains("in background") {
                        // Claude Code marks any other exit as an error.
                        step.exit = Some(0);
                    } else if let Some(patch) = patch
                        .as_ref()
                        .filter(|_| EDITS.contains(&step.tool.as_str()))
                    {
                        step.detail = Some(patch.clone());
                    }
                }
            }
        }
        // Notes the CLI queued while Claude worked can arrive together, in
        // one line or as text blocks of one.
        let said = match content {
            serde_json::Value::String(t) => t.clone(),
            serde_json::Value::Array(blocks) => blocks
                .iter()
                .filter(|b| b.get("type").and_then(|t| t.as_str()) == Some("text"))
                .filter_map(|b| b.get("text").and_then(|t| t.as_str()))
                .collect::<Vec<_>>()
                .join("\n"),
            _ => String::new(),
        };
        for note in said.split("<task-notification>").skip(1) {
            self.notified(note, ended);
        }
        if meta {
            return;
        }
        if content.as_str().is_some_and(|text| self.shell(text, at)) {
            return;
        }
        if let Some(prompt) = typed_prompt(content) {
            self.pending.clear();
            self.push("you", clip_to(&prompt, MAX_PROMPT), at);
        }
    }

    /// The CLI's note that something sent to the background stopped: for a
    /// subagent, how it ended, how long it ran and what it spent.
    fn notified(&mut self, text: &str, ended: i64) {
        let Some(id) = between(text, "tool-use-id").map(str::trim) else {
            return;
        };
        let Some(&(n, i)) = self.agents.get(id) else {
            return;
        };
        let status = between(text, "status").map(|s| s.trim().to_string());
        let Some(step) = self.get_mut(n).and_then(|e| e.steps.get_mut(i)) else {
            return;
        };
        let Some(run) = step.agent.as_mut() else {
            return;
        };
        run.ended = status.or(Some("completed".into()));
        let usage = between(text, "usage").unwrap_or("");
        run.tokens = number_after(usage, "subagent_tokens")
            .map(|t| t as u64)
            .or(run.tokens);
        run.ms = number_after(usage, "duration_ms").or(run.ms);
        if ended > 0 {
            step.end_ms = Some(ended);
        }
    }

    /// A command you had the CLI run, "! cmd": its line, then a line with what
    /// it printed, both written once it stops. It reads as a step of its own.
    /// True if `text` was one of those lines. Each starts with its tag, so a
    /// prompt that only mentions the tags stays a prompt.
    fn shell(&mut self, text: &str, at: i64) -> bool {
        if !text.starts_with("<bash-") {
            return false;
        }
        if let Some(command) = between(text, "bash-input") {
            self.push("steps", String::new(), at);
            self.ran = Some(self.next_n() - 1);
            let entry = self.entries.back_mut().expect("just pushed");
            entry.steps.push(Step {
                tool: "Bash".to_string(),
                target: command.trim().to_string(),
                ..Step::default()
            });
            return true;
        }
        let Some(out) = between(text, "bash-stdout") else {
            return false;
        };
        // Output with no command before it isn't the CLI's: nothing to fill in.
        let Some(n) = self.ran.take() else {
            return false;
        };
        let out = unescape(out);
        let err = unescape(between(text, "bash-stderr").unwrap_or(""));
        let err = err
            .lines()
            .filter(|l| !l.starts_with(CWD_RESET))
            .collect::<Vec<_>>()
            .join("\n");
        let err = err.trim();
        let printed = [out.trim_end(), err]
            .into_iter()
            .filter(|p| !p.is_empty())
            .collect::<Vec<_>>()
            .join("\n");
        if let Some(step) = self.get_mut(n).and_then(|e| e.steps.last_mut()) {
            // Over the CLI's time limit it carries on in the background, and
            // the log never says when that ends: `ok` stays unknown.
            step.ok = (!out.contains(BACKGROUNDED)).then_some(err.is_empty());
            step.detail =
                Some(output_tail(&serde_json::Value::from(printed))).filter(|t| !t.is_empty());
        }
        true
    }

    /// `ms` is the line's time in Unix ms, 0 when it has none.
    /// `since` is the line before's time in ms: thinking took from then.
    fn assistant(&mut self, content: &serde_json::Value, at: i64, ms: i64, since: i64) {
        let serde_json::Value::Array(blocks) = content else {
            return;
        };
        for b in blocks {
            match b.get("type").and_then(|t| t.as_str()) {
                Some("thinking") => {
                    let text = b
                        .get("thinking")
                        .and_then(|t| t.as_str())
                        .unwrap_or("")
                        .trim();
                    if text.is_empty() {
                        continue;
                    }
                    let thought = Thought {
                        text: clip_to(text, MAX_REPLY),
                        secs: (since > 0 && ms >= since)
                            .then(|| ((ms - since + 500) / 1000).max(1)),
                    };
                    self.thought = Some(match self.thought.take() {
                        Some(before) => before.and(thought),
                        None => thought,
                    });
                }
                Some("text") => {
                    let text = b.get("text").and_then(|t| t.as_str()).unwrap_or("").trim();
                    if !text.is_empty() {
                        self.push("claude", clip_to(text, MAX_REPLY), at);
                    }
                }
                Some("tool_use") => {
                    let tool = b.get("name").and_then(|n| n.as_str()).unwrap_or("tool");
                    let input = b.get("input").cloned().unwrap_or_default();
                    // Calls in a row share one entry, so a burst of reads is one line.
                    if self.entries.back().map(|e| e.kind) != Some("steps") {
                        self.push("steps", String::new(), at);
                    }
                    let n = self.next_n() - 1;
                    let thought = self.thought.take();
                    let entry = self.entries.back_mut().expect("just pushed");
                    // Thinking between calls in a row goes with the run.
                    if let Some(t) = thought {
                        entry.thought = Some(match entry.thought.take() {
                            Some(before) => before.and(t),
                            None => t,
                        });
                    }
                    let id = b.get("id").and_then(|i| i.as_str());
                    if let Some(id) = id {
                        self.pending.insert(id.to_string(), (n, entry.steps.len()));
                    }
                    let subagent = SUBAGENTS.contains(&tool);
                    if let Some(id) = id.filter(|_| subagent) {
                        self.agents.insert(id.to_string(), (n, entry.steps.len()));
                    }
                    entry.steps.push(Step {
                        tool: tool.to_string(),
                        target: step_target(tool, &input),
                        ok: None,
                        detail: change_of(tool, &input),
                        start_ms: (ms > 0).then_some(ms),
                        input: kept_input(tool, &input),
                        id: id.filter(|_| subagent).map(str::to_string),
                        agent: subagent.then(|| agent_run(&input, None, "")),
                        ..Step::default()
                    });
                }
                _ => {}
            }
        }
    }

    fn catch_up(&mut self) {
        let Ok(len) = std::fs::metadata(&self.log).map(|m| m.len()) else {
            return;
        };
        if len < self.offset {
            *self = Reading {
                log: self.log.clone(),
                codex: self.codex,
                sidechain: self.sidechain,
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
            if n == 0 || line.last() != Some(&b'\n') {
                break;
            }
            self.offset += n as u64;
            if let Ok(text) = std::str::from_utf8(&line) {
                if self.codex {
                    for l in codex_log::as_claude(text) {
                        self.read_line(&l);
                    }
                } else if text.contains("\"message\"")
                    || text.contains("\"subtype\"")
                    || text.contains("<task-notification>")
                {
                    self.read_line(text);
                }
            }
        }
    }
}

/// `session`'s conversation, the entries numbered `from` on (all kept ones
/// when `from` is none). An entry of steps can still gain results, so the
/// webview asks again from its last entry.
#[tauri::command]
pub async fn thread_transcript(
    session: String,
    from: Option<u64>,
    kind: Option<String>,
    state: State<'_, TranscriptState>,
) -> Result<Option<Transcript>, String> {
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
        let r = readings.get_mut(&session).expect("just inserted");
        r.catch_up();
        Ok(Some(r.since(from)))
    })
    .await
    .map_err(|e| e.to_string())?
}

impl Reading {
    /// The entries numbered `from` on (all kept ones when `from` is none).
    fn since(&self, from: Option<u64>) -> Transcript {
        let from = from.unwrap_or(0).max(self.dropped);
        Transcript {
            entries: self
                .entries
                .iter()
                .filter(|e| e.n >= from)
                .cloned()
                .collect(),
            dropped: self.dropped,
            turn_ended_at: self.turn_ended_at,
        }
    }
}

// Subagents. Claude Code writes what a subagent does to its own log,
// `<session>/subagents/agent-<agentId>.jsonl` beside the session's, with an
// `agent-<agentId>.meta.json` naming the call that sent it (`toolUseId`).
// Older versions wrote its lines into the session's own log, marked
// `isSidechain`, starting from the prompt the call gave it. Either way it's
// found by its call's tool-use id and read as a thread of its own. The
// thread's own view never shows these lines.

/// Each subagent opened, read as it grows: from its own log, or picked out
/// of its session's when that's where it wrote.
#[derive(Default)]
pub struct SubagentState(Arc<Mutex<Subagents>>);

#[derive(Default)]
struct Subagents {
    /// By "<session>/<tool-use id>", one read from its own log, with when it
    /// was last asked for (a count of asks).
    own: HashMap<String, (Reading, u64)>,
    asks: u64,
    /// The subagent lines of one session's log: the last one asked about.
    inline: Option<(String, Inline)>,
}

/// Subagents read from their own logs, kept at most: the one asked about
/// longest ago goes first.
const MAX_OPENED: usize = 24;

/// A session's log read for the subagent lines in it, each run of them put
/// with the call that started it.
#[derive(Default)]
struct Inline {
    log: PathBuf,
    offset: u64,
    /// Prompts given to subagent calls whose lines haven't started: prompt
    /// and tool-use id.
    asked: Vec<(String, String)>,
    /// Which call each subagent line (by uuid) belongs to.
    lines: HashMap<String, String>,
    /// Which call each subagent (by its agent id, when lines carry one) belongs to.
    agents: HashMap<String, String>,
    /// Each call's subagent, read as a thread.
    reads: HashMap<String, Reading>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SideLine {
    #[serde(rename = "type")]
    kind: Option<String>,
    #[serde(default)]
    is_sidechain: bool,
    uuid: Option<String>,
    parent_uuid: Option<String>,
    agent_id: Option<String>,
    message: Option<Message>,
}

/// Subagent calls whose lines a log may hold, kept at most: a session that
/// sends off more than this has the oldest forgotten.
const MAX_ASKED: usize = 200;

impl Inline {
    fn read_line(&mut self, raw: &str) {
        let Ok(l) = serde_json::from_str::<SideLine>(raw) else {
            return;
        };
        let content = l.message.and_then(|m| m.content);
        if !l.is_sidechain {
            // A call sending a subagent off: its prompt starts its lines.
            if l.kind.as_deref() != Some("assistant") {
                return;
            }
            let Some(serde_json::Value::Array(blocks)) = content else {
                return;
            };
            for b in blocks {
                let tool = b.get("name").and_then(|n| n.as_str()).unwrap_or("");
                let id = b.get("id").and_then(|i| i.as_str());
                let prompt = b.pointer("/input/prompt").and_then(|p| p.as_str());
                if let (true, Some(id), Some(prompt)) = (SUBAGENTS.contains(&tool), id, prompt) {
                    self.asked.push((prompt.trim().to_string(), id.to_string()));
                    if self.asked.len() > MAX_ASKED {
                        self.asked.remove(0);
                    }
                }
            }
            return;
        }
        let call = l
            .parent_uuid
            .as_ref()
            .and_then(|p| self.lines.get(p))
            .or_else(|| l.agent_id.as_ref().and_then(|a| self.agents.get(a)))
            .cloned()
            .or_else(|| {
                // Its first line: the prompt a call gave it.
                let said = match content.as_ref()? {
                    serde_json::Value::String(t) => t.trim().to_string(),
                    other => result_text(other).trim().to_string(),
                };
                let at = self.asked.iter().position(|(p, _)| *p == said)?;
                Some(self.asked.remove(at).1)
            });
        let Some(call) = call else {
            return;
        };
        if let Some(uuid) = l.uuid {
            self.lines.insert(uuid, call.clone());
        }
        if let Some(agent) = l.agent_id {
            self.agents.insert(agent, call.clone());
        }
        self.reads
            .entry(call)
            .or_insert_with(|| Reading {
                sidechain: true,
                ..Reading::default()
            })
            .read_line(raw);
    }

    fn catch_up(&mut self) {
        let Ok(len) = std::fs::metadata(&self.log).map(|m| m.len()) else {
            return;
        };
        if len < self.offset {
            *self = Inline {
                log: self.log.clone(),
                ..Inline::default()
            };
        }
        let Ok(mut f) = File::open(&self.log) else {
            return;
        };
        if len == self.offset || f.seek(SeekFrom::Start(self.offset)).is_err() {
            return;
        }
        let mut reader = BufReader::new(f);
        let mut line = Vec::new();
        loop {
            line.clear();
            let Ok(n) = reader.read_until(b'\n', &mut line) else {
                break;
            };
            if n == 0 || line.last() != Some(&b'\n') {
                break;
            }
            self.offset += n as u64;
            if let Ok(text) = std::str::from_utf8(&line) {
                // Cheap reject: only calls and subagent lines matter here.
                if text.contains("\"isSidechain\":true") || text.contains("\"tool_use\"") {
                    self.read_line(text);
                }
            }
        }
    }
}

/// A subagent's own log beside the session's: the one whose meta names
/// `call`, else the one named by `agent`, its agent id.
fn own_log(
    main: &std::path::Path,
    session: &str,
    call: &str,
    agent: Option<&str>,
) -> Option<PathBuf> {
    let dir = main.parent()?.join(session).join("subagents");
    let named = std::fs::read_dir(&dir).ok()?.flatten().find_map(|e| {
        let path = e.path();
        let name = path.file_name()?.to_str()?;
        let stem = name.strip_suffix(".meta.json")?;
        let meta: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&path).ok()?).ok()?;
        (meta.get("toolUseId").and_then(|t| t.as_str()) == Some(call))
            .then(|| dir.join(format!("{stem}.jsonl")))
    });
    named
        .or_else(|| agent.map(|a| dir.join(format!("agent-{a}.jsonl"))))
        .filter(|p| p.is_file())
}

/// What the subagent sent off by the call `call` in `session` did, read as a
/// thread from its own log or its lines in the session's; the entries
/// numbered `from` on. `agent` is its agent id, when the call's result said.
/// None when no log has it (yet).
#[tauri::command]
pub async fn subagent_transcript(
    session: String,
    call: String,
    agent: Option<String>,
    from: Option<u64>,
    state: State<'_, SubagentState>,
) -> Result<Option<Transcript>, String> {
    let subagents = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let agent = agent.filter(|a| plain_id(a));
        if !plain_id(&session) || !plain_id(&call) {
            return Ok(None);
        }
        let mut s = subagents.lock().map_err(|e| e.to_string())?;
        let key = format!("{session}/{call}");
        if !s.own.contains_key(&key) {
            let root = logs_root().ok_or("no home folder to find Claude Code's logs in")?;
            let Some(main) = find_log(&root, &session) else {
                return Ok(None);
            };
            if let Some(log) = own_log(&main, &session, &call, agent.as_deref()) {
                if s.own.len() >= MAX_OPENED {
                    let oldest = s.own.iter().min_by_key(|(_, (_, at))| *at);
                    if let Some(k) = oldest.map(|(k, _)| k.clone()) {
                        s.own.remove(&k);
                    }
                }
                let read = Reading {
                    log,
                    sidechain: true,
                    ..Reading::default()
                };
                s.own.insert(key.clone(), (read, 0));
            } else {
                // Another session's lines make way.
                if s.inline.as_ref().map(|(id, _)| id.as_str()) != Some(session.as_str()) {
                    let read = Inline {
                        log: main,
                        ..Inline::default()
                    };
                    s.inline = Some((session.clone(), read));
                }
                let (_, inline) = s.inline.as_mut().expect("just set");
                inline.catch_up();
                return Ok(inline.reads.get(&call).map(|r| r.since(from)));
            }
        }
        s.asks += 1;
        let asks = s.asks;
        let (r, at) = s.own.get_mut(&key).expect("just inserted");
        *at = asks;
        r.catch_up();
        Ok(Some(r.since(from)))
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
    const WORK: &str = r#"{"type":"assistant","timestamp":"2026-10-14T01:00:05Z","message":{"content":[{"type":"text","text":"Looking."},{"type":"tool_use","id":"t1","name":"Read","input":{"file_path":"/r/a.ts"}},{"type":"tool_use","id":"t2","name":"Bash","input":{"command":"npm test"}}]}}"#;
    const MORE: &str = r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t3","name":"Edit","input":{"file_path":"/r/a.ts"}}]}}"#;
    const RESULTS: &str = r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t2","is_error":true},{"type":"tool_result","tool_use_id":"t3"}]}}"#;
    const DONE: &str =
        r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Fixed it."}]}}"#;

    #[test]
    fn a_thread_reads_as_a_conversation_with_folded_steps() {
        let r = read(&[PROMPT, WORK, MORE, RESULTS, DONE]);
        let kinds: Vec<_> = r.entries.iter().map(|e| e.kind).collect();
        assert_eq!(kinds, ["you", "claude", "steps", "claude"]);
        let steps = &r.entries[2].steps;
        assert_eq!(steps.len(), 3, "calls in a row share one entry");
        assert_eq!(
            steps.iter().map(|s| s.ok).collect::<Vec<_>>(),
            [None, Some(false), Some(true)]
        );
        assert_eq!(r.entries[3].text, "Fixed it.");
    }

    #[test]
    fn a_turn_ending_means_the_prompt_is_back_until_the_next_one_starts() {
        const SUMMARY: &str = r#"{"type":"system","subtype":"stop_hook_summary","hookCount":3}"#;
        const ENDED: &str =
            r#"{"type":"system","subtype":"turn_duration","pendingWorkflowCount":1}"#;
        const NOTIFIED: &str = r#"{"type":"user","message":{"content":"<task-notification>done</task-notification>"}}"#;
        const STOPPED: &str = r#"{"type":"user","message":{"content":[{"type":"text","text":"[Request interrupted by user]"}]}}"#;
        const CAVEAT: &str =
            r#"{"type":"user","isMeta":true,"message":{"content":"<local-command-caveat>caveat"}}"#;
        const REMINDER: &str = r#"{"type":"user","isMeta":true,"message":{"content":[{"type":"text","text":"<system-reminder>tools"}]}}"#;
        const HELPER: &str = r#"{"type":"assistant","isSidechain":true,"message":{"content":[{"type":"text","text":"a subagent"}]}}"#;
        const QUEUE: &str = r#"{"type":"queue-operation","operation":"enqueue"}"#;

        assert!(read(&[PROMPT, WORK]).turn_ended_at.is_none(), "mid-turn");
        assert!(read(&[PROMPT, DONE, SUMMARY]).turn_ended_at.is_some());
        assert!(read(&[PROMPT, DONE, SUMMARY, ENDED])
            .turn_ended_at
            .is_some());
        // Subagents and the harness carry on past the end of the turn.
        assert!(read(&[DONE, ENDED, HELPER, CAVEAT, REMINDER, QUEUE])
            .turn_ended_at
            .is_some());
        assert!(
            read(&[DONE, ENDED, PROMPT]).turn_ended_at.is_none(),
            "you replied"
        );
        assert!(
            read(&[DONE, ENDED, NOTIFIED]).turn_ended_at.is_none(),
            "a task reported"
        );
        assert!(
            read(&[PROMPT, WORK, STOPPED]).turn_ended_at.is_some(),
            "you stopped it"
        );
    }

    #[test]
    fn a_peers_message_starts_a_turn_though_its_row_is_meta() {
        const ENDED: &str = r#"{"type":"system","subtype":"turn_duration"}"#;
        const PEER: &str = r#"{"type":"user","isMeta":true,"message":{"content":"Another Claude session sent a message"}}"#;
        assert!(read(&[DONE, ENDED, PEER]).turn_ended_at.is_none());
    }

    #[test]
    fn a_command_you_ran_at_the_prompt_leaves_the_turn_ended() {
        const ENDED: &str = r#"{"type":"system","subtype":"turn_duration"}"#;
        const RAN: &str = r#"{"type":"user","message":{"content":"<bash-input>ls</bash-input>"}}"#;
        const OUT: &str = r#"{"type":"user","message":{"content":"<bash-stdout>a</bash-stdout><bash-stderr></bash-stderr>"}}"#;
        assert!(read(&[DONE, ENDED, RAN, OUT]).turn_ended_at.is_some());
    }

    #[test]
    fn a_turn_ending_is_read_from_the_log_though_it_has_no_message() {
        let log = std::env::temp_dir().join(format!("transcript-{}.jsonl", std::process::id()));
        let ended =
            r#"{"type":"system","subtype":"turn_duration","timestamp":"2026-11-06T04:13:22.075Z"}"#;
        std::fs::write(&log, format!("{DONE}\n{ended}\n")).unwrap();
        let mut r = Reading {
            log: log.clone(),
            ..Reading::default()
        };
        r.catch_up();
        std::fs::remove_file(&log).unwrap();
        assert!(r.turn_ended_at.is_some_and(|t| t > 0));
    }

    #[test]
    fn a_turn_ending_keeps_its_time_to_the_millisecond() {
        let ended =
            r#"{"type":"system","subtype":"turn_duration","timestamp":"2026-11-06T04:13:22.075Z"}"#;
        let whole = parse_time("2026-11-06T04:13:22Z").unwrap();
        assert_eq!(read(&[ended]).turn_ended_at, Some(whole * 1000 + 75));
        assert_eq!(parse_ms("2026-11-06T04:13:22Z"), Some(whole * 1000));
    }

    #[test]
    fn a_step_says_what_it_changed_or_how_it_failed() {
        let edit = r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"e1","name":"Edit","input":{"file_path":"/r/a.ts","old_string":"a\nb","new_string":"c"}},{"type":"tool_use","id":"e2","name":"Bash","input":{"command":"npm test"}}]}}"#;
        let failed = r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"e2","is_error":true,"content":[{"type":"text","text":"ok 1\nnot ok 2 - sync\n"}]}]}}"#;
        let r = read(&[PROMPT, edit, failed]);
        let steps = &r.entries[1].steps;
        assert_eq!(steps[0].detail.as_deref(), Some("- a\n- b\n+ c"));
        assert_eq!(steps[1].detail.as_deref(), Some("ok 1\nnot ok 2 - sync"));
    }

    #[test]
    fn a_command_says_its_exit_code_and_when_it_ran() {
        let calls = r#"{"type":"assistant","timestamp":"2026-10-14T01:00:05.250Z","message":{"content":[{"type":"tool_use","id":"c1","name":"Bash","input":{"command":"npm test"}},{"type":"tool_use","id":"c2","name":"Bash","input":{"command":"npm run lint"}},{"type":"tool_use","id":"c3","name":"Read","input":{"file_path":"/r/a.ts"}},{"type":"tool_use","id":"c4","name":"Bash","input":{"command":"npm run dev","run_in_background":true}}]}}"#;
        let results = r#"{"type":"user","timestamp":"2026-10-14T01:00:17.500Z","message":{"content":[{"type":"tool_result","tool_use_id":"c1","content":"42 passed"},{"type":"tool_result","tool_use_id":"c2","is_error":true,"content":[{"type":"text","text":"Exit code 2\nsrc/a.ts: 1 problem\n"}]},{"type":"tool_result","tool_use_id":"c3","content":"text"},{"type":"tool_result","tool_use_id":"c4","content":"Command running in background with ID: b1"}]}}"#;
        let r = read(&[PROMPT, calls, results]);
        let steps = &r.entries[1].steps;
        let start = parse_ms("2026-10-14T01:00:05.250Z");
        let end = parse_ms("2026-10-14T01:00:17.500Z");
        assert_eq!((steps[0].start_ms, steps[0].end_ms), (start, end));
        assert_eq!(steps[0].exit, Some(0));
        assert_eq!(
            (steps[1].exit, steps[1].detail.as_deref()),
            (Some(2), Some("src/a.ts: 1 problem")),
            "the exit line isn't repeated in the output"
        );
        assert_eq!(steps[2].exit, None, "only commands have one");
        assert_eq!(steps[3].exit, None, "still running in the background");
        let json = serde_json::to_value(&steps[1]).unwrap();
        assert_eq!(json["exit"], 2);
        assert!(json["startMs"].is_i64() && json["endMs"].is_i64());
    }

    #[test]
    fn thinking_goes_with_what_follows_it_and_says_how_long_it_took() {
        let prompt = r#"{"type":"user","timestamp":"2026-10-14T01:00:00Z","message":{"content":"fix the build"}}"#;
        let think = |at: &str, text: &str| {
            format!(
                r#"{{"type":"assistant","timestamp":"{at}","message":{{"content":[{{"type":"thinking","thinking":"{text}","signature":"x"}}]}}}}"#
            )
        };
        let call = r#"{"type":"assistant","timestamp":"2026-10-14T01:00:13Z","message":{"content":[{"type":"tool_use","id":"t1","name":"Read","input":{"file_path":"/r/a.ts"}}]}}"#;
        let result = r#"{"type":"user","timestamp":"2026-10-14T01:00:14Z","message":{"content":[{"type":"tool_result","tool_use_id":"t1","content":"ok"}]}}"#;
        let call2 = r#"{"type":"assistant","timestamp":"2026-10-14T01:00:20Z","message":{"content":[{"type":"tool_use","id":"t2","name":"Read","input":{"file_path":"/r/b.ts"}}]}}"#;
        let reply = r#"{"type":"assistant","timestamp":"2026-10-14T01:00:40Z","message":{"content":[{"type":"text","text":"Fixed."}]}}"#;
        let r = read(&[
            prompt,
            &think("2026-10-14T01:00:12Z", "Where is it built?"),
            call,
            result,
            &think("2026-10-14T01:00:18Z", "Now b."),
            call2,
            &think("2026-10-14T01:00:39Z", ""),
            reply,
        ]);
        let kinds: Vec<_> = r.entries.iter().map(|e| e.kind).collect();
        assert_eq!(
            kinds,
            ["you", "steps", "claude"],
            "thinking between calls doesn't split the run"
        );
        let steps = r.entries[1].thought.as_ref().unwrap();
        assert_eq!(steps.text, "Where is it built?\n\nNow b.");
        assert_eq!(steps.secs, Some(12 + 4));
        assert_eq!(r.entries[2].thought, None, "empty thinking says nothing");
        assert_eq!(r.entries[0].thought, None);
        let json = serde_json::to_value(&r.entries[1]).unwrap();
        assert_eq!(json["thought"]["secs"], 16);
        assert!(serde_json::to_value(&r.entries[2])
            .unwrap()
            .get("thought")
            .is_none());
    }

    #[test]
    fn a_todo_list_keeps_what_it_was_given() {
        let call = r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t","name":"TodoWrite","input":{"todos":[{"content":"Find it","status":"completed","activeForm":"Finding it"},{"content":"Fix it","status":"in_progress","activeForm":"Fixing it"}]}},{"type":"tool_use","id":"r","name":"Read","input":{"file_path":"/r/a.ts"}}]}}"#;
        let r = read(&[PROMPT, call]);
        let steps = &r.entries[1].steps;
        let input = steps[0].input.as_ref().expect("the list");
        assert_eq!(input["todos"][1]["status"], "in_progress");
        assert_eq!(
            steps[1].input, None,
            "only the tools the reader draws keep theirs"
        );
        let json = serde_json::to_value(&steps[0]).unwrap();
        assert_eq!(json["input"]["todos"][0]["content"], "Find it");
        assert!(serde_json::to_value(&steps[1])
            .unwrap()
            .get("input")
            .is_none());
    }

    #[test]
    fn a_task_call_keeps_what_the_list_needs_and_the_id_it_got() {
        let calls = r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"c1","name":"TaskCreate","input":{"subject":"Spell out letters","description":"A long paragraph the reader never shows","activeForm":"Spelling out letters"}},{"type":"tool_use","id":"c2","name":"TaskCreate","input":{"subject":"Run the tests","description":"x"}}]}}"#;
        // Each result on its own line, the second back first; the first one
        // only says its id in words.
        let second = r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"c2","content":"Task #2 created successfully: Run the tests"}]},"toolUseResult":{"task":{"id":"2","subject":"Run the tests"}}}"#;
        let first = r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"c1","content":"Task #1 created successfully: Spell out letters"}]}}"#;
        let update = r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"u1","name":"TaskUpdate","input":{"taskId":"1","status":"in_progress","owner":"me","addBlocks":["2"]}},{"type":"tool_use","id":"l1","name":"TaskList","input":{}}]}}"#;
        let listed = r##"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"l1","content":"#1 [in_progress] Spell out letters"}]},"toolUseResult":{"tasks":[{"id":"1","subject":"Spell out letters","status":"in_progress","blockedBy":[]},{"id":"2","subject":"Run the tests","status":"pending","blockedBy":["1"]}]}}"##;
        let r = read(&[PROMPT, calls, second, first, update, listed]);
        let steps = &r.entries[1].steps;
        assert_eq!(
            steps[0].target, "Spell out letters",
            "the subject, not the description"
        );
        assert_eq!(
            steps[0].input,
            Some(
                serde_json::json!({"subject":"Spell out letters","activeForm":"Spelling out letters"})
            )
        );
        assert_eq!(steps[0].output, Some(serde_json::json!({"id":"1"})));
        assert_eq!(steps[1].output, Some(serde_json::json!({"id":"2"})));
        assert_eq!(
            steps[2].input,
            Some(serde_json::json!({"taskId":"1","status":"in_progress"})),
            "only what the list shows"
        );
        assert_eq!(steps[2].target, "");
        assert_eq!(
            steps[3].output,
            Some(serde_json::json!({"tasks":[
                {"id":"1","subject":"Spell out letters","status":"in_progress"},
                {"id":"2","subject":"Run the tests","status":"pending"}
            ]}))
        );
        let json = serde_json::to_value(&steps[0]).unwrap();
        assert_eq!(json["output"]["id"], "1");
    }

    const SEND: &str = r#"{"type":"assistant","timestamp":"2026-10-14T01:00:05Z","message":{"content":[{"type":"tool_use","id":"toolu_s1","name":"Agent","input":{"description":"Find every slug builder","prompt":"Find every place that builds a product URL.","subagent_type":"Explore"}},{"type":"tool_use","id":"toolu_s2","name":"Task","input":{"description":"Check the sitemap","prompt":"Read the sitemap route.","subagent_type":"general-purpose","run_in_background":true}}]}}"#;

    #[test]
    fn a_subagent_call_says_its_kind_tokens_and_time() {
        let r = read(&[PROMPT, SEND]);
        let step = &r.entries[1].steps[0];
        assert_eq!(step.id.as_deref(), Some("toolu_s1"));
        assert_eq!(step.target, "Find every slug builder");
        let run = step.agent.as_ref().expect("a subagent");
        assert_eq!(
            (run.kind.as_deref(), run.tokens, run.background),
            (Some("Explore"), None, false),
            "its kind from the call while it runs"
        );
        let done = r#"{"type":"user","timestamp":"2026-10-14T01:01:10Z","message":{"content":[{"type":"tool_result","tool_use_id":"toolu_s1","content":[{"type":"text","text":"Three places."}]}]},"toolUseResult":{"status":"completed","agentId":"af00a1","agentType":"Explore","content":[],"totalDurationMs":64000,"totalTokens":18250,"totalToolUseCount":9}}"#;
        let r = read(&[PROMPT, SEND, done]);
        let step = &r.entries[1].steps[0];
        assert_eq!(step.ok, Some(true));
        assert_eq!(
            step.agent,
            Some(AgentRun {
                id: Some("af00a1".into()),
                kind: Some("Explore".into()),
                tokens: Some(18_250),
                ms: Some(64_000),
                background: false,
                ended: None,
            })
        );
        let json = serde_json::to_value(step).unwrap();
        assert_eq!(json["id"], "toolu_s1");
        assert_eq!(json["agent"]["tokens"], 18_250);
        assert!(
            json["agent"].get("background").is_none(),
            "said only when so"
        );
        assert!(serde_json::to_value(&r.entries[0])
            .unwrap()
            .get("agent")
            .is_none());
    }

    #[test]
    fn a_subagent_in_the_background_ends_when_the_cli_says_so() {
        let launched = r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"toolu_s2","content":"Async agent launched successfully.\nagentId: ab77 (internal ID)\nThe agent is working in the background."}]},"toolUseResult":{"isAsync":true,"status":"async_launched","agentId":"ab77","description":"Check the sitemap"}}"#;
        let notice = r#"{"type":"user","timestamp":"2026-10-14T01:03:00Z","message":{"content":"<task-notification>\n<task-id>ab77</task-id>\n<tool-use-id>toolu_s2</tool-use-id>\n<status>completed</status>\n<summary>Agent finished</summary>\n<usage><subagent_tokens>4200</subagent_tokens><tool_uses>3</tool_uses><duration_ms>9000</duration_ms></usage>\n</task-notification>"}}"#;
        let r = read(&[PROMPT, SEND, launched]);
        let run = r.entries[1].steps[1].agent.clone().unwrap();
        assert_eq!(
            (run.id.as_deref(), run.background, run.ended.as_deref()),
            (Some("ab77"), true, None),
            "out in the background"
        );
        let r = read(&[PROMPT, SEND, launched, notice]);
        let step = &r.entries[1].steps[1];
        let run = step.agent.clone().unwrap();
        assert_eq!(
            (run.ended.as_deref(), run.tokens, run.ms),
            (Some("completed"), Some(4200), Some(9000))
        );
        assert_eq!(step.end_ms, parse_ms("2026-10-14T01:03:00Z"));
        assert_eq!(
            r.entries.iter().map(|e| e.kind).collect::<Vec<_>>(),
            ["you", "steps"],
            "the notice isn't a prompt"
        );
        // A notice for something else changes nothing.
        let other = notice.replace("toolu_s2", "toolu_zz");
        let r = read(&[PROMPT, SEND, launched, &other]);
        assert_eq!(r.entries[1].steps[1].agent.as_ref().unwrap().ended, None);
    }

    /// While Claude is mid-turn the note is no message: the CLI logs it as
    /// it's queued, then as an attachment once it's handed over.
    #[test]
    fn a_subagent_that_ends_mid_turn_is_read_from_the_queued_note() {
        let launched = r#"{"type":"user","timestamp":"2026-10-14T01:00:06Z","message":{"content":[{"type":"tool_result","tool_use_id":"toolu_s2","content":"Async agent launched successfully.\nagentId: ab77 (internal ID)"}]},"toolUseResult":{"isAsync":true,"status":"async_launched","agentId":"ab77"}}"#;
        let note = r"<task-notification>\n<task-id>ab77</task-id>\n<tool-use-id>toolu_s2</tool-use-id>\n<status>completed</status>\n<summary>Agent finished</summary>\n<result>ok</result>\n<usage><subagent_tokens>4200</subagent_tokens><tool_uses>3</tool_uses><duration_ms>9000</duration_ms></usage>\n</task-notification>";
        let queued = format!(
            r#"{{"type":"queue-operation","operation":"enqueue","timestamp":"2026-10-14T01:03:00Z","sessionId":"sess-1","content":"{note}"}}"#
        );
        let handed = format!(
            r#"{{"type":"attachment","timestamp":"2026-10-14T01:03:00Z","isSidechain":false,"attachment":{{"type":"queued_command","prompt":"{note}","commandMode":"task-notification"}}}}"#
        );
        let removed = queued
            .replace("enqueue", "remove")
            .replace("01:03:00Z", "01:09:00Z");
        for lines in [
            vec![PROMPT, SEND, launched, &queued, &removed],
            vec![PROMPT, SEND, launched, &handed],
        ] {
            // Through the log on disk, as the app reads it.
            let log = std::env::temp_dir().join(format!(
                "queued-note-{}-{}.jsonl",
                std::process::id(),
                lines.len()
            ));
            std::fs::write(&log, lines.join("\n") + "\n").unwrap();
            let mut r = Reading {
                log: log.clone(),
                ..Reading::default()
            };
            r.catch_up();
            std::fs::remove_file(&log).unwrap();
            let step = &r.entries[1].steps[1];
            let run = step.agent.clone().unwrap();
            assert_eq!(
                (run.ended.as_deref(), run.tokens, run.ms),
                (Some("completed"), Some(4200), Some(9000))
            );
            assert_eq!(
                step.end_ms,
                parse_ms("2026-10-14T01:03:00Z"),
                "when it was queued, not when the queue let go of it"
            );
            assert_eq!(
                r.entries.iter().map(|e| e.kind).collect::<Vec<_>>(),
                ["you", "steps"],
                "the note isn't a prompt"
            );
        }
    }

    #[test]
    fn notes_that_arrive_together_each_end_their_subagent() {
        let send = r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"toolu_b1","name":"Agent","input":{"description":"One","prompt":"p1","run_in_background":true}},{"type":"tool_use","id":"toolu_b2","name":"Agent","input":{"description":"Two","prompt":"p2","run_in_background":true}}]}}"#;
        let launched = |id: &str| {
            format!(
                r#"{{"type":"user","message":{{"content":[{{"type":"tool_result","tool_use_id":"{id}","content":"Async agent launched successfully."}}]}}}}"#
            )
        };
        let note = |id: &str, status: &str| {
            format!(
                r"<task-notification>\n<tool-use-id>{id}</tool-use-id>\n<status>{status}</status>\n</task-notification>"
            )
        };
        let merged = format!(
            r#"{{"type":"user","message":{{"content":"{}\n{}"}}}}"#,
            note("toolu_b1", "completed"),
            note("toolu_b2", "failed")
        );
        let ended = |r: &Reading, i: usize| r.entries[1].steps[i].agent.clone().unwrap().ended;
        let r = read(&[
            PROMPT,
            send,
            &launched("toolu_b1"),
            &launched("toolu_b2"),
            &merged,
        ]);
        assert_eq!(
            (ended(&r, 0).as_deref(), ended(&r, 1).as_deref()),
            (Some("completed"), Some("failed")),
            "two notes in one line"
        );
        let blocks = format!(
            r#"{{"type":"user","message":{{"content":[{{"type":"text","text":"{}"}},{{"type":"text","text":"{}"}}]}}}}"#,
            note("toolu_b2", "completed"),
            note("toolu_b1", "killed")
        );
        let r = read(&[
            PROMPT,
            send,
            &launched("toolu_b1"),
            &launched("toolu_b2"),
            &blocks,
        ]);
        assert_eq!(
            (ended(&r, 0).as_deref(), ended(&r, 1).as_deref()),
            (Some("killed"), Some("completed")),
            "as text blocks"
        );
    }

    #[test]
    fn a_subagent_you_stopped_says_so() {
        let stopped = r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"toolu_s1","is_error":true,"content":[{"type":"text","text":"[Request interrupted by user for tool use]"}]}]}}"#;
        let r = read(&[PROMPT, SEND, stopped]);
        let step = &r.entries[1].steps[0];
        assert_eq!(step.ok, Some(false));
        assert_eq!(
            step.agent.as_ref().unwrap().ended.as_deref(),
            Some("interrupted")
        );
    }

    #[test]
    fn a_subagents_id_is_read_from_its_words_when_nothing_else_says() {
        let done = r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"toolu_s1","content":[{"type":"text","text":"ok"},{"type":"text","text":"agentId: a9f-2 (for resuming)\n<usage>subagent_tokens: 1300\nduration_ms: 2100</usage>"}]},{"type":"tool_result","tool_use_id":"toolu_s2","content":"x"}]},"toolUseResult":{"agentId":"wrong"}}"#;
        let r = read(&[PROMPT, SEND, done]);
        let run = r.entries[1].steps[0].agent.clone().unwrap();
        assert_eq!(
            (run.id.as_deref(), run.tokens, run.ms),
            (Some("a9f-2"), Some(1300), Some(2100)),
            "the line has two results, so what's logged beside them isn't this one's"
        );
    }

    /// A subagent's lines as older Claude Code wrote them into the session's
    /// own log: two at once, interleaved, each chained by its parent.
    fn side(uuid: &str, parent: Option<&str>, kind: &str, content: &str) -> String {
        let parent = parent.map_or("null".to_string(), |p| format!("\"{p}\""));
        format!(
            r#"{{"type":"{kind}","isSidechain":true,"uuid":"{uuid}","parentUuid":{parent},"timestamp":"2026-10-14T01:00:10Z","message":{{"content":{content}}}}}"#
        )
    }

    #[test]
    fn subagent_lines_in_the_sessions_log_go_with_their_call_and_stay_out_of_the_thread() {
        let lines = [
            PROMPT.to_string(),
            SEND.to_string(),
            side("b1", None, "user", r#""Read the sitemap route.""#),
            side(
                "a1",
                None,
                "user",
                r#""Find every place that builds a product URL.""#,
            ),
            side(
                "a2",
                Some("a1"),
                "assistant",
                r#"[{"type":"tool_use","id":"t9","name":"Grep","input":{"pattern":"slugify"}}]"#,
            ),
            side(
                "b2",
                Some("b1"),
                "assistant",
                r#"[{"type":"text","text":"It uses p.slug."}]"#,
            ),
            side(
                "a3",
                Some("a2"),
                "user",
                r#"[{"type":"tool_result","tool_use_id":"t9","content":"3 files"}]"#,
            ),
            side(
                "a4",
                Some("a3"),
                "assistant",
                r#"[{"type":"text","text":"Three places build one."}]"#,
            ),
            // A stray run nobody asked for, and the thread's own reply.
            side("c1", None, "user", r#""Something else.""#),
            DONE.to_string(),
        ];
        let mut inline = Inline::default();
        for l in &lines {
            inline.read_line(l);
        }
        let said = |call: &str| {
            inline.reads[call]
                .entries
                .iter()
                .map(|e| format!("{} {}", e.kind, e.text))
                .collect::<Vec<_>>()
        };
        assert_eq!(
            said("toolu_s1"),
            [
                "you Find every place that builds a product URL.",
                "steps ",
                "claude Three places build one."
            ]
        );
        assert_eq!(inline.reads["toolu_s1"].entries[1].steps[0].ok, Some(true));
        assert_eq!(
            said("toolu_s2"),
            ["you Read the sitemap route.", "claude It uses p.slug."]
        );
        assert_eq!(inline.reads.len(), 2, "a run no call started is left out");
        let main = read(&lines.iter().map(String::as_str).collect::<Vec<_>>());
        assert_eq!(
            main.entries.iter().map(|e| e.kind).collect::<Vec<_>>(),
            ["you", "steps", "claude"],
            "the thread itself reads as it did"
        );
    }

    #[test]
    fn a_subagents_own_log_is_found_by_its_call() {
        let root = std::env::temp_dir().join(format!("subagents-{}", std::process::id()));
        let dir = root.join("sess-1").join("subagents");
        std::fs::create_dir_all(&dir).unwrap();
        let main = root.join("sess-1.jsonl");
        std::fs::write(&main, format!("{PROMPT}\n{SEND}\n")).unwrap();
        std::fs::write(
            dir.join("agent-af00a1.meta.json"),
            r#"{"agentType":"Explore","description":"Find every slug builder","toolUseId":"toolu_s1"}"#,
        )
        .unwrap();
        let first = side(
            "a1",
            None,
            "user",
            r#""Find every place that builds a product URL.""#,
        );
        let reply = side(
            "a2",
            Some("a1"),
            "assistant",
            r#"[{"type":"text","text":"Three places."}]"#,
        );
        std::fs::write(
            dir.join("agent-af00a1.jsonl"),
            format!("{first}\n{reply}\n"),
        )
        .unwrap();
        std::fs::write(dir.join("agent-bb.jsonl"), format!("{first}\n")).unwrap();
        let found = own_log(&main, "sess-1", "toolu_s1", None);
        let by_id = own_log(&main, "sess-1", "toolu_s2", Some("bb"));
        let none = own_log(&main, "sess-1", "toolu_s2", Some("cc"));
        let mut r = Reading {
            log: found.clone().unwrap(),
            sidechain: true,
            ..Reading::default()
        };
        r.catch_up();
        std::fs::remove_dir_all(&root).unwrap();
        assert_eq!(found, Some(dir.join("agent-af00a1.jsonl")), "by its meta");
        assert_eq!(by_id, Some(dir.join("agent-bb.jsonl")), "by its agent id");
        assert_eq!(none, None);
        assert_eq!(
            r.entries.iter().map(|e| e.kind).collect::<Vec<_>>(),
            ["you", "claude"],
            "its own lines, sidechain and all"
        );
    }

    #[test]
    fn a_failed_task_call_gives_back_nothing() {
        let call = r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"c1","name":"TaskCreate","input":{"subject":"A"}}]}}"#;
        let failed = r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"c1","is_error":true,"content":"Task #1 created successfully: A"}]},"toolUseResult":{"task":{"id":"1"}}}"#;
        let r = read(&[PROMPT, call, failed]);
        assert_eq!(r.entries[1].steps[0].output, None);
        assert_eq!(task_output("TaskCreate", None, "Task #7 failed"), None);
        assert_eq!(
            task_output("TaskCreate", None, "  Task #a-7 created"),
            Some(serde_json::json!({"id":"a-7"}))
        );
        assert_eq!(task_output("Read", None, "Task #1 created"), None);
    }

    #[test]
    fn thinking_with_no_times_still_shows() {
        let think = r#"{"type":"assistant","message":{"content":[{"type":"thinking","thinking":"hmm"},{"type":"text","text":"Done."}]}}"#;
        let r = read(&[PROMPT, think]);
        assert_eq!(
            r.entries[1].thought,
            Some(Thought {
                text: "hmm".into(),
                secs: None
            })
        );
    }

    #[test]
    fn an_edit_reads_its_patch_with_line_numbers() {
        let call = r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"e1","name":"Edit","input":{"file_path":"/r/a.ts","old_string":"b","new_string":"B"}}]}}"#;
        let result = r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"e1","content":"ok"}]},"toolUseResult":{"filePath":"/r/a.ts","structuredPatch":[{"oldStart":11,"oldLines":3,"newStart":11,"newLines":3,"lines":[" a","-b","+B","\\ No newline at end of file"]}]}}"#;
        let r = read(&[PROMPT, call]);
        assert_eq!(
            r.entries[1].steps[0].detail.as_deref(),
            Some("- b\n+ B"),
            "from the call while it runs"
        );
        let r = read(&[PROMPT, call, result]);
        assert_eq!(
            r.entries[1].steps[0].detail.as_deref(),
            Some("@@ -11,3 +11,3 @@\n  a\n- b\n+ B")
        );
    }

    #[test]
    fn a_new_file_reads_as_added_from_its_first_line() {
        let call = r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"w1","name":"Write","input":{"file_path":"/r/n.ts","content":"x\ny"}}]}}"#;
        let result = r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"w1","content":"ok"}]},"toolUseResult":{"type":"create","filePath":"/r/n.ts","content":"x\ny","structuredPatch":[]}}"#;
        let r = read(&[PROMPT, call, result]);
        assert_eq!(
            r.entries[1].steps[0].detail.as_deref(),
            Some("@@ -0,0 +1,2 @@\n+ x\n+ y")
        );
    }

    #[test]
    fn a_patch_is_left_alone_when_the_line_has_two_results() {
        let calls = r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"e1","name":"Edit","input":{"file_path":"/r/a.ts","old_string":"b","new_string":"B"}},{"type":"tool_use","id":"e2","name":"Edit","input":{"file_path":"/r/c.ts","old_string":"d","new_string":"D"}}]}}"#;
        let results = r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"e1","content":"ok"},{"type":"tool_result","tool_use_id":"e2","content":"ok"}]},"toolUseResult":{"structuredPatch":[{"oldStart":1,"oldLines":1,"newStart":1,"newLines":1,"lines":["-d","+D"]}]}}"#;
        let r = read(&[PROMPT, calls, results]);
        assert_eq!(r.entries[1].steps[0].detail.as_deref(), Some("- b\n+ B"));
        assert_eq!(r.entries[1].steps[1].detail.as_deref(), Some("- d\n+ D"));
    }

    #[test]
    fn a_long_change_is_clipped_and_says_how_much() {
        let body = (0..MAX_PATCH_LINES + 5)
            .map(|i| format!("line {i}"))
            .collect::<Vec<_>>()
            .join("\\n");
        let call = format!(
            r#"{{"type":"assistant","message":{{"content":[{{"type":"tool_use","id":"w","name":"Write","input":{{"file_path":"/r/big.ts","content":"{body}"}}}}]}}}}"#
        );
        let r = read(&[PROMPT, &call]);
        let detail = r.entries[1].steps[0].detail.clone().unwrap();
        assert_eq!(detail.lines().count(), MAX_PATCH_LINES + 1);
        assert!(detail.ends_with("… 5 more lines"));
    }

    #[test]
    fn a_failure_without_an_exit_line_keeps_all_it_printed() {
        let call = r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"x","name":"Bash","input":{"command":"sleep 900"}}]}}"#;
        let result = r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"x","is_error":true,"content":"Command timed out after 2m"}]}}"#;
        let r = read(&[PROMPT, call, result]);
        let step = &r.entries[1].steps[0];
        assert_eq!(
            (step.exit, step.detail.as_deref()),
            (None, Some("Command timed out after 2m"))
        );
        assert_eq!(
            (step.start_ms, step.end_ms),
            (None, None),
            "no timestamps logged"
        );
        assert_eq!(
            exit_code("Error: Exit code 127\nnope: not found"),
            Some((127, "nope: not found"))
        );
        assert_eq!(exit_code("Exit code 1"), Some((1, "")));
        assert_eq!(exit_code("exit code 1"), None);
    }

    #[test]
    fn an_artifact_step_says_what_it_did() {
        let call = |input: &str| {
            format!(
                r#"{{"type":"assistant","message":{{"content":[{{"type":"tool_use","id":"a","name":"Artifact","input":{input}}}]}}}}"#
            )
        };
        let r = read(&[
            PROMPT,
            &call(r#"{"action":"delete","url":"https://claude.ai/artifact/x"}"#),
            &call(r#"{"file_path":"/tmp/dash.html"}"#),
            &call(r#"{"action":"list"}"#),
            &call(r#"{"action":"delete","url":"https://claude.ai/artifact/x","path":"ab"}"#),
            &call(
                r#"{"url":"https://claude.ai/artifact/x","file_path":"/tmp/a.png","asset":true}"#,
            ),
        ]);
        let targets: Vec<_> = r.entries[1]
            .steps
            .iter()
            .map(|s| s.target.as_str())
            .collect();
        assert_eq!(
            targets,
            [
                "delete https://claude.ai/artifact/x",
                "publish /tmp/dash.html",
                "list",
                "delete-asset https://claude.ai/artifact/x",
                "upload https://claude.ai/artifact/x",
            ]
        );
    }

    #[test]
    fn harness_messages_and_subagents_are_left_out() {
        let r = read(&[
            PROMPT,
            r#"{"type":"user","message":{"content":"<task-notification>x</task-notification>"}}"#,
            r#"{"type":"assistant","isSidechain":true,"message":{"content":[{"type":"text","text":"sub"}]}}"#,
            r#"{"type":"user","message":{"content":[{"type":"text","text":"[Request interrupted by user]"}]}}"#,
        ]);
        let kinds: Vec<_> = r.entries.iter().map(|e| e.kind).collect();
        assert_eq!(kinds, ["you", "stopped"]);
    }

    #[test]
    fn a_command_you_ran_reads_as_a_step_with_its_output() {
        let r = read(&[
            PROMPT,
            r#"{"type":"user","message":{"content":"<local-command-caveat>Run directly.</local-command-caveat>"}}"#,
            r#"{"type":"user","message":{"content":"<bash-input> npm test && echo ok</bash-input>"}}"#,
            r#"{"type":"user","message":{"content":"<bash-stdout>12 passed</bash-stdout><bash-stderr></bash-stderr>"}}"#,
            r#"{"type":"user","message":{"content":"<bash-input>false</bash-input>"}}"#,
            r#"{"type":"user","message":{"content":"<bash-stdout></bash-stdout><bash-stderr>Error: no</bash-stderr>"}}"#,
        ]);
        let kinds: Vec<_> = r.entries.iter().map(|e| e.kind).collect();
        assert_eq!(kinds, ["you", "steps", "steps"]);
        let ran = &r.entries[1].steps[0];
        assert_eq!(
            (ran.tool.as_str(), ran.target.as_str()),
            ("Bash", "npm test && echo ok")
        );
        assert_eq!(
            (ran.ok, ran.detail.as_deref()),
            (Some(true), Some("12 passed"))
        );
        let bad = &r.entries[2].steps[0];
        assert_eq!(
            (bad.ok, bad.detail.as_deref()),
            (Some(false), Some("Error: no"))
        );
    }

    #[test]
    fn what_a_command_printed_reads_unescaped() {
        let r = read(&[
            r#"{"type":"user","message":{"content":"<bash-input>a && b</bash-input>"}}"#,
            r#"{"type":"user","message":{"content":"<bash-stdout>==&gt; Updating &lt;main&gt;\na &amp;&amp; b, &quot;x&quot; &#39;y&#39; &apos;z&apos;\nliteral &amp;lt;</bash-stdout><bash-stderr></bash-stderr>"}}"#,
            r#"{"type":"user","message":{"content":"<bash-input>false</bash-input>"}}"#,
            r#"{"type":"user","message":{"content":"<bash-stdout></bash-stdout><bash-stderr>x: no such file &lt;y&gt; &amp; more</bash-stderr>"}}"#,
        ]);
        assert_eq!(r.entries[0].steps[0].target, "a && b");
        assert_eq!(
            r.entries[0].steps[0].detail.as_deref(),
            Some("==> Updating <main>\na && b, \"x\" 'y' 'z'\nliteral &lt;")
        );
        assert_eq!(
            (
                r.entries[1].steps[0].ok,
                r.entries[1].steps[0].detail.as_deref()
            ),
            (Some(false), Some("x: no such file <y> & more"))
        );
    }

    #[test]
    fn the_cwd_notice_is_not_a_failure_and_keeps_the_output() {
        let r = read(&[
            r#"{"type":"user","message":{"content":"<bash-input>cd /tmp && ls</bash-input>"}}"#,
            r#"{"type":"user","message":{"content":"<bash-stdout>a.txt\nb.txt</bash-stdout><bash-stderr>Shell cwd was reset to /Users/me/repo</bash-stderr>"}}"#,
            r#"{"type":"user","message":{"content":"<bash-input>cd /tmp</bash-input>"}}"#,
            r#"{"type":"user","message":{"content":"<bash-stdout></bash-stdout><bash-stderr>Shell cwd was reset to /Users/me/repo</bash-stderr>"}}"#,
            r#"{"type":"user","message":{"content":"<bash-input>cd /tmp && nope</bash-input>"}}"#,
            r#"{"type":"user","message":{"content":"<bash-stdout></bash-stdout><bash-stderr>nope: not found\nShell cwd was reset to /Users/me/repo</bash-stderr>"}}"#,
        ]);
        let step = |i: usize| {
            let s = &r.entries[i].steps[0];
            (s.ok, s.detail.as_deref())
        };
        assert_eq!(step(0), (Some(true), Some("a.txt\nb.txt")));
        assert_eq!(step(1), (Some(true), None));
        assert_eq!(step(2), (Some(false), Some("nope: not found")));
    }

    #[test]
    fn both_streams_show_when_a_command_prints_to_both() {
        let r = read(&[
            r#"{"type":"user","message":{"content":"<bash-input>make</bash-input>"}}"#,
            r#"{"type":"user","message":{"content":"<bash-stdout>built a</bash-stdout><bash-stderr>make: no b</bash-stderr>"}}"#,
        ]);
        let step = &r.entries[0].steps[0];
        assert_eq!(
            (step.ok, step.detail.as_deref()),
            (Some(false), Some("built a\nmake: no b"))
        );
    }

    #[test]
    fn a_prompt_mentioning_the_bash_tags_stays_in_the_thread() {
        let tool = r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"ls"}}]}}"#;
        let done = r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t1","content":"ok"}]}}"#;
        let input = r#"{"type":"user","message":{"content":"Why does <bash-input>ls</bash-input> show up?"}}"#;
        let output = r#"{"type":"user","message":{"content":"The log has <bash-stdout>hi</bash-stdout><bash-stderr>boom</bash-stderr> in it"}}"#;
        let r = read(&[PROMPT, tool, done, input, output]);
        let kinds: Vec<_> = r.entries.iter().map(|e| e.kind).collect();
        assert_eq!(kinds, ["you", "steps", "you", "you"]);
        assert!(r.entries[2].text.contains("<bash-input>ls</bash-input>"));
        assert!(r.entries[3].text.contains("<bash-stdout>hi</bash-stdout>"));
        let step = &r.entries[1].steps[0];
        assert_eq!((step.ok, step.detail.as_deref()), (Some(true), None));
    }

    #[test]
    fn output_only_lands_on_the_command_it_belongs_to() {
        let tool = r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"ls"}}]}}"#;
        let done = r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t1","content":"ok"}]}}"#;
        let output = r#"{"type":"user","message":{"content":"<bash-stdout>hi</bash-stdout><bash-stderr>boom</bash-stderr>"}}"#;
        let r = read(&[PROMPT, tool, done, output]);
        let kinds: Vec<_> = r.entries.iter().map(|e| e.kind).collect();
        assert_eq!(kinds, ["you", "steps"]);
        let step = &r.entries[1].steps[0];
        assert_eq!((step.ok, step.detail.as_deref()), (Some(true), None));
    }

    #[test]
    fn a_command_moved_to_the_background_is_left_unfinished() {
        let r = read(&[
            r#"{"type":"user","message":{"content":"<bash-input>deploy</bash-input>"}}"#,
            r#"{"type":"user","message":{"content":"<bash-stdout>Command did not complete within its 120s timeout and was moved to the background (ID: b1).</bash-stdout><bash-stderr></bash-stderr>"}}"#,
        ]);
        let step = &r.entries[0].steps[0];
        assert_eq!(step.ok, None);
        assert!(step
            .detail
            .as_deref()
            .is_some_and(|d| d.contains("background")));
    }

    #[test]
    fn a_pasted_message_shows_without_its_wrapper() {
        let r = read(&[
            r#"{"type":"user","message":{"content":"\n\n<pasted_content id=\"3aef\">\nRegister client\n</pasted_content id=\"3aef\">\n"}}"#,
        ]);
        assert_eq!(r.entries[0].kind, "you");
        assert_eq!(r.entries[0].text, "Register client");
    }

    #[test]
    fn a_long_thread_keeps_its_latest_entries_and_numbers() {
        let mut r = Reading::default();
        for i in 0..MAX_ENTRIES + 3 {
            r.read_line(&format!(
                r#"{{"type":"user","message":{{"content":"prompt {i}"}}}}"#
            ));
        }
        assert_eq!(r.entries.len(), MAX_ENTRIES);
        assert_eq!(r.dropped, 3);
        assert_eq!(r.entries[0].n, 3);
        assert_eq!(r.entries[0].text, "prompt 3");
    }

    #[test]
    fn a_codex_thread_reads_as_a_conversation() {
        let item = |item: &str| {
            format!(
                r#"{{"timestamp":"2026-10-14T01:00:00Z","type":"event_msg","payload":{{"type":"item_completed","item":{item}}}}}"#
            )
        };
        let mut r = Reading {
            codex: true,
            ..Reading::default()
        };
        for raw in [
            item(r#"{"type":"UserMessage","content":[{"type":"text","text":"fix the build"}]}"#),
            item(r#"{"type":"AgentMessage","content":[{"type":"Text","text":"Looking."}]}"#),
            item(
                r#"{"type":"CommandExecution","id":"e1","command":["zsh","-lc","npm test"],"parsed_cmd":[],"status":"completed","exit_code":0}"#,
            ),
            item(r#"{"type":"FileChange","id":"f1","changes":{"/r/a.ts":{"type":"update"}}}"#),
            item(r#"{"type":"AgentMessage","content":[{"type":"Text","text":"Fixed it."}]}"#),
        ] {
            for l in codex_log::as_claude(&raw) {
                r.read_line(&l);
            }
        }
        let kinds: Vec<_> = r.entries.iter().map(|e| e.kind).collect();
        assert_eq!(kinds, ["you", "claude", "steps", "claude"]);
        assert_eq!(
            r.entries[2].steps.len(),
            2,
            "the command and the edit share one entry"
        );
        assert!(r.entries[2].steps.iter().all(|s| s.ok == Some(true)));
    }

    /// Whether what you said reads as a fixture's `expect` wants: `you`, every
    /// message in order, or `youContains`, words some message holds.
    fn says(expect: &serde_json::Value, you: &[&str]) -> bool {
        if let Some(want) = expect.get("you").and_then(|v| v.as_array()) {
            return want
                .iter()
                .map(|w| w.as_str())
                .eq(you.iter().map(|y| Some(*y)));
        }
        let parts = expect["youContains"]
            .as_array()
            .expect("you or youContains");
        parts.iter().all(|p| {
            you.iter()
                .any(|y| y.contains(p.as_str().unwrap_or("\u{0}")))
        })
    }

    /// Marked moments whose bug was in reading the log, replayed from
    /// tests/fixtures/moments (its README says how to add one). A fixture
    /// with `todo` is a bug still live: it has to keep failing until fixed.
    #[test]
    fn marked_moments_read_as_they_should() {
        let dir =
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/moments");
        let mut ran = 0;
        for file in std::fs::read_dir(&dir).expect("the fixtures folder") {
            let path = file.unwrap().path();
            if path.extension().and_then(|e| e.to_str()) != Some("json") {
                continue;
            }
            let fx: serde_json::Value =
                serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
            let todo = fx.get("todo").is_some();
            let checks = fx["checks"].as_array().expect("checks");
            for c in checks.iter().filter(|c| c["reads"] == "transcript") {
                let lines: Vec<String> = c["input"]["log"]
                    .as_array()
                    .expect("a log")
                    .iter()
                    .map(|l| l.to_string())
                    .collect();
                let r = read(&lines.iter().map(String::as_str).collect::<Vec<_>>());
                let you: Vec<&str> = r
                    .entries
                    .iter()
                    .filter(|e| e.kind == "you")
                    .map(|e| e.text.as_str())
                    .collect();
                let fixed = says(&c["expect"], &you);
                assert!(
                    fixed != todo,
                    "{}: you said {you:?}{}",
                    path.display(),
                    if todo {
                        ", so it's fixed: take \"todo\" out of the fixture"
                    } else {
                        ""
                    }
                );
                ran += 1;
            }
        }
        assert!(ran > 0, "no transcript fixtures in {}", dir.display());
    }
}
