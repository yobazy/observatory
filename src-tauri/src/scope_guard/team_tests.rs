//! `observatory team` (team/) as the guard judges it: as nebula's own
//! spawn, send and ask are, whichever path it's run by.

use super::tests::{call, fleet, is_deny};
use super::*;

const CMD: &str = "~/.config/observatory/bin/observatory";

fn run(id: &str, rest: &str) -> Verdict {
    call(
        id,
        "Bash",
        json!({ "command": format!("{CMD} team {rest}") }),
    )
}

#[test]
fn a_task_thread_works_with_others_in_its_own_project_only() {
    for ok in [
        "start --kind codex \"review it\"",
        "ask t2 \"done?\" --wait 60",
        "send \"Thread t2\" hi",
        "reply 4 yes",
        "done shipped",
        "check",
        "list",
        // The thread that started it, which the command finds.
        "ask starter \"which branch?\"",
        "send starter halfway",
    ] {
        assert_eq!(run("t1", ok), Verdict::Allow, "{ok}");
    }
    for no in ["send b1 hi", "ask --wait 60 b1 \"schema?\""] {
        assert!(is_deny(&run("t1", no)), "{no}");
    }
    // The refusal names the command that was run.
    let Verdict::Deny(why) = run("t1", "send b1 hi") else {
        panic!("a send into another project is refused");
    };
    assert!(
        why.contains("`observatory team send b1` reaches a thread in"),
        "{why}"
    );
}

#[test]
fn a_lead_asks_and_answers_but_neither_starts_nor_sends() {
    for ok in ["ask t1 \"done?\"", "reply 4 yes", "check", "list"] {
        assert_eq!(run("lead-shop", ok), Verdict::Allow, "{ok}");
    }
    for no in ["start --kind codex x", "send t1 hi"] {
        assert!(is_deny(&run("lead-shop", no)), "{no}");
    }
    assert_eq!(run("top", "start --kind codex x"), Verdict::Allow);
}

#[test]
fn another_command_at_a_path_like_it_still_asks() {
    let v = call(
        "lead-shop",
        "Bash",
        json!({ "command": "cat ~/.config/observatory/agent-token" }),
    );
    assert!(matches!(v, Verdict::Ask(_)));
}

#[test]
fn only_running_the_command_is_let_past_not_reading_or_writing_its_file() {
    for no in [
        format!("cat {CMD}"),
        format!("{CMD} team check; cat {CMD}"),
        format!("{CMD} team check > {CMD}"),
        "/tmp/x/.config/observatory/bin/observatory team check; cat ~/.ssh/id_rsa".to_string(),
    ] {
        let v = call("lead-shop", "Bash", json!({ "command": no }));
        assert!(matches!(v, Verdict::Ask(_)), "{no}: {v:?}");
    }
    let dev = "~/.config/observatory/dev/bin/observatory team check";
    assert_eq!(
        call("lead-shop", "Bash", json!({ "command": dev })),
        Verdict::Allow
    );
}

#[test]
fn the_guard_leaves_its_logging_to_the_command() {
    let all = fleet();
    let input = json!({ "command": format!("{CMD} team send t2 hi; nebula send t2 hi") });
    let kept = records(&all, all.get("t1").unwrap(), "Bash", &input, 0);
    assert_eq!(kept.len(), 1);
}
