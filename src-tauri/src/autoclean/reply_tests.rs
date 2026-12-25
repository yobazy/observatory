//! word.rs and reply.rs: the end of a thread's log, and what still asks something.

use super::reply::{open_question, open_question_elsewhere, unanswered, unanswered_elsewhere};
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
            turn: vec![],
            earlier: vec![("Looking.\n\nA or B?".into(), "2 A".into())],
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
        ..Word::default()
    };
    open_question(&w, &[55])
}

#[test]
fn a_reply_that_asks_nothing_lets_it_go() {
    for reply in [
        "✅ Safe to close. Merged and tidy.",
        "**The cart adds up**\n✅ merged\n\n**Needs you**\nNothing.\n\n✅ Safe to close",
        "**Needs you:** none\n\n- `a ? b : c` is gone, see https://x.dev/?q=1\n\n✅ Safe to close. #55 is in review; memory has it",
        "✅ Safe to close\n\nDONE done: fixed the cart | evidence: is it? yes | blockers: none",
        "```\nReally?\n```\n✅ Safe to close",
        "Nothing blocks it.\n\n**VERDICT: PASS**",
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

/// A folder only its log ties it to goes by less: that it isn't finished is
/// about where it works.
#[test]
fn a_reply_that_isnt_finished_lets_a_folder_only_its_log_has_go_unless_it_waits_on_you() {
    let word = |reply: &str| Word {
        reply: reply.into(),
        ..Word::default()
    };
    let not_done = "said it isn't finished with";
    for reply in [
        "**#56 passes review**\n✅ review posted · ⚪ still a draft\n\n🟠 Keep open, waiting for #56 to merge",
        "🟠 Keep open: I'll carry on once #56 is done",
        "✅ review posted · 🔴 one fault for the author · ⚪ still a draft",
        "🔴 Don't close: unpushed work",
        "🟡 A render is running",
        "🟠 #56 and #57 waiting on the #58 review\n\n**🟠 Keep open:** I'll carry on with both reviews when the lead messages that #58 is done.",
        "**#55 fails its review: two small fixes needed**\n🔴 review FAIL · ⚪ still a draft\n\n- **Undo does nothing.** It needs one row open, or it goes before the rest.\n\nNothing needs you.",
        "🔴 one fault for the author\n\n**Needs you**\nNothing.",
        "✅ posted · 🟠 a render is running · ✅ your notes are saved",
    ] {
        let w = word(reply);
        assert_eq!(open_question(&w, &[55]).as_deref(), Some(not_done));
        assert_eq!(unanswered(&w, &[55]).as_deref(), Some(not_done));
        assert_eq!(open_question_elsewhere(&w, &[55]), None, "{reply}");
        assert_eq!(unanswered_elsewhere(&w, &[55]), None, "{reply}");
    }
    let needs = "needs something from you";
    for (reply, why) in [
        // The status itself waits on you.
        ("🟠 Keep open: waiting on your answer", "asked you something"),
        ("✅ review posted · 🟠 still a draft, yours to merge", needs),
        ("🟠 Keep open: two questions left", needs),
        ("🟠 Keep open: the user has to try it", needs),
        ("🟠 Keep open: a decision is open", needs),
        // It's found before what the rest of the reply asks.
        ("🔴 review FAIL\n\n**Needs you**\n1. Merge #56 — your call\n\n🟠 Keep open: a review is running", needs),
        ("🟠 1 left\n\nShall I do the phone too?", "asked you something"),
        ("🟠 1 left\n\nLet me know about the copy.", "asked you something"),
        ("🟠 1 left\n\n2. Ship today.  A today · B Monday", "asked you to choose"),
        ("🟠 1 left\n\nKeep this worktree for now.", "asked you something"),
        ("🟠 1 left\n\nASK LEAD: which branch", "asked its lead something"),
        (
            "🟠 1 left\n\nDONE blocked: no key | evidence: none | blockers: the key",
            "reported that something blocks it",
        ),
    ] {
        for judge in [open_question_elsewhere, unanswered_elsewhere] {
            assert_eq!(judge(&word(reply), &[55]).as_deref(), Some(why), "{reply}");
        }
    }
    // One that says nothing of how it stands is no different there.
    let quiet = word("Merged and tidy.");
    let why = open_question_elsewhere(&quiet, &[55]);
    assert_eq!(why.as_deref(), Some("didn't say it's done with"));
    // What it asked before that, unanswered.
    let before = Word {
        earlier: vec![("1. Name it.  A Pine · B Oak".into(), "fix the typo".into())],
        ..word("🟠 Keep open: a review is running")
    };
    let left = "asked you to choose earlier, and you haven't";
    assert_eq!(
        open_question_elsewhere(&before, &[55]).as_deref(),
        Some(left)
    );
    let midway = Word {
        turn: vec!["Should I also delete the old table?".into()],
        ..word("🟠 Keep open: a review is running")
    };
    let why = open_question_elsewhere(&midway, &[55]);
    assert_eq!(why.as_deref(), Some("asked you something"));
}

#[test]
fn a_status_not_plainly_the_agents_own_waits_on_you() {
    for reply in [
        "**Needs you**\n1. 🟠 Try the new build on the Mac",
        "## Needs you\n🟠 Log in to GitHub on pc",
        "**Needs you** 🟠\n1. Try it on the Mac",
        "🟠 **Needs you**\n1. Try it on the Mac",
        "**Needs you**\n🔴 Rotate the key\n2. Try it on the phone",
        "**Needs you**\n1. 🟠 A render is running",
        "**Needs you:** 🟠 the key\n\n🟠 Keep open: a review is running",
        "**Needs you**\nTry it\n\n🟠 Keep open: a review is running",
        "✅ done · 🟠 waiting on sign-off",
        "🟠 awaiting a go-ahead",
        "🟠 Keep open: needs a login on the Mac",
        "🟠 try it on the Mac first",
        "🟠 confirm before the delete",
        "🟠 on hold until Sam has tried it",
        "🔴 blocked on an API key",
        "🟠 merge #56",
        "🟠 Keep open: 1. review #56",
        "🟠 Keep open",
        "🟠",
        "🟠 Keep open · your merge",
        "Try it on the Mac 🟠",
        "🟠 Keep open: マージ待ち",
        "🟡 needs a login",
        "🟠 a render is running · your merge",
        "🟠 #56 to merge",
        "🟠 Keep open: waiting for a message",
        "🟠 Keep open: a render is running\n\n**What I need from you**\n1. Open the new build on the Mac",
        "🟠 Keep open: a render is running\n\nPlease merge #99 when it is ready.",
        "⏳ Needs a login on the Mac first.\n\n🟠 Keep open: a render is running",
        "**Your turn**\nOpen it on the Mac\n\n🟠 Keep open: a render is running",
        "**Decisions**\n1. Ship today or Monday\n\n🟠 Keep open: a render is running",
        "I can't go on without the API key.\n\n🟠 Keep open: a render is running",
        "- [ ] open it on the Mac\n\n🟠 Keep open: a render is running",
        "| Option | Cost |\n|---|---|\n| A | 1 |\n\n🟠 Keep open: a render is running",
        "🟠 Keep open: a render is running\n\n```obs-do\nMerge: #56\n```",
        "🟠 Keep open: a review is running\n\n```obs-checklist\nTo try\n[ ] open it on the Mac\n```",
        "🟠 Keep open: a review is running\n\n```obs-form\nPlan\nDays: [30] days\n```",
    ] {
        for judge in [open_question_elsewhere, unanswered_elsewhere] {
            let w = Word {
                reply: reply.into(),
                ..Word::default()
            };
            assert!(judge(&w, &[55]).is_some(), "{reply}");
            // As much when a job's news and a tool call came after it.
            let moved_on = Word {
                reply: "🟠 Keep open: a render is running".into(),
                turn: vec![reply.into()],
                earlier: vec![],
            };
            assert!(judge(&moved_on, &[55]).is_some(), "before: {reply}");
        }
    }
}

#[test]
fn a_choice_left_open_earlier_keeps_it_until_a_reply_says_its_safe() {
    let word = |last: &str, next: &str| Word {
        reply: last.into(),
        turn: vec![],
        earlier: vec![("1. Name it.  A Pine · B Oak".into(), next.into())],
    };
    let open = |last, next| open_question(&word(last, next), &[55]);
    let done = "DONE done: did it | evidence: #55 | blockers: none";
    let left = "asked you to choose earlier, and you haven't";
    assert_eq!(open(done, "fix the typo").as_deref(), Some(left));
    assert_eq!(open(done, "1 B"), None);
    assert_eq!(open(done, "1b please"), None);
    assert_eq!(open("Fixed.\n\n✅ Safe to close", "fix the typo"), None);
}

#[test]
fn asking_in_words_nobody_listed_keeps_it_as_it_never_said_its_done() {
    for reply in [
        "Shall I go ahead and ship it.",
        "I can also drop the old table. Approve and I'll do it.",
        "I need an API key to finish the last part.",
        "Your turn: run the migration on the Mac, then I'll finish.",
        "Waiting for approval before deploying.",
        "Reply 1 or 2.",
        "Decision needed: ship now or wait.",
        "When you're ready, I'll publish.",
        "マージしました。公開しますか？",
        "Merged and tidy.",
        "The tab stays empty.\n\nVERDICT: FAIL",
        "VERDICT: PASS\n\nWaiting for approval before deploying.",
    ] {
        assert!(asks(reply).is_some(), "{reply}");
    }
    assert_eq!(
        asks("Merged and tidy.").as_deref(),
        Some("didn't say it's done with")
    );
}

#[test]
fn a_needs_you_section_of_bold_items_or_more_than_nothing_counts() {
    for reply in [
        "**Needs you**\n**Try it on your phone**\n\n✅ Safe to close",
        "**Needs you:** nothing. Restart the app.\n\n✅ Safe to close",
    ] {
        assert_eq!(
            asks(reply).as_deref(),
            Some("needs something from you"),
            "{reply}"
        );
    }
    let next = "**Needs you**\nNothing.\n\n**Details**\n- one\n\n✅ Safe to close";
    assert_eq!(asks(next), None);
}

#[test]
fn a_question_before_the_turns_last_words_still_stands() {
    let got = read(
        "midturn",
        &[
            you("go"),
            says("Merged. Should I also delete the old table?"),
            call("t1", "Bash", json!({})),
            result("t1"),
            says("Saved notes.\n\n✅ Safe to close"),
        ],
    )
    .unwrap();
    assert_eq!(
        open_question(&got, &[55]).as_deref(),
        Some("asked you something")
    );
    // How things stood on the way isn't how they stand.
    let moved_on = Word {
        reply: "✅ Safe to close".into(),
        turn: vec!["🟠 Keep open: the tests are running".into()],
        earlier: vec![],
    };
    assert_eq!(open_question(&moved_on, &[55]), None);
}

#[test]
fn a_job_in_the_background_keeps_it_until_its_end_is_told() {
    let news = |status: &str| {
        you(&format!("<task-notification>\n<task-id>b1</task-id>\n<tool-use-id>t1</tool-use-id>\n{status}</task-notification>"))
    };
    let running = "left something running in the background";
    let bash = || {
        call(
            "t1",
            "Bash",
            json!({"command": "./render.sh", "run_in_background": true}),
        )
    };
    let start = |job| vec![you("go"), job, result("t1"), says("✅ Safe to close")];
    assert_eq!(why("job", &start(bash())), running);
    let watch = call("t1", "Monitor", json!({"command": "tail -f log"}));
    assert_eq!(why("watch", &start(watch)), running);
    // What a watch says as it goes isn't its end.
    let mut lines = start(bash());
    lines.extend([news("<event>line</event>"), says("✅ Safe to close")]);
    assert_eq!(why("event", &lines), running);
    lines.extend([news("<status>completed</status>"), says("✅ Safe to close")]);
    assert!(read("ended", &lines).is_ok());
}

/// Nothing in the call says so: the command was moved there at its time limit,
/// or the agent goes there by itself.
#[test]
fn a_job_only_its_result_says_is_in_the_background_keeps_it_too() {
    let start = |tool: &str, input: Value, said: Value| {
        let mut r = result("t1");
        r["toolUseResult"] = said;
        vec![
            you("go"),
            call("t1", tool, input),
            r,
            says("✅ Safe to close"),
        ]
    };
    let cmd = json!({"command": "cargo test"});
    let send = json!({"to": "a1", "message": "again"});
    let running = [
        start(
            "Bash",
            cmd.clone(),
            json!({"stdout": "", "backgroundTaskId": "b1"}),
        ),
        start(
            "Agent",
            json!({}),
            json!({"status": "async_launched", "agentId": "b1"}),
        ),
        start("Workflow", json!({}), json!({"status": "async_launched"})),
        start(
            "SendMessage",
            send,
            json!({"success": true, "resumedAgentId": "b1"}),
        ),
    ];
    let end = "<task-notification>\n<task-id>b1</task-id>\n<tool-use-id>t0</tool-use-id>\n<status>completed</status></task-notification>";
    for (i, lines) in running.iter().enumerate() {
        assert_eq!(
            why("moved", lines),
            "left something running in the background"
        );
        let mut lines = lines.clone();
        lines.extend([you(end), says("✅ Safe to close")]);
        // The workflow has no id of its own to go by.
        assert_eq!(read("moved", &lines).is_ok(), i != 2);
    }
    let mut lines = running[0].clone();
    lines.extend([
        call("t2", "TaskStop", json!({"task_id": "b1"})),
        result("t2"),
        says("✅ Safe to close"),
    ]);
    assert!(read("stopped", &lines).is_ok());
    for done in [
        json!({"stdout": "ok"}),
        json!({"status": "completed", "agentId": "b1"}),
    ] {
        assert!(read("done", &start("Agent", cmd.clone(), done)).is_ok());
    }
}

#[test]
fn safe_to_close_counts_only_as_the_verdict() {
    let asks = |reply: &str| {
        let w = Word {
            reply: reply.into(),
            ..Word::default()
        };
        open_question(&w, &[12])
    };
    for not in [
        "Not ✅ Safe to close yet: the migration still has to run on the Mac.",
        "I'll mark it ✅ Safe to close after the deploy finishes.",
        "Don't treat this as ✅ Safe to close. The email has not been sent.",
        "✅ Safe to close after the deploy finishes",
        "✅ Safe to close, but not before the migration has run",
        "✅ Safe to close once #13 merges",
        "✅ Safe to close, though the email still has to go out.",
        "✅ Safe to close, pending your review.",
        "✅ Safe to close. Not before the deploy finishes, mind.",
        "✅ Safe to close: no.",
        "✅ Safe to close. Reply 1 or 2 for the follow-up.",
        "The test imports from that worktree, so remove it only once #13 is settled.\n\n✅ Safe to close",
    ] {
        assert!(asks(not).is_some(), "{not}");
    }
    for yes in [
        "**✅ Safe to close.** The findings are on the PR.",
        "✅ **Safe to close**",
        "✅ Safe to close. No edits made.",
        "- ✅ Safe to close: #12 merged and nothing is running",
        "✅ Safe to close once #12 merges",
    ] {
        assert_eq!(asks(yes), None, "{yes}");
    }
}

#[test]
fn a_wakeup_outlasts_your_next_message_until_its_time() {
    let line = |mut v: Value, at: &str| {
        v["timestamp"] = json!(format!("2026-12-21T{at}Z"));
        v
    };
    let wake = call("t1", "ScheduleWakeup", json!({"delaySeconds": 900}));
    let talk = |at| {
        [
            line(you("go"), "10:00:00"),
            line(wake.clone(), "10:00:01"),
            result("t1"),
            says("Later."),
            line(you("thanks"), at),
            says("✅ Safe to close"),
        ]
    };
    assert_eq!(
        why("soon", &talk("10:05:00")),
        "is set to carry on by itself later"
    );
    assert!(read("after", &talk("10:20:00")).is_ok());
}
