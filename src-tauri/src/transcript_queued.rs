//! What the CLI queues while Claude works. Its own notes (something sent to
//! the background stopped) are logged as they're queued, a "queue-operation"
//! line, and again as an "attachment" once they're handed to Claude mid-turn:
//! neither line is a message; one that lands between turns is (see `user`).
//! Your words are another matter. What you type in while it works (steering,
//! from the Read view's reply box or its terminal) is queued the same way,
//! and when Claude takes it at its next step the log has it only as the
//! attachment, marked `commandMode: "prompt"`: no user line follows. So that
//! line is your message, in the middle of the turn. One still queued when the
//! turn ends goes in as a prompt, with a user line of its own.

use super::{between, clip_to, number_after, Line, Reading, MAX_PROMPT};
use crate::turns::typed_prompt;
use crate::usage::parse_time;

impl Reading {
    /// Whether `l` was one of those lines, and is dealt with.
    pub(super) fn queued(&mut self, l: &Line, ended: i64) -> bool {
        let handed = l.attachment.as_ref().filter(|a| {
            l.kind.as_deref() == Some("attachment") && a.kind.as_deref() == Some("queued_command")
        });
        let yours = handed
            .filter(|a| a.command_mode.as_deref() == Some("prompt"))
            .and_then(|a| a.prompt.as_ref())
            .and_then(typed_prompt);
        if let Some(prompt) = yours {
            // As a prompt's line would: the turn is under way, and what
            // Claude does next is timed from here. What's still running
            // carries on, so nothing pending is let go of.
            if ended > 0 {
                self.last_ms = ended;
            }
            self.turn_ended_at = None;
            let at = l.timestamp.as_deref().and_then(parse_time).unwrap_or(0);
            self.push("you", clip_to(&prompt, MAX_PROMPT), at);
            return true;
        }
        let note = match l.kind.as_deref() {
            Some("queue-operation") if l.operation.as_deref() == Some("enqueue") => {
                l.content.as_ref()
            }
            _ => handed.and_then(|a| a.prompt.as_ref()),
        };
        let Some(text) = note.and_then(|q| q.as_str()) else {
            return false;
        };
        for note in text.split("<task-notification>").skip(1) {
            self.notified(note, ended);
        }
        true
    }

    /// The CLI's note that something sent to the background stopped: for a
    /// subagent, how it ended, how long it ran and what it spent. One about
    /// subagents their session closed on names them by id, several in one
    /// note, and not always the call that sent them off.
    pub(super) fn notified(&mut self, text: &str, ended: i64) {
        let ids: Vec<&str> = text
            .split("<task-id>")
            .skip(1)
            .filter_map(|t| t.split("</task-id>").next())
            .map(str::trim)
            .collect();
        for id in &ids {
            if self.sent_off(id).is_some() {
                self.meter.agent_in(id);
            }
        }
        // Only the CLI's own words: a subagent's report can quote these.
        let said = between(text, "summary").unwrap_or("");
        if said.contains("before the previous session ended") {
            self.meter.none_out();
        }
        match between(text, "tool-use-id").map(str::trim) {
            Some(call) => {
                if let Some(at) = self.agents.get(call).copied() {
                    self.agent_ended(at, text, ended);
                }
            }
            None => {
                for id in ids {
                    if let Some(at) = self.sent_off(id) {
                        self.agent_ended(at, text, ended);
                    }
                }
            }
        }
    }

    /// The subagent sent off at entry `n`'s step `i` ended, as `text` says.
    fn agent_ended(&mut self, (n, i): (u64, usize), text: &str, ended: i64) {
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

    /// The call that sent off the subagent `id`: entry number and step.
    fn sent_off(&mut self, id: &str) -> Option<(u64, usize)> {
        let calls: Vec<_> = self.agents.values().copied().collect();
        calls.into_iter().find(|&(n, i)| {
            let step = self.get_mut(n).and_then(|e| e.steps.get(i));
            step.and_then(|s| s.agent.as_ref()?.id.as_deref()) == Some(id)
        })
    }
}

#[cfg(test)]
mod tests {
    use crate::transcript::tests::{read, DONE, PROMPT};

