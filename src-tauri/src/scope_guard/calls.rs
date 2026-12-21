//! The `nebula …` and `observatory …` calls in a shell command, for the guard
//! to judge and its logs to keep.

use super::{segments, words, Verdict};
use std::path::Path;

/// What a call through `observatory team` (team/) has as its `via`.
pub(super) const TEAM: &str = "observatory team";

/// The flags that take a value, as nebula's `spawn`, `ask` and `orchestrator` and `observatory spawn` take them.
const NEBULA_VALUED: &[&str] = &[
    "--kind",
    "--worktree",
    "--base",
    "--project",
    "--timeout",
    "--bytes",
    "--tab",
    "--model",
    "--effort",
    "--on",
    "--wait",
];

/// One `nebula …` in a command: its subcommand (`orchestrator spawn` reads as
/// `spawn`), the project it names, and its other words.
#[derive(Debug, PartialEq, Eq)]
pub(super) struct NebulaCall {
    /// `nebula`, `observatory` for its `spawn`, or TEAM for `observatory team`.
    pub via: String,
    pub sub: String,
    pub project: Option<String>,
    pub args: Vec<String>,
}

/// Every `nebula …` in a command, and `observatory spawn` (S138), which
/// starts a thread on another machine and is judged as `nebula spawn` is.
pub(super) fn nebula_calls(command: &str) -> Vec<NebulaCall> {
    let mut out = Vec::new();
    for seg in segments(command).into_iter().map(crate::load::past_turn) {
        let Some(at) = seg
            .iter()
            .position(|w| matches!(w.rsplit('/').next(), Some("nebula" | "observatory")))
        else {
            continue;
        };
        let mut via = seg[at].rsplit('/').next().unwrap_or_default().to_string();
        let mut rest = seg[at + 1..].iter();
        let Some(mut sub) = rest.next().cloned() else {
            continue;
        };
        if sub == "orchestrator" {
            let Some(s) = rest.next() else { continue };
            sub = s.clone();
        }
        if via == "observatory" && sub == "team" {
            let Some(s) = rest.next() else { continue };
            // Starting a thread is judged as nebula's own spawn is.
            sub = if s == "start" { "spawn" } else { s }.to_string();
            via = TEAM.to_string();
        } else if via == "observatory" && sub != "spawn" {
            continue;
        }
        let mut project = None;
        let mut args = Vec::new();
        while let Some(w) = rest.next() {
            if let Some((flag, value)) = w.split_once('=').filter(|(f, _)| f.starts_with("--")) {
                if flag == "--project" {
                    project = Some(value.to_string());
                }
            } else if NEBULA_VALUED.contains(&w.as_str()) {
                let value = rest.next().cloned();
                if w == "--project" {
                    project = value;
                }
            } else if !w.starts_with('-') {
                args.push(w.clone());
            }
        }
        out.push(NebulaCall {
            via,
            sub,
            project,
            args,
        });
    }
    out
}

/// A lead's `observatory team <sub>`: it asks, answers and reads its mail,
/// but starts and sends only through Observatory, as with nebula's own. The
/// top lead may start a thread.
pub(super) fn lead(command: &str, top: bool) -> Verdict {
    for c in nebula_calls(command).iter().filter(|c| c.via == TEAM) {
        if c.sub == "send" || (c.sub == "spawn" && !top) {
            let sub = if c.sub == "spawn" { "start" } else { "send" };
            return Verdict::Deny(format!(
                "A lead doesn't run `{TEAM} {sub}`: Observatory starts and sends for it, within its level. Write an action line instead."
            ));
        }
    }
    Verdict::Allow
}

/// Whether `command` runs the app's own command by its path, as threads are
/// told to type it: `word`, which is at `path`, is there only as the command
/// run. Running it isn't reading outside the project; anything else done to
/// that file (a `cat`, a redirect into it) still is.
pub(super) fn own_command(command: &str, word: &str, path: &Path, home: &Path) -> bool {
    let dir = home.join(".config/observatory");
    if path != dir.join("bin/observatory") && path != dir.join("dev/bin/observatory") {
        return false;
    }
    let run = segments(command)
        .into_iter()
        .map(crate::load::past_turn)
        .filter(|seg| seg.first().is_some_and(|w| w == word))
        .count();
    run > 0 && run == words(command).iter().filter(|w| *w == word).count()
}

/// `observatory team ask starter …`: the thread that started this one, which
/// is in its project. The command finds who that is and asks the guard again.
pub(super) fn to_starter(call: &NebulaCall) -> bool {
    call.via == TEAM
        && call
            .args
            .first()
            .is_some_and(|t| t.eq_ignore_ascii_case("starter"))
}
