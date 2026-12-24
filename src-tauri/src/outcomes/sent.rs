//! Whether a message a thread was sent is yours, or the app's or a lead's on
//! its behalf. nebula has them all as prompts. The app's own say so in their
//! first words; what a lead sent is in its record (leadActions.ts), and what
//! threads send each other in the traffic log (traffic.rs), by when it went
//! and to whom. The words are looked at here and kept nowhere.

use crate::health::rules::CONTINUE_TEXT;
use serde_json::Value;
use std::path::Path;

/// How far apart a send and its prompt may be.
const NEAR_MS: i64 = 2 * 60_000;
/// What a lead sends a thread at work waits for its turn to end.
const QUEUED_MS: i64 = 3 * 60 * 60_000;
/// The prompts nebula keeps of a thread.
const PROMPTS: usize = 10;
/// The traffic log's lines looked at, its latest.
const RECENT: usize = 1_000;
/// How the app, nebula and a lead begin what they send themselves: the check
/// before done (review.ts), a lead's answer (workerReport.ts), a check-in
/// (checkin.ts), a thread cut off (deskLeft.ts), Catch me up (replycard.ts)
/// and Continue after an interruption (LimitCard.tsx).
const OURS: [&str; 10] = [
    "[observatory]",
    "[nebula]",
    "[question from session",
    "A read-only review of your changes found ",
    "Your lead answers: ",
    "Automatic check-in from Observatory",
    "You were cut off mid-work: ",
    "Catch me up: ",
    "Give me a read-only daily briefing across projects",
    "Continue. First check whether your last step finished.",
];

/// What something other than you sent a thread.
struct Send {
    to: String,
    at: i64,
    /// How it begins, when that's known.
    text: Option<String>,
}

/// Messages known to have been sent to a thread by something other than you.
#[derive(Default)]
pub struct Sends(Vec<Send>);

fn ms(v: &Value) -> Option<i64> {
    match v {
        Value::String(s) => crate::health::context::parse_ms(s),
        _ => v.as_i64().or_else(|| v.as_f64().map(|f| f as i64)),
    }
}

/// A command to its CLI: "/model opus", "!ls". A path isn't one, as a file
/// put in an empty reply box is first in it.
pub(super) fn command(text: &str) -> bool {
    let word = text.split_whitespace().next().unwrap_or_default();
    let name = word.strip_prefix('/');
    word.starts_with('!')
        || name.is_some_and(|n| {
            let part = |c: char| c.is_alphanumeric() || matches!(c, '_' | '-' | ':');
            !n.is_empty() && n.chars().all(part)
        })
}

/// Whether its words say it isn't yours. The bare "continue" a limit's card
/// sends says nothing about its work.
pub(crate) fn sent_for_you(text: &str) -> bool {
    let text = text.trim();
    OURS.iter().any(|o| text.starts_with(o))
        || text.starts_with(CONTINUE_TEXT)
        || command(text)
        || text == "continue"
        || text.starts_with("You have ") && text.contains(" from the agents you work with")
}

/// A message's first words, for telling it's the one.
fn begins(text: &str) -> String {
    let words: Vec<&str> = text.split_whitespace().take(6).collect();
    words.join(" ").chars().take(40).collect()
}

impl Sends {
    /// What threads sent each other in their own words: the traffic log's
    /// other lines are messages that say so themselves, or none at all.
    pub fn add_traffic(&mut self, lines: &[String]) {
        for line in lines {
            let Ok(v) = serde_json::from_str::<Value>(line) else {
                continue;
            };
            let (to, at) = (v["to"].as_str(), ms(&v["at"]));
            if let (Some("send"), Some(to), Some(at)) = (v["kind"].as_str(), to, at) {
                self.0.push(Send {
                    to: to.into(),
                    at,
                    text: Some(begins(v["text"].as_str().unwrap_or_default())),
                });
            }
        }
    }

    /// Whom a lead nudged, and when: its words are kept nowhere. Its answers
    /// say what they are.
    pub fn add_lead(&mut self, record: &Value) {
        for n in record["nudges"].as_array().into_iter().flatten() {
            if let (Some(to), Some(at)) = (n["agentId"].as_str(), ms(&n["at"])) {
                self.0.push(Send {
                    to: to.into(),
                    at,
                    text: None,
                });
            }
        }
    }

    /// Everything there's a record of on this machine.
    pub fn read(leads: &Path) -> Sends {
        let mut out = Sends::default();
        out.add_traffic(&crate::traffic::traffic_read(RECENT));
        for f in std::fs::read_dir(leads).into_iter().flatten().flatten() {
            let acts = f
                .file_name()
                .to_str()
                .is_some_and(|n| n.ends_with("-acts.json"));
            let text = acts.then(|| std::fs::read_to_string(f.path()).ok());
            let v = text
                .flatten()
                .and_then(|t| serde_json::from_str::<Value>(&t).ok());
            if let Some(v) = v {
                out.add_lead(&v["record"]);
            }
        }
        out
    }

