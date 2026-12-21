//! word.rs and reply.rs: the end of a thread's log, and what still asks something.

use super::reply::open_question;
use super::word::{last_word, Word};
use serde_json::{json, Value};

fn you(text: &str) -> Value {
    json!({"type": "user", "message": {"content": text}})
}
fn says(text: &str) -> Value {
    json!({"type": "assistant", "message": {"content": [{"type": "text", "text": text}]}})
}
fn call(id: &str, name: &str, input: Value) -> Value {
    json!({"type": "assistant", "message": {"content": [{"type": "tool_use", "id": id, "name": name, "input": input}]}})
}
fn result(id: &str) -> Value {
    json!({"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": id, "content": "ok"}]}})
}

fn read(name: &str, lines: &[Value]) -> Result<Word, String> {
    let file = std::env::temp_dir().join(format!("obs-reply-{name}-{}.jsonl", std::process::id()));
    let text: String = lines.iter().map(|l| format!("{l}\n")).collect();
    std::fs::write(&file, text).unwrap();
    let out = last_word(&file, false);
    let _ = std::fs::remove_file(&file);
    out
}

fn why(name: &str, lines: &[Value]) -> String {
    read(name, lines).unwrap_err()
}

#[test]
fn the_last_reply_is_read_whole_with_the_ones_before_it() {
    let got = read(
        "whole",
        &[
            you("fix it"),
            says("Looking."),
            call("t1", "Bash", json!({})),
            result("t1"),
            says("A or B?"),
            you("2 A"),
            says("Done."),
            says("✅ Safe to close"),
            // Compacted while idle: nothing you said.
            you("<command-name>/compact</command-name>"),
            json!({"type": "user", "isCompactSummary": true, "message": {"content": "This session…"}}),
        ],
    );
    assert_eq!(
        got,
        Ok(Word {
            reply: "Done.\n\n✅ Safe to close".into(),
            earlier: vec![("A or B?".into(), "2 A".into())],
        })
    );
}

#[test]
fn a_turn_that_didnt_end_on_a_reply_isnt_done() {
    let limit = json!({"type": "assistant", "isApiErrorMessage": true, "error": "rate_limit", "message": {"content": [{"type": "text", "text": "You’ve hit your session limit · resets 3pm"}]}});
    let error = json!({"type": "assistant", "isApiErrorMessage": true, "message": {"content": [{"type": "text", "text": "API Error: 529 Overloaded"}]}});
    let stop = json!({"type": "user", "message": {"content": [{"type": "text", "text": "[Request interrupted by user]"}]}});
    let queued =
        json!({"type": "queue-operation", "operation": "enqueue", "content": "and the docs"});
    let done = || says("Done.");
    assert_eq!(
        why("limit", &[you("go"), done(), limit]),
        "stopped at a usage limit"
    );
    assert_eq!(why("error", &[you("go"), error]), "stopped on an error");
    assert_eq!(
        why("stop", &[you("go"), done(), stop]),
        "was stopped midway"
    );
    assert_eq!(
        why(
            "open",
            &[you("go"), done(), call("t1", "AskUserQuestion", json!({}))]
        ),
        "hasn't ended its turn"
    );
    assert_eq!(
        why(
            "quiet",
            &[
                you("go"),
                done(),
                call("t1", "Bash", json!({})),
                result("t1")
            ]
        ),
        "ended without a reply"
    );
    assert_eq!(
        why("unanswered", &[you("go"), done(), you("more")]),
        "ended without a reply"
    );
    assert_eq!(
        why("queued", &[you("go"), done(), queued]),
        "has a message it hasn't taken up"
    );
    assert_eq!(
        why(
            "note",
            &[
                you("go"),
                done(),
                you("<task-notification>done</task-notification>")
            ]
        ),
        "hasn't answered what reached it last"
    );
    assert_eq!(
        why(
            "wake",
            &[
                you("go"),
                call("t1", "ScheduleWakeup", json!({"delaySeconds": 900})),
                result("t1"),
                done()
            ]
        ),
        "is set to carry on by itself later"
    );
    assert_eq!(why("empty", &[]), "ended without a reply");
}

#[test]
fn a_log_that_isnt_there_or_is_being_written_isnt_an_answer() {
    let gone = std::env::temp_dir().join("obs-reply-none.jsonl");
    assert!(last_word(&gone, false)
        .unwrap_err()
        .starts_with("has a log that can't be read"));
    let half = std::env::temp_dir().join(format!("obs-reply-half-{}.jsonl", std::process::id()));
    std::fs::write(&half, format!("{}\n{}", you("go"), says("Done."))).unwrap();
    let got = last_word(&half, false);
    let _ = std::fs::remove_file(&half);
    assert_eq!(got.unwrap_err(), "is still writing its log");
}

