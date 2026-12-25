//! waiting.rs: what counts as a message a thread hasn't taken up. The lines
//! are those of real logs, their words made up.

use crate::autoclean::word::last_word;
use serde_json::{json, Value};

const WAITS: &str = "has a message it hasn't taken up";

fn put(at: &str, said: Option<&str>) -> Value {
    let mut l = json!({"type": "queue-operation", "operation": "enqueue", "timestamp": at, "sessionId": "s1"});
    if let Some(said) = said {
        l["content"] = json!(said);
    }
    l
}
fn dequeue(at: &str) -> Value {
    json!({"type": "queue-operation", "operation": "dequeue", "timestamp": at, "sessionId": "s1"})
}
fn remove(at: &str, said: &str) -> Value {
    json!({"type": "queue-operation", "operation": "remove", "timestamp": at, "sessionId": "s1",
        "content": said, "reason": "absorbed_mid_turn", "commandUuid": "c1", "deliveryId": "d1"})
}
fn shown(at: &str, said: &str) -> Value {
    json!({"type": "system", "subtype": "informational", "level": "notice", "isMeta": false, "timestamp": at, "content": said})
}
fn idle(at: &str, name: &str) -> Value {
    shown(
        at,
        &format!("{name} is idle — finished a turn at 16:12 · «**The cart adds up**»"),
    )
}
fn started(at: &str, how: &str) -> Value {
    json!({"type": "attachment", "timestamp": at, "attachment": {"type": "hook_success",
        "hookName": format!("SessionStart:{how}"), "hookEvent": "SessionStart", "exitCode": 0, "durationMs": 69}})
}
fn you(at: &str, said: &str) -> Value {
    json!({"type": "user", "timestamp": at, "message": {"content": said}})
}
fn done(at: &str) -> Value {
    json!({"type": "assistant", "timestamp": at, "message": {"content": [{"type": "text", "text": "Fixed.\n\n✅ Safe to close"}]}})
}
fn news(job: &str, status: &str) -> String {
    format!("<task-notification>\n<task-id>{job}</task-id>\n<status>{status}</status>\n<summary>Background command \"npm test\"</summary>\n</task-notification>")
}
/// How a message from another thread reads once it's taken up.
fn mail(said: &str) -> String {
    format!("<cross-session-message from=\"uds:/run/cc/1.sock\" from-name=\"Cart\">\n{said}\n</cross-session-message>")
}

const FIRST: &str = "2026-12-01T10:00:00.000Z";
const T1: &str = "2026-12-01T11:00:00.001Z";
const T1_SHOWN: &str = "2026-12-01T11:00:00.000Z";
const T2: &str = "2026-12-01T11:30:00.003Z";
const T2_SHOWN: &str = "2026-12-01T11:30:00.000Z";
const UP: &str = "2026-12-01T14:00:00.000Z";
const LAST: &str = "2026-12-01T14:00:05.000Z";

/// Whether the thread still has something waiting, after a first turn, these
/// lines, and a last turn that ends on "Safe to close".
fn waits(name: &str, lines: &[Value]) -> bool {
    let file =
        std::env::temp_dir().join(format!("obs-waiting-{name}-{}.jsonl", std::process::id()));
    let before = [you(FIRST, "fix the cart"), done(FIRST)];
    let after = [you(LAST, "carry on"), done(LAST)];
    let all = before.iter().chain(lines).chain(&after);
    std::fs::write(&file, all.map(|l| format!("{l}\n")).collect::<String>()).unwrap();
    let got = last_word(&file, false);
    let _ = std::fs::remove_file(&file);
    match got {
        Ok(_) => false,
        Err(why) => {
            assert_eq!(why, WAITS, "{name}");
            true
        }
    }
}

/// The log that held 13 folders: notices that threads it asked about were
/// idle, queued without a text while it worked, and pc out of memory before
/// it got to them. A real message without a text, between them, was read.
#[test]
fn notices_the_last_process_never_got_to_dont_wait_once_the_next_took_over() {
    let read = mail("The list stays as it is.");
    let mut lines = vec![
        put(T1, None),
        idle(T1_SHOWN, "Review the cart"),
        put(T2, None),
        shown(
            T2_SHOWN,
            "Review the list exited at 16:30 before going idle.",
        ),
        put("2026-12-01T11:40:00.000Z", None),
        remove("2026-12-01T11:40:12.000Z", &read),
        json!({"type": "attachment", "timestamp": "2026-12-01T11:40:00.000Z", "attachment": {"type": "queued_command", "commandMode": "prompt", "prompt": read}}),
    ];
    // Until then they may yet be taken up.
    assert!(waits("idle-before", &lines));
    lines.push(started(UP, "resume"));
    assert!(!waits("idle", &lines));
}

/// The next process says what became of the jobs, and only that is taken up.
#[test]
fn news_of_jobs_the_last_process_never_got_to_doesnt_either() {
    let mut lines = vec![
        put(T1, Some(&news("b1", "killed"))),
        put(T1, Some(&news("b2", "killed"))),
        put(
            "2026-12-01T13:59:59.900Z",
            Some(&news("b2</task-id>\n<task-id>b1", "stopped")),
        ),
        dequeue("2026-12-01T14:00:00.100Z"),
    ];
    assert!(waits("news-before", &lines));
    lines.push(started("2026-12-01T14:00:00.050Z", "resume"));
    assert!(!waits("news", &lines));
}

