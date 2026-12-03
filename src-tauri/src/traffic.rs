//! The traffic log (S39): one line per ask, answer, update and handoff
//! between agents, so the map can draw who's talking to whom. It's
//! `traffic.log` beside `scopes.json` (`scope_guard::guard_dir()`), one JSON
//! object per line: `{at, from, to, kind, text}`. The scope guard writes the
//! asks, sends and spawns it lets through; the app writes its lead lines and
//! handoffs through `traffic_write`. Nothing in it is sent anywhere.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// The log's file name, in the guard's folder.
pub const LOG: &str = "traffic.log";
/// Past this many lines, the next write trims the log…
const MOST: usize = 4000;
/// …to its last this many.
const KEEP: usize = 2000;
/// A line's text is cut to this many characters.
const TEXT: usize = 200;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Ask,
    Answer,
    Send,
    Spawn,
    Update,
    Handoff,
}

/// One line of the log.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Entry {
    /// RFC 3339, in UTC.
    pub at: String,
    /// Agent ids (or a name the guard couldn't place).
    pub from: String,
    pub to: String,
    pub kind: Kind,
    pub text: String,
}

/// Words that start a secret: OpenAI/Anthropic keys, GitHub tokens, Slack
/// tokens.
const SECRETS: &[&str] = &["sk-", "ghp_", "gho_", "github_pat_", "xox"];

/// Where a word that looks like a token starts, if one does: one of
/// SECRETS at the start of a word, with more to it.
fn secret_at(text: &str) -> Option<usize> {
    let starts_word = |i: usize| {
        text[..i]
            .chars()
            .next_back()
            .is_none_or(|c| !(c.is_alphanumeric() || c == '-' || c == '_'))
    };
    SECRETS
        .iter()
        .flat_map(|s| {
            text.match_indices(s)
                .map(move |(i, _)| (i, s.len()))
                .collect::<Vec<_>>()
        })
        .filter(|&(i, len)| {
            starts_word(i)
                && text[i + len..]
                    .chars()
                    .next()
                    .is_some_and(|c| c.is_alphanumeric() || c == '-' || c == '_')
        })
        .map(|(i, _)| i)
        .min()
}

/// A message as the log keeps it: everything from a token-looking word on
/// dropped, on one line, at most 200 characters.
pub fn clean(text: &str) -> String {
    let safe = secret_at(text).map_or(text, |i| &text[..i]);
    safe.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(TEXT)
        .collect()
}

/// One entry as its JSON line, with its text cleaned.
pub fn line(at: String, from: &str, to: &str, kind: Kind, text: &str) -> String {
    serde_json::to_string(&Entry {
        at,
        from: from.to_string(),
        to: to.to_string(),
        kind,
        text: clean(text),
    })
    .unwrap_or_default()
}

/// Add a line to the log at `path`, trimming it to its last 2000 lines once
/// it's past 4000.
pub fn append(path: &Path, line: &str) -> std::io::Result<()> {
    crate::scope_guard::append_line(path, line)?;
    trim(path)
}

fn trim(path: &Path) -> std::io::Result<()> {
    let text = std::fs::read_to_string(path)?;
    let lines: Vec<&str> = text.lines().collect();
    if lines.len() <= MOST {
        return Ok(());
    }
    let kept = lines[lines.len() - KEEP..].join("\n") + "\n";
    // Written beside it and renamed over it, so a reader never sees half.
    let tmp = path.with_extension("log.tmp");
    std::fs::write(&tmp, kept)?;
    std::fs::rename(&tmp, path)
}

/// The log's last `limit` lines, oldest first; none when there's no log.
pub fn last_lines(path: &Path, limit: usize) -> Vec<String> {
    let Ok(text) = std::fs::read_to_string(path) else {
        return vec![];
    };
    let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    lines[lines.len().saturating_sub(limit)..]
        .iter()
        .map(|l| l.to_string())
        .collect()
}

fn log_path() -> PathBuf {
    crate::scope_guard::guard_dir().join(LOG)
}

fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

/// The log's last `limit` lines, for the app (parseTraffic() reads them).
#[tauri::command]
pub fn traffic_read(limit: usize) -> Vec<String> {
    last_lines(&log_path(), limit)
}

/// One line from the app: a lead line, a top-lead hand-down or a handoff.
#[tauri::command]
pub fn traffic_write(from: String, to: String, kind: Kind, text: String) -> Result<(), String> {
    let at = crate::scope_guard::rfc3339(now());
    append(&log_path(), &line(at, &from, &to, kind, &text)).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A fresh folder for one test.
    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("obs-traffic-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_log_past_4000_lines_is_trimmed_to_its_last_2000_on_the_next_write() {
        let dir = temp("trim");
        let path = dir.join(LOG);
        let old: String = (0..4000).map(|i| format!("{{\"n\":{i}}}\n")).collect();
        std::fs::write(&path, old).unwrap();
        // At 4000 it's left alone…
        trim(&path).unwrap();
        assert_eq!(
            std::fs::read_to_string(&path).unwrap().lines().count(),
            4000
        );
        // …and the write that takes it past trims it.
        append(&path, "{\"n\":4000}").unwrap();
        let text = std::fs::read_to_string(&path).unwrap();
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(lines.len(), 2000);
        assert_eq!(lines[0], "{\"n\":2001}");
        assert_eq!(lines[1999], "{\"n\":4000}");
        assert!(text.ends_with('\n'));
        // The next write appends as usual.
        append(&path, "{\"n\":4001}").unwrap();
        assert_eq!(
            std::fs::read_to_string(&path).unwrap().lines().count(),
            2001
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_text_holding_a_token_stops_before_it() {
        assert_eq!(clean("Use ghp_abc123def to push, then tell me"), "Use");
        assert_eq!(clean("key: sk-ant-api03-xyz"), "key:");
        assert_eq!(clean("slack xoxb-1234 token"), "slack");
        assert_eq!(clean("first line\nghp_abc\nmore"), "first line");
        // Words that only contain the letters are kept.
        assert_eq!(
            clean("a risk-free ask-lead run, sk- alone"),
            "a risk-free ask-lead run, sk- alone"
        );
    }

    #[test]
    fn text_is_one_line_and_at_most_200_characters() {
        let long = "word ".repeat(100);
        let t = clean(&format!("  two\n lines {long}"));
        assert!(t.starts_with("two lines word"));
        assert_eq!(t.chars().count(), 200);
    }

    #[test]
    fn entries_are_one_json_object_per_line() {
        let l = line(
            "2026-11-28T09:05:00Z".into(),
            "a1",
            "lead-1",
            Kind::Update,
            "finished:\nFix login",
        );
        assert!(!l.contains('\n'));
        let e: Entry = serde_json::from_str(&l).unwrap();
        assert_eq!(
            e,
            Entry {
                at: "2026-11-28T09:05:00Z".into(),
                from: "a1".into(),
                to: "lead-1".into(),
                kind: Kind::Update,
                text: "finished: Fix login".into(),
            }
        );
    }

    #[test]
    fn reading_returns_the_last_lines_oldest_first() {
        let dir = temp("read");
        let path = dir.join(LOG);
        assert!(last_lines(&path, 5).is_empty());
        for i in 0..10 {
            append(&path, &format!("{i}")).unwrap();
        }
        assert_eq!(last_lines(&path, 3), vec!["7", "8", "9"]);
        assert_eq!(last_lines(&path, 50).len(), 10);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
