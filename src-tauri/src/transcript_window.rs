//! A thread's read cut to its newest entries (`last`) and to its talk
//! (`talk`): what the phone's Decisions asks for, a few KB where the whole
//! log can be half a MB.

use super::{Entry, Reading, Transcript};

impl Reading {
    /// The entries numbered `from` on, only your messages and the replies
    /// when `talk` (their thinking left out), and of those the newest `last`.
    pub(super) fn window(&self, from: Option<u64>, last: Option<u64>, talk: bool) -> Transcript {
        let from = from.unwrap_or(0).max(self.dropped);
        let picked: Vec<&Entry> = self
            .entries
            .iter()
            .filter(|e| e.n >= from && (!talk || e.kind == "you" || e.kind == "claude"))
            .collect();
        let skip = last.map_or(0, |k| picked.len().saturating_sub(k as usize));
        Transcript {
            entries: picked[skip..]
                .iter()
                .map(|e| Entry {
                    thought: if talk { None } else { e.thought.clone() },
                    ..(*e).clone()
                })
                .collect(),
            dropped: self.dropped,
            turn_ended_at: self.turn_ended_at,
            last,
            meter: self.meter.said(self.dropped),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::*;

    fn read(lines: &[&str]) -> Reading {
        let mut r = Reading::default();
        for l in lines {
            r.read_line(l);
        }
        r
    }

    const PROMPT: &str = r#"{"type":"user","timestamp":"2026-10-14T01:00:00Z","message":{"content":"fix the build"}}"#;
    const WORK: &str = r#"{"type":"assistant","timestamp":"2026-10-14T01:00:05Z","message":{"content":[{"type":"text","text":"Looking."},{"type":"tool_use","id":"t1","name":"Read","input":{"file_path":"/r/a.ts"}},{"type":"tool_use","id":"t2","name":"Bash","input":{"command":"npm test"}}]}}"#;
    const RESULTS: &str = r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t2","is_error":true},{"type":"tool_result","tool_use_id":"t3"}]}}"#;
    const DONE: &str =
        r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Fixed it."}]}}"#;

    #[test]
    fn a_tail_read_sends_only_the_newest_talk_and_says_so() {
        let thinks = r#"{"type":"assistant","message":{"content":[{"type":"thinking","thinking":"weighing it"},{"type":"text","text":"Done. Needs you: 1. Ship? A yes B no"}]}}"#;
        let r = read(&[PROMPT, WORK, RESULTS, DONE, PROMPT, thinks]);
        let all = r.since(None);
        assert!(all.entries.iter().any(|e| e.kind == "steps"));
        assert_eq!(all.last, None);

        let t = r.window(None, Some(2), true);
        let kinds: Vec<_> = t.entries.iter().map(|e| e.kind).collect();
        assert_eq!(kinds, ["you", "claude"]);
        let last = t.entries.last().unwrap();
        assert_eq!(
            last.n,
            all.entries.last().unwrap().n,
            "numbers as in the whole log"
        );
        assert_eq!(last.text, "Done. Needs you: 1. Ship? A yes B no");
        assert_eq!(last.thought, None, "no thinking in a talk read");
        assert_eq!(t.last, Some(2), "said back, so the phone knows it was cut");

        // From an entry on, still cut to the newest.
        let from = all.entries[1].n;
        let t = r.window(Some(from), Some(10), true);
        assert!(t.entries.iter().all(|e| e.n >= from && e.kind != "steps"));
        // Nothing new: empty, and still said back.
        let t = r.window(Some(last.n + 1), Some(10), true);
        assert!(t.entries.is_empty());
        assert_eq!(t.last, Some(10));
        // Without `talk`, the newest entries of every kind, thinking kept.
        let t = r.window(None, Some(1), false);
        assert_eq!(t.entries.len(), 1);
        assert!(t.entries[0].thought.is_some());
    }

    #[test]
    fn a_tail_read_on_a_long_thread_keeps_its_numbers() {
        let mut r = Reading::default();
        for i in 0..MAX_ENTRIES + 3 {
            r.read_line(&format!(
                r#"{{"type":"user","message":{{"content":"prompt {i}"}}}}"#
            ));
        }
        let t = r.window(None, Some(3), true);
        let ns: Vec<_> = t.entries.iter().map(|e| e.n).collect();
        let top = (MAX_ENTRIES + 3) as u64;
        assert_eq!(ns, [top - 3, top - 2, top - 1]);
        assert_eq!(t.dropped, 3);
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
}