fn asks(reply: &str) -> Option<String> {
    let w = Word {
        reply: reply.into(),
        earlier: vec![],
    };
    open_question(&w, &[55])
}

#[test]
fn a_reply_that_asks_nothing_lets_it_go() {
    for reply in [
        "Merged and tidy.",
        "**The cart adds up**\n✅ merged\n\n**Needs you**\nNothing.\n\n✅ Safe to close",
        "**Needs you:** none\n\n- `a ? b : c` is gone, see https://x.dev/?q=1\n\n✅ Safe to close. #55 is in review; memory has it",
        "✅ Safe to close\n\nDONE done: fixed the cart | evidence: is it? yes | blockers: none",
        "```\nReally?\n```\nAll done.",
    ] {
        assert_eq!(asks(reply), None, "{reply}");
    }
}

#[test]
fn waiting_only_for_its_own_merge_isnt_a_question() {
    for reply in [
        "🟠 Keep open: #55 is waiting for the reviewer to merge",
        "✅ done · 🟠 #55 cart totals is in review\n\n🟠 **Keep open: #55 cart totals merges once checks pass.**",
        "**Needs you**\n1. Merge #55 — your call\n\n🟠 Keep open: waiting on the merge",
        "DONE done: fixed it | evidence: #55 | blockers: waiting for review and merge",
        "✅ pushed · 🟠 review running\n\n🟠 Keep open: CI is still pending",
    ] {
        assert_eq!(asks(reply), None, "{reply}");
    }
    // Another pull request's, or something besides the merge.
    for reply in [
        "🟠 Keep open: #56 is waiting for the reviewer to merge",
        "🟠 Keep open: waiting on you",
        "🟠 Keep open: waiting on your review",
        "🟠 Keep open: once #55 merges, I'll deploy it",
        "🟠 Keep open: #55 needs your API key before it can merge",
        "🟠 Keep open: #55 merges, then try it on the Mac",
    ] {
        assert_eq!(
            asks(reply).as_deref(),
            Some("said it isn't finished with"),
            "{reply}"
        );
    }
}

#[test]
fn anything_that_may_be_a_question_keeps_it() {
    for (reply, why) in [
        ("Shall I update the docs too?", "asked you something"),
        (
            "Done. Is that **right?** It's merged.",
            "asked you something",
        ),
        ("Merged. Let me know about the copy.", "asked you something"),
        (
            "The mockups are up. Your call.\n\n✅ Safe to close",
            "asked you something",
        ),
        (
            "**Needs you**\n- Sign in on pc — needs a real terminal\n\n✅ Safe to close",
            "needs something from you",
        ),
        ("### Needs you\nPick a name", "needs something from you"),
        (
            "2. Ship today.  A today · B Monday\n\n✅ Safe to close",
            "asked you to choose",
        ),
        ("Which layout:\nA. Wide\nB. Narrow", "asked you to choose"),
        (
            "🔴 Don't close: unpushed work",
            "said it isn't finished with",
        ),
        (
            "✅ fixed · 🟠 phone look still to do\n\n✅ Safe to close",
            "said it isn't finished with",
        ),
        ("ASK LEAD: which branch", "asked its lead something"),
        (
            "```\nASK LEAD: which branch\n```",
            "asked its lead something",
        ),
        (
            "DONE blocked: no key | evidence: none | blockers: the key",
            "reported that something blocks it",
        ),
        (
            "DONE done: built it | evidence: #55 | blockers: the user has to sign in",
            "reported that something blocks it",
        ),
    ] {
        assert_eq!(asks(reply).as_deref(), Some(why), "{reply}");
    }
}

#[test]
fn a_choice_left_open_earlier_keeps_it_until_a_reply_says_its_safe() {
    let word = |last: &str, next: &str| Word {
        reply: last.into(),
        earlier: vec![("1. Name it.  A Pine · B Oak".into(), next.into())],
    };
    let open = |last, next| open_question(&word(last, next), &[55]);
    let left = "asked you to choose earlier, and you haven't";
    assert_eq!(
        open("Fixed the typo.", "fix the typo").as_deref(),
        Some(left)
    );
    assert_eq!(open("Named it.", "1 B"), None);
    assert_eq!(open("Named it.", "1b please"), None);
    assert_eq!(open("Fixed.\n\n✅ Safe to close", "fix the typo"), None);
}