    const WORK: &str = r#"{"type":"assistant","timestamp":"2026-10-14T01:00:05Z","message":{"content":[{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"npm test"}}]}}"#;
    const RESULT: &str = r#"{"type":"user","timestamp":"2026-10-14T01:00:15Z","message":{"content":[{"type":"tool_result","tool_use_id":"t1","content":"ok"}]}}"#;
    // As Claude Code logs what's typed in mid-turn: queued, let go of by the
    // queue, then handed over at its next step.
    const QUEUED: &str = r#"{"type":"queue-operation","operation":"enqueue","timestamp":"2026-10-14T01:00:08Z","sessionId":"sess-1","content":"also check the size chart"}"#;
    const REMOVED: &str = r#"{"type":"queue-operation","operation":"remove","timestamp":"2026-10-14T01:00:16Z","sessionId":"sess-1"}"#;
    const HANDED: &str = r#"{"parentUuid":"u1","isSidechain":false,"attachment":{"type":"queued_command","prompt":"also check the size chart","commandMode":"prompt","origin":{"kind":"human"}},"type":"attachment","uuid":"u2","timestamp":"2026-10-14T01:00:16Z"}"#;

    #[test]
    fn what_you_type_in_while_it_works_is_your_message_in_the_middle_of_the_turn() {
        let r = read(&[PROMPT, WORK, QUEUED, RESULT, REMOVED, HANDED, DONE]);
        assert_eq!(
            r.entries.iter().map(|e| e.kind).collect::<Vec<_>>(),
            ["you", "steps", "you", "claude"],
            "once, where Claude took it: not when it was queued"
        );
        assert_eq!(r.entries[2].text, "also check the size chart");
        assert_eq!(
            r.entries[1].steps[0].ok,
            Some(true),
            "the step before it still has its result"
        );
        assert!(r.turn_ended_at.is_none(), "the turn carries on");
    }

    #[test]
    fn a_note_the_cli_hands_over_mid_turn_still_isnt_a_message() {
        let note = r#"{"type":"attachment","timestamp":"2026-10-14T01:00:16Z","attachment":{"type":"queued_command","prompt":"<task-notification>\n<task-id>ab77</task-id>\n</task-notification>","commandMode":"task-notification"}}"#;
        // Nor is one marked as a prompt that only the harness could have written.
        let tagged = note.replace("task-notification\"}}", "prompt\"}}");
        for line in [note, tagged.as_str()] {
            let r = read(&[PROMPT, WORK, line]);
            assert_eq!(
                r.entries.iter().map(|e| e.kind).collect::<Vec<_>>(),
                ["you", "steps"]
            );
        }
    }

    const SENT: &str = r#"{"type":"assistant","timestamp":"2026-10-14T01:00:05Z","message":{"content":[{"type":"tool_use","id":"t9","name":"Agent","input":{"description":"Review it","prompt":"Review it."}}]}}"#;
    const LAUNCHED: &str = r#"{"type":"user","timestamp":"2026-10-14T01:00:06Z","toolUseResult":{"isAsync":true,"status":"async_launched","agentId":"ab733f"},"message":{"content":[{"type":"tool_result","tool_use_id":"t9","content":"Async agent launched successfully."}]}}"#;
    const OUT: &str = r#"{"type":"system","subtype":"turn_duration","timestamp":"2026-10-14T01:01:00Z","durationMs":9000,"pendingBackgroundAgentCount":1}"#;
    const NONE_OUT: &str = r#"{"type":"system","subtype":"turn_duration","timestamp":"2026-10-14T01:09:00Z","durationMs":9000}"#;
    // As Claude Code logs it when it's started again after a session that
    // closed on a subagent: the call isn't named.
    const CUT: &str = r#"{"type":"queue-operation","operation":"enqueue","timestamp":"2026-10-14T03:00:00Z","content":"<task-notification>\n<task-id>ab733f</task-id>\n<output-file>/tmp/a.output</output-file>\n<status>stopped</status>\n<summary>Background agent \"Review it\" didn't finish before the previous session ended</summary>\n</task-notification>"}"#;

