//! `observatory spawn` (S138) as the guard judges it: a spawn, as `nebula
//! spawn` is, though the thread starts on another machine.

use super::tests::{call, fleet, is_deny};
use super::*;

const HAND_OFF_TEXT: &str =
    "For work outside this thread's project, ask the top lead: nebula ask Lead \"<what you need>\".";

#[test]
fn a_task_thread_starts_one_elsewhere_only_in_its_own_project() {
    let run = |cmd: &str| call("t1", "Bash", json!({ "command": cmd }));
    for ok in [
        "observatory spawn --on pc --project shop \"write the tests\"",
        "observatory spawn --on=pc --project=Shop --worktree tests write the tests",
        "observatory machines",
        "observatory projects --on pc",
    ] {
        assert_eq!(run(ok), Verdict::Allow, "{ok}");
    }
    assert_eq!(
        run("observatory spawn --on pc --project billing \"fix invoices\""),
        Verdict::Deny(format!(
            "Leaving shop: `observatory spawn --project billing` would start a thread outside shop. {HAND_OFF_TEXT}"
        ))
    );
    assert!(is_deny(&run(
        "cd /tmp && observatory spawn --on pc --project=billing x"
    )));
}

#[test]
fn a_lead_is_refused_it_and_the_top_lead_may() {
    let lead = call(
        "lead-shop",
        "Bash",
        json!({ "command": "observatory spawn --on pc --project shop \"fix it\"" }),
    );
    assert_eq!(
        lead,
        Verdict::Deny("A lead doesn't run `observatory spawn`: Observatory starts and sends for it, within its level. Write an action line instead.".into())
    );
    // Reading what's there is fine for a lead.
    assert_eq!(
        call(
            "lead-shop",
            "Bash",
            json!({ "command": "observatory projects --on pc" })
        ),
        Verdict::Allow
    );
    assert_eq!(
        call(
            "top",
            "Bash",
            json!({ "command": "observatory spawn --on pc --project billing x" })
        ),
        Verdict::Allow
    );
}

#[test]
fn an_allowed_one_writes_a_spawn_log_line_and_a_traffic_line() {
    let all = fleet();
    let me = all.get("t1").unwrap();
    let got = records(
        &all,
        me,
        "Bash",
        &json!({ "command": "observatory spawn --on pc --project shop --kind codex --model gpt-6 --effort low \"write  the tests\"" }),
        1_795_000_000,
    );
    assert_eq!(
        got[0],
        Record {
            log: SPAWNS,
            line: "2026-11-18T11:06:40Z t1 p-shop w-fix write the tests".into(),
        }
    );
    assert_eq!(got.len(), 2);
    assert_eq!(got[1].log, traffic::LOG);
    // Its other commands are no spawn.
    assert!(records(
        &all,
        me,
        "Bash",
        &json!({ "command": "observatory machines" }),
        0
    )
    .is_empty());
}
