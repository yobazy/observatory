//! What a finished thread last said, and whether that still wants an answer.
//! Read from its own log on this machine. The one mistake to avoid is closing
//! a thread you still have to answer, so anything unclear counts as a
//! question: only a reply plainly past asking, or waiting for nothing but its
//! own pull request to merge, lets it go.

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

// --- whether it asks something -------------------------------------------

/// Ways of asking without a question mark.
const ASKING: &[&str] = &[
    "let me know",
    "tell me",
    "say the word",
    "say so",
    "your call",
    "your decision",
    "your choice",
    "up to you",
    "waiting on you",
    "waiting for you",
    "waits on you",
    "waits for you",
    "need you to",
    "needs you to",
    "need your",
    "needs your",
    "please confirm",
    "please check",
    "please try",
    "want me to",
    "if you want",
    "if you'd like",
    "if you like",
    "if you prefer",
    "which one",
    "pick one",
    "reply with",
    "once you",
    "when you've",
    "before i ",
    // Not a question, but as plain a wish that it stays.
    "keep this worktree",
    "keep the worktree",
    "from this worktree",
];

/// All the words a line that only waits for a merge is made of.
const MERGE_WORDS: &[&str] = &[
    "a",
    "agent",
    "all",
    "an",
    "and",
    "approval",
    "approve",
    "approves",
    "are",
    "auto",
    "automatically",
    "be",
    "before",
    "being",
    "branch",
    "by",
    "call",
    "check",
    "checks",
    "ci",
    "close",
    "don't",
    "else",
    "for",
    "from",
    "github",
    "github's",
    "goes",
    "going",
    "green",
    "has",
    "have",
    "here",
    "in",
    "into",
    "is",
    "it",
    "it's",
    "its",
    "itself",
    "just",
    "keep",
    "land",
    "landing",
    "lands",
    "lead",
    "lead's",
    "main",
    "merge",
    "merged",
    "merger",
    "merges",
    "merging",
    "my",
    "needs",
    "nothing",
    "now",
    "of",
    "on",
    "once",
    "only",
    "open",
    "own",
    "pass",
    "passes",
    "passing",
    "pc",
    "pc's",
    "pending",
    "pr",
    "pull",
    "ready",
    "request",
    "review",
    "reviewed",
    "reviewer",
    "reviewer's",
    "reviewing",
    "reviews",
    "running",
    "runs",
    "still",
    "that",
    "the",
    "this",
    "to",
    "until",
    "wait",
    "waiting",
    "waits",
    "was",
    "when",
    "while",
    "will",
    "with",
    "you",
    "your",
];

/// Where a pull request's own name ends: "#449 lead desk **is** in review".
const LINKS: &[&str] = &[
    "is", "waits", "waiting", "to", "merges", "in", "has", "needs",
];
/// Words that ask for something, so they're never part of a name.
const NOT_NAMES: &[&str] = &[
    "you", "your", "need", "needs", "pick", "choose", "decide", "decision", "sign", "try", "test",
    "check", "confirm", "answer", "say", "tell", "run", "approve", "after", "then", "before",
    "failed", "failing", "blocked", "broken", "key", "password", "login", "not", "but", "and",
];

fn words(s: &str) -> Vec<String> {
    s.to_lowercase()
        .replace('’', "'")
        .split(|c: char| !(c.is_alphanumeric() || c == '#' || c == '\''))
        .map(|w| w.trim_matches('\'').to_string())
        .filter(|w| !w.is_empty())
        .collect()
}

/// Whether `s` waits for nothing but one of `merged` to merge, or for the
/// review and checks before that. Every word has to be about it: one it
/// doesn't know means it says something else too.
fn only_merge(s: &str, merged: &[u64]) -> bool {
    let all = words(s);
    let yours = all.iter().any(|w| w == "you" || w == "your");
    let mut about = false;
    let mut i = 0;
    while i < all.len() {
        let w = &all[i];
        i += 1;
        // A list item's own number.
        if i == 1 && w.chars().all(|c| c.is_ascii_digit()) {
            continue;
        }
        if let Some(n) = w.strip_prefix('#') {
            if !n.parse().is_ok_and(|n| merged.contains(&n)) {
                return false;
            }
            about = true;
            let name = all[i..].iter().take(9);
            if let Some(end) = name.clone().position(|w| LINKS.contains(&w.as_str())) {
                if !name
                    .take(end)
                    .any(|w| NOT_NAMES.contains(&w.as_str()) || w.starts_with('#'))
                {
                    i += end;
                }
            }
            continue;
        }
        if !MERGE_WORDS.contains(&w.as_str()) {
            return false;
        }
        about |= w.starts_with("merg") || w.starts_with("land");
        about |= !yours && (w.starts_with("review") || w.starts_with("check") || w == "ci");
    }
    about
}

/// "Nothing.", "- None", "Nothing for you": there's nothing to do.
fn says_nothing(s: &str) -> bool {
    let w = words(s);
    match w.first().map(String::as_str) {
        None => true,
        Some("nothing" | "none" | "n") => {
            w.len() <= 4
                && !w
                    .iter()
                    .any(|w| ["but", "unless", "except", "until"].contains(&w.as_str()))
        }
        _ => false,
    }
}

/// A line without its list mark, quote mark and emphasis.
fn plain(line: &str) -> String {
    line.trim()
        .trim_start_matches(['-', '*', '•', '>', '#', ' '])
        .replace("**", "")
        .replace("__", "")
        .trim()
        .to_string()
}

/// The lines outside code fences.
fn prose(reply: &str) -> Vec<&str> {
    let mut fenced = false;
    reply
        .lines()
        .filter(|l| {
            let t = l.trim_start();
            if t.starts_with("```") || t.starts_with("~~~") {
                fenced = !fenced;
                return false;
            }
            !fenced
        })
        .collect()
}

