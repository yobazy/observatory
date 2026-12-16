//! A lead's long waits: events, your messages and other threads' `nebula
//! ask` questions all queue behind a lead's turn, so a foreground command
//! that runs for minutes makes it look hung. A Bash call that asks for a
//! timeout past `MAX_WAIT_MS` is refused; the background, Claude Code's
//! two-minute default and a `nebula ask --timeout 120` all fit.

use super::Verdict;
use serde_json::Value;

/// The longest foreground command a lead may run, in ms (`LEAD_MAX_WAIT_MS`
/// in src/nebula/leadLevel.ts, which the lead's prompt quotes).
pub const MAX_WAIT_MS: u64 = 180_000;

/// The refusal for a lead's Bash call that would hold its turn too long, or
/// else what `then` says.
pub fn or(input: &Value, then: impl FnOnce() -> Verdict) -> Verdict {
    let background = input.get("run_in_background").and_then(Value::as_bool) == Some(true);
    let timeout = input.get("timeout").and_then(Value::as_u64).unwrap_or(0);
    if background || timeout <= MAX_WAIT_MS {
        return then();
    }
    Verdict::Deny(format!(
        "A lead stays reachable: events, messages and questions wait while its command runs. Keep a foreground command under {} minutes; run a slow one with run_in_background, or give it to a task.",
        MAX_WAIT_MS / 60_000
    ))
}
