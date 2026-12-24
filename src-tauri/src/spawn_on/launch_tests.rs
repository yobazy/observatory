//! `observatory spawn --model --effort` (S139): a thread started on another
//! machine on a model and effort of its own, from the command's words to the
//! CreateAgent that machine's serve sends its daemon.

use super::cli::{parse, Ask};
use super::forward::spawn_body;
use crate::serve::spawn::{agent_body, check_launch, Ask as Served};
use serde_json::{json, Value};

/// The CreateAgent the serve sends for `line`, with `settings` as that
/// machine's Settings: through the command, the request and the serve.
fn sent(line: &str, settings: &Value) -> Result<Value, String> {
    let words: Vec<String> = line.split(' ').map(String::from).collect();
    let Ask::Spawn(spawn) = parse(&words)? else {
        panic!("not a spawn");
    };
    let served: Served = serde_json::from_value(spawn_body(&spawn)).unwrap();
    check_launch(
        &served.kind,
        served.model.as_deref(),
        served.effort.as_deref(),
    )?;
    Ok(agent_body(&served, "w1", "agent-1", settings))
}

#[test]
fn a_spawns_model_and_effort_reach_the_create_agent_over_settings() {
    let settings = json!({ "claude_model": "opus", "claude_effort": "high" });
    let got = sent(
        "spawn --on pc --project shop --model claude-sonnet-5-5 --effort low say hi",
        &settings,
    )
    .unwrap();
    assert_eq!(
        got,
        json!({
            "worktree": "w1",
            "name": "agent-1",
            "kind": "claude",
            "custom_harness": null,
            "model": "claude-sonnet-5-5",
            "effort": "low",
            "auto_title": true,
            "cloud_prompt": null,
            "starting_prompt": "say hi",
            "issue_url": null,
        })
    );
    // Without them, Settings' for the kind; one alone keeps the other's.
    let got = sent("spawn --on pc --project shop say hi", &settings).unwrap();
    assert_eq!(
        (&got["model"], &got["effort"]),
        (&json!("opus"), &json!("high"))
    );
    let got = sent(
        "spawn --on pc --project shop --effort=max say hi",
        &settings,
    )
    .unwrap();
    assert_eq!(
        (&got["model"], &got["effort"]),
        (&json!("opus"), &json!("max"))
    );
    let got = sent(
        "spawn --on pc --project shop --kind codex say hi",
        &json!({}),
    )
    .unwrap();
    assert_eq!(
        (&got["model"], &got["effort"]),
        (&Value::Null, &Value::Null)
    );
}

#[test]
fn an_effort_the_kind_doesnt_take_is_refused_with_its_levels() {
    let none = json!({});
    assert_eq!(
        sent("spawn --on pc --project shop --effort loud say hi", &none),
        Err("--effort for claude is low, medium, high, xhigh or max, not loud.".into())
    );
    assert_eq!(
        sent(
            "spawn --on pc --project shop --kind codex --effort max say hi",
            &none
        ),
        Err("--effort for codex is minimal, low, medium, high or xhigh, not max.".into())
    );
    assert_eq!(
        sent("spawn --on pc --project shop --model=-p say hi", &none),
        Err("--model takes one model id, like claude-sonnet-5-5 or sonnet, not -p.".into())
    );
}

#[test]
fn a_codex_thread_is_asked_for_its_close_verdict() {
    let prompt = |line: &str| {
        let got = sent(line, &json!({})).unwrap();
        got["starting_prompt"].as_str().unwrap().to_string()
    };
    let got = prompt("spawn --on pc --project shop --kind codex say hi");
    assert_eq!(got, crate::close_line::with_close_line("say hi", "codex"));
    assert!(got.starts_with("say hi\n\nEnd every reply with a close verdict"));
}