/// "2. Ship today?  A today · B Monday": lettered choices, on one line or a
/// line each.
fn lettered(lines: &[&str]) -> bool {
    let starts = |s: &str, l: char| {
        let s = s.trim_start_matches(['-', '*', '•', '(', ' ', '_', '`']);
        let mut c = s.chars();
        c.next() == Some(l) && c.next().is_some_and(|c| " .):*—–-`".contains(c))
    };
    let has = |line: &str, l: char| {
        starts(line, l)
            || line
                .char_indices()
                .filter(|(_, c)| " ·*(/,;|".contains(*c))
                .any(|(i, c)| starts(&line[i + c.len_utf8()..], l))
    };
    (0..lines.len()).any(|i| {
        has(lines[i], 'A')
            && lines[i..lines.len().min(i + 6)]
                .iter()
                .any(|l| has(l, 'B'))
            // An "A" alone is an article: the pair has to look like choices.
            && (lines[i].contains('·') || starts(lines[i], 'A') || lines[i].contains("(A"))
    })
}

/// A question mark that ends something, past any inline code and links.
fn question_mark(line: &str) -> bool {
    let outside: String = line.split('`').step_by(2).collect::<Vec<_>>().join(" ");
    outside
        .split_whitespace()
        .filter(|w| !w.contains("://"))
        .any(|w| {
            w.trim_end_matches(|c: char| !c.is_alphanumeric() && c != '?')
                .ends_with('?')
        })
}

/// Its report line, as workerReport.ts reads it: the outcome, and the rest.
fn report(line: &str) -> Option<(String, String)> {
    let line = plain(&line.replace('`', ""));
    let rest = line.strip_prefix("DONE ")?;
    let (outcome, rest) = rest.split_once(':')?;
    Some((outcome.trim().to_lowercase(), rest.to_string()))
}

/// What the reply still wants from you, or none. `merged`: the pull requests
/// that landed what's checked out.
pub fn open_question(w: &Word, merged: &[u64]) -> Option<String> {
    let lines = prose(&w.reply);
    if w.reply
        .lines()
        .any(|l| plain(&l.replace('`', "")).starts_with("ASK LEAD"))
    {
        return Some("asked its lead something".into());
    }
    let mut asked = false;
    let mut needs = false;
    let mut said = Vec::new();
    for raw in &lines {
        if let Some((outcome, rest)) = report(raw) {
            let blockers = rest.split("blockers:").nth(1).unwrap_or("");
            if outcome != "done" || !(says_nothing(blockers) || only_merge(blockers, merged)) {
                return Some("reported that something blocks it".into());
            }
            continue;
        }
        let line = plain(raw);
        let verdict = line.contains(['🟠', '🔴', '🟡']);
        // Each part of a status line stands alone: "✅ done · 🟠 waiting on you".
        for part in line.split('·') {
            if let Some((_, rest)) = part.split_once(['🟠', '🔴', '🟡']) {
                let rest = rest.trim_start_matches('\u{fe0f}');
                if !only_merge(rest, merged) {
                    return Some("said it isn't finished with".into());
                }
                needs = false;
            }
        }
        let lower = line.to_lowercase();
        if let Some(at) = lower.find("needs you").filter(|at| *at < 4) {
            let rest = lower[at + "needs you".len()..].trim_start_matches([':', '.', ' ']);
            // "Needs you: nothing" is all there is to it.
            needs = rest.is_empty();
            asked |= !(says_nothing(rest) || only_merge(rest, merged));
            continue;
        }
        if needs && !verdict {
            // The section ends at the next heading or the verdict.
            let heading = raw.trim_start().starts_with('#')
                || raw.trim().starts_with("**") && raw.trim().ends_with("**");
            if heading || line.contains('✅') || !line.is_empty() && says_nothing(&line) {
                needs = false;
            } else if !(says_nothing(&line) || only_merge(&line, merged)) {
                asked = true;
            }
        }
        said.push(*raw);
    }
    if asked {
        return Some("needs something from you".into());
    }
    if lettered(&said) {
        return Some("asked you to choose".into());
    }
    let asks = |raw: &&str| {
        let lower = raw.to_lowercase().replace('’', "'");
        question_mark(raw)
            || ASKING.iter().any(|a| lower.contains(a)) && !only_merge(&plain(raw), merged)
    };
    if said.iter().any(asks) {
        return Some("asked you something".into());
    }
    // One that says it's safe to close has moved past what was asked before.
    if lines.iter().any(|l| safe(l)) {
        return None;
    }
    let since = w
        .earlier
        .iter()
        .rposition(|(r, _)| r.lines().any(safe))
        .map_or(0, |i| i + 1);
    w.earlier[since..]
        .iter()
        .any(|(r, next)| lettered(&prose(r)) && !answers(next))
        .then(|| "asked you to choose earlier, and you haven't".into())
}

fn safe(line: &str) -> bool {
    line.contains("Safe to close") && line.contains('✅')
}

/// "2 A", "1a, 3 B", or a letter alone.
fn answers(said: &str) -> bool {
    let w = words(said);
    let letter = |w: &str| w.len() == 1 && w.chars().all(|c| c.is_ascii_alphabetic());
    let number = |w: &str| !w.is_empty() && w.len() < 3 && w.chars().all(|c| c.is_ascii_digit());
    w.len() == 1 && letter(&w[0])
        || w.windows(2).any(|p| number(&p[0]) && letter(&p[1]))
        || w.iter().any(|w| {
            w.is_ascii()
                && w.len() < 4
                && w.len() > 1
                && number(&w[..w.len() - 1])
                && letter(&w[w.len() - 1..])
        })
}
