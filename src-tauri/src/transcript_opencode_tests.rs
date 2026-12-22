use super::*;
use crate::opencode_log::tests::{Db, BASE};
use serde_json::{json, Value};

fn reading(db: &Db) -> Reading {
    Reading {
        log: db.path.clone(),
        opencode: Some(Source::new("ses_1")),
        ..Reading::default()
    }
}

fn kinds(r: &Reading) -> Vec<&'static str> {
    r.entries.iter().map(|e| e.kind).collect()
}

fn bash(state: Value) -> Value {
    json!({ "type": "tool", "tool": "bash", "state": state })
}

#[test]
fn an_opencode_thread_reads_as_a_conversation_and_its_steps_fill_in() {
    let db = Db::new("reads");
    db.message("msg_1", 0, json!({ "role": "user" }));
    db.part(
        "prt_1",
        "msg_1",
        BASE,
        json!({ "type": "text", "text": "hello" }),
    );
    db.message("msg_2", 1, json!({ "role": "assistant" }));
    db.part(
        "prt_2",
        "msg_2",
        BASE,
        json!({ "type": "reasoning", "text": "Name it first.", "time": { "start": BASE, "end": BASE + 2000 } }),
    );
    let asked = json!({ "status": "running", "input": { "command": "nebula rename Hello" } });
    db.part("prt_3", "msg_2", BASE, bash(asked));

    let mut r = reading(&db);
    r.catch_up().unwrap();
    assert_eq!(kinds(&r), ["you", "steps"]);
    assert_eq!(r.entries[1].steps[0].ok, None, "waiting on you to allow it");
    assert_eq!(
        r.entries[1].thought.as_ref().unwrap().text,
        "Name it first."
    );
    assert!(r.turn_ended_at.is_none());

    let ran = json!({ "status": "completed", "input": { "command": "nebula rename Hello" }, "output": "renamed", "metadata": { "exit": 0 } });
    db.part("prt_3", "msg_2", BASE + 5000, bash(ran));
    db.message(
        "msg_2",
        1,
        json!({ "role": "assistant", "finish": "tool-calls", "time": { "completed": BASE + 5000 } }),
    );
    r.catch_up().unwrap();
    assert_eq!(r.entries[1].steps[0].ok, Some(true));
    assert!(r.turn_ended_at.is_none(), "it answers after its calls");

    db.message(
        "msg_3",
        6,
        json!({ "role": "assistant", "finish": "stop", "time": { "completed": BASE + 7000 } }),
    );
    db.part(
        "prt_4",
        "msg_3",
        BASE + 7000,
        json!({ "type": "text", "text": "Hello" }),
    );
    r.catch_up().unwrap();
    assert_eq!(kinds(&r), ["you", "steps", "claude"]);
    assert_eq!(r.turn_ended_at, Some(BASE + 7000));
}

#[test]
fn stopping_it_leaves_the_call_interrupted_not_failed() {
    let db = Db::new("stopped");
    db.message("msg_1", 0, json!({ "role": "user" }));
    db.part(
        "prt_1",
        "msg_1",
        BASE,
        json!({ "type": "text", "text": "go" }),
    );
    db.message(
        "msg_2",
        1,
        json!({ "role": "assistant", "time": { "completed": BASE + 3000 },
            "error": { "name": "MessageAbortedError", "data": { "message": "Aborted" } } }),
    );
    let cut = json!({ "status": "error", "input": { "command": "touch proof.txt" },
        "error": "Tool execution aborted", "metadata": { "interrupted": true } });
    db.part("prt_2", "msg_2", BASE, bash(cut));
    let mut r = reading(&db);
    r.catch_up().unwrap();
    assert_eq!(kinds(&r), ["you", "steps", "stopped"]);
    assert!(r.entries[1].steps[0].interrupted);
    assert!(r.turn_ended_at.is_some());
}

#[test]
fn a_thread_the_database_has_nothing_of_is_not_found() {
    let db = Db::new("nothing");
    let gone = reading(&db).catch_up().unwrap_err();
    assert_eq!(gone.kind(), ErrorKind::NotFound);
}