#[test]
fn a_message_the_last_process_never_got_to_still_waits() {
    let unread = "<task-notification>\n<task-type>queued-remote-notifications</task-type>\n<summary>1 unread notification (message from another Claude session: 1)</summary>\n</task-notification>";
    let asks = "A process claiming the address uds:/run/cc/1.sock asked to be told when this session is next idle.";
    for (name, lines) in [
        ("yours", vec![put(T1, Some("also the docs"))]),
        // From another thread, which the log has no text of.
        ("mail", vec![put(T1, None)]),
        ("mail-asks", vec![put(T1, None), shown(T1, asks)]),
        // A notice in the log that isn't this one's.
        ("mail-late", vec![put(T1, None), idle(T2, "Cart")]),
        (
            "mail-early",
            vec![put(T1, None), idle("2026-12-01T10:59:59.000Z", "Cart")],
        ),
        // Both within a moment: either may be the message.
        (
            "both",
            vec![put(T1, None), put(T1, None), idle(T1_SHOWN, "Cart")],
        ),
        ("unread", vec![put(T1, Some(unread))]),
        ("odd", vec![put(T1, Some(""))]),
        // Its text says so, not the CLI.
        (
            "quotes",
            vec![
                put(T1, Some("Cart is idle — finished a turn at 16:12")),
                idle(T1_SHOWN, "Cart"),
            ],
        ),
    ] {
        let mut lines = lines;
        lines.push(started(UP, "resume"));
        assert!(waits(name, &lines), "{name}");
    }
    let mut picture = put(T1, None);
    picture["content"] = json!([{"type": "image"}]);
    let lines = [picture, idle(T1_SHOWN, "Cart"), started(UP, "resume")];
    assert!(waits("picture", &lines));
}

#[test]
fn only_a_process_taking_the_conversation_up_ends_the_wait() {
    let gone = [
        vec![put(T1, None), idle(T1_SHOWN, "Cart")],
        vec![put(T1, Some(&news("b1", "completed")))],
    ];
    for lines in gone {
        assert!(waits("none", &lines));
        for how in ["compact", "startup", "clear"] {
            let mut lines = lines.clone();
            lines.push(started(UP, how));
            assert!(waits(how, &lines), "{how}");
        }
    }
    // Queued by the new process itself, or after.
    let own = [
        put("2026-12-01T13:59:59.900Z", Some(&news("b1", "stopped"))),
        started(UP, "resume"),
    ];
    assert!(waits("own", &own));
    let later = [
        started(UP, "resume"),
        put("2026-12-01T14:00:01.000Z", Some(&news("b1", "completed"))),
    ];
    assert!(waits("later", &later));
}

#[test]
fn a_message_isnt_taken_for_gone_while_something_else_may_be() {
    let up = || started(UP, "resume");
    let notice = || [put(T1, None), idle(T1_SHOWN, "Cart")];
    let docs = || put(T2, Some("also the docs"));
    // One went, and the log doesn't say which.
    for first in [true, false] {
        let mut lines = notice().to_vec();
        lines.insert(if first { 0 } else { 2 }, docs());
        lines.extend([dequeue(T2), up()]);
        assert!(waits("which", &lines));
        lines.insert(4, dequeue(T2));
        assert!(!waits("both-went", &lines));
    }
    // It does say it was the notice, or the news.
    let told =
        "[Cross-session idle notice] \"Cart\", which you asked to be notified about, is idle now.";
    let [a, b] = notice();
    let lines = [a, b, put(T2, None), remove(T2, told), up()];
    assert!(waits("told", &lines));
    let lines = [put(T2, None), remove(T2, &news("b1", "completed")), up()];
    assert!(waits("told-news", &lines));
    // The message itself, by its text, or as the one without.
    let lines = [docs(), put(T2, None), remove(T2, "also the docs"), up()];
    assert!(waits("by-text", &lines));
    let lines = [put(T1, None), docs(), remove(T2, &mail("Done.")), up()];
    assert!(waits("by-none", &lines));
    let lines = [
        put(T1, None),
        docs(),
        remove(T2, &mail("Done.")),
        dequeue(T2),
    ];
    assert!(!waits("all", &lines));
    let all = json!({"type": "queue-operation", "operation": "popAll", "timestamp": T2});
    assert!(!waits("pop-all", &[put(T1, None), docs(), all]));
}

#[test]
fn a_notice_is_told_apart_only_when_theres_no_doubt() {
    let up = || started(UP, "resume");
    // Of two that close either may be the message, so one taken up later
    // leaves the other.
    let mut lines = vec![put(T1, None), put(T1, None), idle(T1_SHOWN, "Cart"), up()];
    lines.push(dequeue("2026-12-01T14:00:01.000Z"));
    assert!(waits("two", &lines));
    // Its line is logged before its place in the queue, never after.
    let after = idle("2026-12-01T11:00:00.050Z", "Cart");
    assert!(waits("after", &[put(T1, None), after, up()]));
    // Nothing says when it was queued.
    let mut undated = put(T1, Some(&news("b1", "completed")));
    undated.as_object_mut().unwrap().remove("timestamp");
    assert!(waits("undated", &[undated, up()]));
}
