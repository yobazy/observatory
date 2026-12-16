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

use super::{clip_to, Line, Reading, MAX_PROMPT};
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
}
