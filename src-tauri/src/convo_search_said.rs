//! The reading half of `convo_search.rs`: what one log line says (a prompt
//! you typed, or a reply), the match in it with a little either side, and
//! what a log starts with.

use grep_matcher::Matcher as _;
use grep_regex::RegexMatcher;
use serde_json::Value;
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::Path;

use crate::turns::typed_prompt;
use crate::usage::parse_time;

/// Characters kept before and after a match.
pub(super) const BEFORE: usize = 48;
pub(super) const AFTER: usize = 160;
/// Characters kept of a conversation's first prompt, for Copy first prompt.
const MAX_PROMPT: usize = 8_000;
/// Lines read from a log's start looking for its first prompt.
const HEAD_LINES: usize = 400;

/// A Codex rollout's thread id and folder, from its `session_meta` line.
pub(super) fn codex_meta(path: &Path) -> (Option<String>, Option<String>) {
    let Ok(f) = File::open(path) else {
        return (None, None);
    };
    for line in BufReader::new(f).lines().take(5).map_while(Result::ok) {
        let Ok(v) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if v["type"] == "session_meta" {
            let p = &v["payload"];
            return (
                p["id"].as_str().map(str::to_string),
                p["cwd"].as_str().map(str::to_string),
            );
        }
    }
    (None, None)
}

/// What a log line says, when it's something said.
pub(super) struct Said {
    pub role: &'static str,
    pub text: String,
    pub at: i64,
    pub cwd: Option<String>,
}

fn texts(blocks: &Value, kinds: &[&str]) -> String {
    blocks
        .as_array()
        .map(|b| {
            b.iter()
                .filter(|b| kinds.contains(&b["type"].as_str().unwrap_or("")))
                .filter_map(|b| b["text"].as_str())
                .collect::<Vec<_>>()
                .join("\n")
        })
        .unwrap_or_default()
}

/// A line's prompt or reply. Tool calls and their output, thinking, and what
/// the harness adds as a user message aren't anything said.
pub(super) fn said(source: &str, v: &Value) -> Option<Said> {
    let at = v["timestamp"].as_str().and_then(parse_time).unwrap_or(0);
    let (role, text) = if source == "claude" {
        if v["isMeta"] == true || v["isCompactSummary"] == true {
            return None;
        }
        match v["type"].as_str()? {
            "user" => ("you", typed_prompt(&v["message"]["content"])?),
            "assistant" => ("agent", texts(&v["message"]["content"], &["text"])),
            _ => return None,
        }
    } else {
        let p = &v["payload"];
        match (v["type"].as_str()?, p["type"].as_str()?) {
            ("event_msg", "user_message") => ("you", typed_prompt(&p["message"])?),
            ("event_msg", "agent_message") => ("agent", p["message"].as_str()?.to_string()),
            ("event_msg", "item_completed") => match p["item"]["type"].as_str()? {
                "UserMessage" => ("you", typed_prompt(&p["item"]["content"])?),
                "AgentMessage" => ("agent", texts(&p["item"]["content"], &["text", "Text"])),
                _ => return None,
            },
            ("response_item", "message") => match p["role"].as_str()? {
                "user" => ("you", typed_prompt(&p["content"])?),
                "assistant" => ("agent", texts(&p["content"], &["output_text"])),
                _ => return None,
            },
            _ => return None,
        }
    };
    let cwd = v["cwd"].as_str().map(str::to_string);
    (!text.trim().is_empty()).then_some(Said {
        role,
        text,
        at,
        cwd,
    })
}

/// The last `max` characters of `s`, from a word's start, with "…" before
/// when cut.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.): src/renderer/src/components/right-sidebar/ai-vault/search/AiVaultSearchEvidence.tsx
pub(super) fn lead_in(s: &str, max: usize) -> String {
    let n = s.chars().count();
    if n <= max {
        return s.to_string();
    }
    // One character more, so a word that starts right at the cut is kept.
    let tail: String = s.chars().skip(n - max - 1).collect();
    // One long word (a path, a URL) is cut mid-word rather than dropped.
    let word = tail
        .find(char::is_whitespace)
        .unwrap_or_else(|| tail.chars().next().map_or(0, char::len_utf8));
    format!("…{}", tail[word..].trim_start())
}

/// The first `max` characters of `s`, to a word's end, with "…" after when cut.
fn lead_out(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        return s.to_string();
    }
    let head: String = s.chars().take(max).collect();
    let cut = head.rfind(char::is_whitespace).filter(|&i| i > max / 2);
    format!("{}…", head[..cut.unwrap_or(head.len())].trim_end())
}

fn clip(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        s.to_string()
    } else {
        format!("{}…", s.chars().take(max - 1).collect::<String>())
    }
}

/// The match in `text`, on one line, with a little either side.
pub(super) fn excerpt(text: &str, m: &RegexMatcher) -> Option<(String, String, String)> {
    let one = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let found = m.find(one.as_bytes()).ok()??;
    // Fixed strings match whole characters, so these are on boundaries.
    let (a, b) = (found.start(), found.end());
    Some((
        lead_in(&one[..a], BEFORE),
        one[a..b].to_string(),
        lead_out(&one[b..], AFTER),
    ))
}

/// The start of a log: its first typed prompt, and for Codex its thread id
/// and folder.
pub(super) struct Head {
    pub first_prompt: Option<String>,
    pub id: Option<String>,
    pub cwd: Option<String>,
}

pub(super) fn head(path: &Path, source: &'static str) -> Head {
    let mut h = Head {
        first_prompt: None,
        id: None,
        cwd: None,
    };
    let Ok(f) = File::open(path) else {
        return h;
    };
    for line in BufReader::new(f)
        .lines()
        .take(HEAD_LINES)
        .map_while(Result::ok)
    {
        // Cheap reject: only these lines can hold a prompt or the meta.
        if !(line.contains("\"user\"")
            || line.contains("user_message")
            || line.contains("UserMessage")
            || line.contains("session_meta"))
        {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if v["type"] == "session_meta" {
            h.id = v["payload"]["id"].as_str().map(str::to_string);
            h.cwd = v["payload"]["cwd"].as_str().map(str::to_string);
            continue;
        }
        if let Some(s) = said(source, &v).filter(|s| s.role == "you") {
            if h.cwd.is_none() {
                h.cwd = s.cwd;
            }
            h.first_prompt = Some(clip(&s.text, MAX_PROMPT));
            break;
        }
    }
    h
}
