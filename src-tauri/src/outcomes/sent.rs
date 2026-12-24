//! Whether a message a thread was sent is yours, or the app's or a lead's on
//! its behalf. nebula has them all as prompts. The app's own say so in their
//! first words; what a lead sent is in its record (leadActions.ts), and what
//! threads send each other in the traffic log (traffic.rs), by when it went
//! and to whom. The words are looked at here and kept nowhere.

use crate::health::rules::CONTINUE_TEXT;
use serde_json::Value;
use std::path::Path;

/// How far apart a send and its prompt may be: a busy thread takes a while.
const NEAR_MS: i64 = 2 * 60_000;
/// The traffic log's lines looked at, its latest.
const RECENT: usize = 1_000;
/// How the app and nebula begin what they send themselves.
const OURS: [&str; 4] = [
    "[observatory]",
    "[nebula]",
    "[question from session",
    "/compact",
];

/// Messages known to have been sent to a thread by something other than you.
#[derive(Default)]
pub struct Sends(Vec<(String, i64)>);

fn ms(v: &Value) -> Option<i64> {
    match v {
        Value::String(s) => crate::health::context::parse_ms(s),
        _ => v.as_i64().or_else(|| v.as_f64().map(|f| f as i64)),
    }
}

impl Sends {
    /// The lines of the traffic log with a thread at their end.
    pub fn add_traffic(&mut self, lines: &[String]) {
        for line in lines {
            let Ok(v) = serde_json::from_str::<Value>(line) else {
                continue;
            };
            if let (Some(to), Some(at)) = (v["to"].as_str(), ms(&v["at"])) {
                self.0.push((to.into(), at));
            }
        }
    }

    /// A lead's record: whom it nudged or answered, and when.
    pub fn add_lead(&mut self, record: &Value) {
        let list = |k: &str| record[k].as_array().cloned().unwrap_or_default();
        for n in list("nudges") {
            if let (Some(to), Some(at)) = (n["agentId"].as_str(), ms(&n["at"])) {
                self.0.push((to.into(), at));
            }
        }
        for d in list("did") {
            let (Some(line), Some(at)) = (d["line"].as_str(), ms(&d["at"])) else {
                continue;
            };
            let words = line.split(|c: char| !c.is_ascii_alphanumeric());
            for id in words.filter(|w| w.len() == 26) {
                self.0.push((id.into(), at));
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

    /// Whether you wrote what `thread` was sent at `at`.
    pub fn yours(&self, thread: &str, at: i64, text: &str) -> bool {
        let text = text.trim_start();
        let ours = OURS.iter().any(|o| text.starts_with(o))
            || text.starts_with(CONTINUE_TEXT)
            || text.starts_with("You have ") && text.contains(" from the agents you work with");
        !ours
            && !self
                .0
                .iter()
                .any(|(to, sent)| to == thread && (sent - at).abs() <= NEAR_MS)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const T: i64 = 1_798_000_000_000;
    const ID: &str = "01M9YME9WHJV6H7ZVDEVBSH3WE";

    #[test]
    fn only_what_nothing_else_sent_is_yours() {
        let mut s = Sends::default();
        let to = |id: &str, at: &str| {
            json!({"at": at, "from": "L", "to": id, "kind": "send", "text": "x"}).to_string()
        };
        s.add_traffic(&[to("a1", "2026-12-24T07:00:00Z"), "cut off".into()]);
        s.add_lead(&json!({
            "nudges": [{"agentId": "a2", "at": T}],
            "did": [{"at": T, "by": "pc", "line": format!("[observatory] sent your answer to {ID}")}],
        }));
        let seven = 1_798_095_600_000;
        assert!(!s.yours("a1", seven + 30_000, "go on"));
        assert!(s.yours("a1", seven + 180_000, "go on"));
        assert!(!s.yours("a2", T - 1_000, "go on"));
        assert!(!s.yours(ID, T + 1_000, "2 A"));
        assert!(s.yours("a3", T, "make it blue"));
        for ours in [
            "[observatory] CI failed #3",
            "[question from session \"Lead\"] how is it going?",
            "You have 2 messages from the agents you work with. Read with: x",
            CONTINUE_TEXT,
        ] {
            assert!(!s.yours("a3", T, ours), "{ours}");
        }
    }
}