    /// Whether something was sent for you to any thread about `at`: for a
    /// message whose thread isn't known.
    pub fn about(&self, at: i64) -> bool {
        self.0.iter().any(|s| (s.at - at).abs() <= NEAR_MS)
    }

    /// Which of the messages `thread` was sent, the first first, you wrote.
    /// Each send known of accounts for one at most: the nearest to it, or for
    /// a nudge the next after it, as it waited for the thread's turn to end.
    pub fn yours(&self, thread: &str, sent: &[(i64, &str)]) -> Vec<bool> {
        let mut yours: Vec<bool> = sent.iter().map(|m| !sent_for_you(m.1)).collect();
        // One it accounted for may have dropped off nebula's list.
        let from = match sent.first() {
            Some(m) if sent.len() >= PROMPTS => m.0 - NEAR_MS,
            _ => i64::MIN,
        };
        for s in self.0.iter().filter(|s| s.to == thread && s.at >= from) {
            let is = |i: &usize| {
                let text = s.text.as_deref();
                text.is_none_or(|t| !t.is_empty() && begins(sent[*i].1).starts_with(t))
            };
            let open = || (0..sent.len()).filter(|i| yours[*i]).filter(is);
            let near = open()
                .filter(|i| (sent[*i].0 - s.at).abs() <= NEAR_MS)
                .min_by_key(|i| (sent[*i].0 - s.at).abs());
            let next = || open().find(|i| (0..=QUEUED_MS).contains(&(sent[*i].0 - s.at)));
            if let Some(i) = near.or_else(next) {
                yours[i] = false;
            }
        }
        yours
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const T: i64 = 1_798_000_000_000;
    const HOUR: i64 = 3_600_000;
    const ID: &str = "01M9YME9WHJV6H7ZVDEVBSH3WE";

    #[test]
    fn only_what_nothing_else_sent_is_yours() {
        let mut s = Sends::default();
        let to = |id: &str, at: &str| {
            json!({"at": at, "from": "L", "to": id, "kind": "send", "text": "go on"}).to_string()
        };
        s.add_traffic(&[to("a1", "2026-12-24T07:00:00Z"), "cut off".into()]);
        s.add_lead(&json!({
            "nudges": [{"agentId": "a2", "at": T}],
            "did": [
                {"at": T, "by": "pc", "line": "[observatory] nudged a2"},
                {"at": T, "by": "pc", "line": format!("[observatory] sent your answer to {ID}")},
                {"at": T, "by": "pc", "line": format!("[observatory] refused NUDGE {ID}: busy")},
            ],
        }));
        let seven = 1_798_095_600_000;
        let mine = |to: &str, at: i64, text: &str| s.yours(to, &[(at, text)])[0];
        assert!(!mine("a1", seven + 30_000, "go on"));
        assert!(mine("a1", seven + 4 * HOUR, "go on"));
        assert!(!mine("a2", T - 1_000, "go on"));
        // Queued until its turn ended, with one of yours sent after.
        assert_eq!(
            s.yours("a2", &[(T + HOUR, "go on"), (T + 2 * HOUR, "and this")]),
            [false, true]
        );
        assert!(mine("a2", T + 4 * HOUR, "go on"));
        // What it did is written down too, and accounts for nothing more.
        assert_eq!(
            s.yours("a2", &[(T, "go on"), (T + HOUR, "no, make it blue")]),
            [false, true]
        );
        assert_eq!(
            s.yours(ID, &[(T, "Your lead answers: B"), (T + 1_000, "and blue")]),
            [false, true]
        );
        // Something of yours in the same minutes as another thread's words.
        assert!(mine("a1", seven + 30_000, "make it blue"));
        assert!(mine("a3", T, "/home/me/pastes/a/shot.png this is broken"));
        assert!(mine("a3", T, "make it blue"));
        assert!(mine("a3", T, "continue with the second one"));
        for ours in [
            "[observatory] CI failed #3",
            "[question from session \"Lead\"] how is it going?",
            "You have 2 messages from the agents you work with. Read with: x",
            "A read-only review of your changes found 2 problems:\n- x",
            "Your lead answers: B",
            "continue",
            "Continue. First check whether your last step finished.",
            "/model opus",
            CONTINUE_TEXT,
        ] {
            assert!(!mine("a3", T, ours), "{ours}");
        }
    }
}
