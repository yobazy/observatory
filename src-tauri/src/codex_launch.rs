//! How nebula starts Codex on this machine. Since Codex 0.178 `codex` is a
//! front end to a shared background server, which runs the hooks without
//! nebula's environment, so nebula never hears a thread's session id
//! (nebula#221). A thread it put to sleep then woke as a new, blank Codex:
//! the Read view still showed the old conversation, and what you sent went
//! to one that had never seen it.
//!
//! So nebula's Codex program points at a small launcher, put in its settings
//! beside Run free's (run_free_launch.rs). It starts Codex with its own
//! server (`--no-daemon`), where the hooks reach nebula again. For a thread
//! from before that, nebula has no id to resume by: the one found from its
//! log (codex_find.rs) is noted beside the launcher, which resumes it.

use crate::scope_guard::quote;
use std::path::{Path, PathBuf};

/// The launcher's file name, beside the Run free one.
pub const LAUNCHER: &str = "codex-launch";
/// The folder of found session ids, one file per thread, beside it.
const FOUND: &str = "codex-sessions";

/// Whether Codex has been used here: without it nebula keeps its own
/// "not found" for it.
pub fn used() -> bool {
    crate::codex_log::sessions_root().is_some_and(|s| s.is_dir())
}

/// The launcher script, for the found ids in `found`, starting `codex`
/// (yours, when you set one). Anything that isn't a thread's start (nebula
/// asking for its version) goes through as it was, and so does a Codex too
/// old for `--no-daemon`, whose hooks work without it.
pub fn script(found: &Path, codex: &str) -> String {
    format!(
        r#"#!/bin/sh
# Observatory: how nebula starts Codex, so its hooks reach nebula and a
# thread that was asleep wakes in its own conversation (nebula#221).
found={found}
[ -n "$NEBULA_AGENT_ID" ] || exec {codex} "$@"
if [ "$1" != resume ] && [ -r "$found/$NEBULA_AGENT_ID" ]; then
  id=$(cat "$found/$NEBULA_AGENT_ID")
  # Only while its log is there: resuming one that's gone would fail.
  if [ -n "$id" ] && [ -n "$(find "${{CODEX_HOME:-$HOME/.codex}}/sessions" -name "rollout-*-$id.jsonl" 2>/dev/null)" ]; then
    set -- resume "$id" --cd "$PWD" "$@"
  fi
fi
if {codex} --help </dev/null 2>/dev/null | grep -q -e --no-daemon; then
  set -- --no-daemon "$@"
fi
exec {codex} "$@"
"#,
        found = quote(&found.to_string_lossy()),
        codex = if codex == "codex" {
            codex.to_string()
        } else {
            quote(codex)
        },
    )
}

/// Where the launcher beside `config` looks for found ids.
pub fn found_dir(config: &Path) -> PathBuf {
    config.with_file_name(FOUND)
}

/// The session noted for `agent`'s thread.
pub fn noted(dir: &Path, agent: &str) -> Option<String> {
    let text = std::fs::read_to_string(dir.join(plain(agent).then_some(agent)?)).ok()?;
    let id = text.trim();
    plain(id).then(|| id.to_string())
}

/// Whether `s` is an id and no path: letters, digits and dashes.
fn plain(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

/// Note that `agent`'s thread is Codex session `session`, for the launcher.
pub fn note(dir: &Path, agent: &str, session: &str) -> Result<(), String> {
    if !plain(agent) || !plain(session) {
        return Err("not a thread's id".into());
    }
    crate::permission_hooks::write_atomic(&dir.join(agent), session)
}

#[cfg(test)]
#[path = "codex_launch_tests.rs"]
mod tests;