    #[test]
    fn a_subagent_its_session_closed_on_is_stopped_once_the_thread_is_back() {
        let run = |lines: &[&str]| {
            let r = read(lines);
            serde_json::to_value(&r.entries[1].steps[0]).unwrap()["agent"]["ended"].clone()
        };
        assert!(run(&[PROMPT, SENT, LAUNCHED, DONE, OUT]).is_null());
        assert_eq!(run(&[PROMPT, SENT, LAUNCHED, DONE, OUT, CUT]), "stopped");
    }

    #[test]
    fn one_that_reports_in_is_no_longer_out_however_the_next_turn_ends() {
        let out = |lines: &[&str]| {
            serde_json::to_value(read(lines).since(None)).unwrap()["agentsOut"].clone()
        };
        let two = OUT.replace("Count\":1", "Count\":2");
        let note = r#"{"type":"queue-operation","operation":"enqueue","timestamp":"2026-10-14T01:02:00Z","content":"<task-notification>\n<task-id>ab733f</task-id>\n<tool-use-id>t9</tool-use-id>\n<status>completed</status>\n</task-notification>"}"#;
        // The same note, handed over as a prompt: said twice, in once.
        let again = r#"{"type":"user","timestamp":"2026-10-14T01:02:01Z","message":{"content":"<task-notification>\n<task-id>ab733f</task-id>\n<tool-use-id>t9</tool-use-id>\n<status>completed</status>\n</task-notification>"}}"#;
        let shell = note.replace("ab733f", "bash1").replace("t9", "t1");
        assert!(out(&[PROMPT, SENT, LAUNCHED, DONE, OUT, note, again]).is_null());
        assert_eq!(out(&[PROMPT, SENT, LAUNCHED, DONE, &two, note, again]), 1);
        assert_eq!(out(&[PROMPT, SENT, LAUNCHED, DONE, OUT, &shell]), 1);
        assert!(out(&[PROMPT, SENT, LAUNCHED, DONE, &two, CUT]).is_null());
        let quotes = note.replace(
            "</status>",
            "</status>\\n<result>It didn't finish before the previous session ended.</result>",
        );
        assert_eq!(out(&[PROMPT, SENT, LAUNCHED, DONE, &two, &quotes]), 1);
    }

    #[test]
    fn several_its_session_closed_on_are_named_in_one_note() {
        let sent = SENT.replace("t9", "t10");
        let launched = LAUNCHED.replace("t9", "t10").replace("ab733f", "cd1");
        let cut = CUT.replace(
            "<task-id>ab733f</task-id>",
            "<task-id>ab733f</task-id>\\n<task-id>cd1</task-id>",
        );
        let r = read(&[PROMPT, SENT, LAUNCHED, &sent, &launched, DONE, OUT, &cut]);
        let ended: Vec<_> = r
            .entries
            .iter()
            .flat_map(|e| &e.steps)
            .filter_map(|s| s.agent.as_ref()?.ended.as_deref())
            .collect();
        assert_eq!(ended, ["stopped", "stopped"]);
    }

    #[test]
    fn the_subagents_still_out_as_a_turn_ends_are_counted() {
        let out = |lines: &[&str]| {
            serde_json::to_value(read(lines).since(None)).unwrap()["agentsOut"].clone()
        };
        assert_eq!(out(&[PROMPT, SENT, LAUNCHED, DONE, OUT]), 1);
        assert!(out(&[PROMPT, SENT, LAUNCHED, DONE]).is_null());
        assert!(out(&[PROMPT, SENT, LAUNCHED, DONE, OUT, DONE, NONE_OUT]).is_null());
    }
}
