//! How nebula starts Gemini (Antigravity CLI, `agy`) on this machine.
//!
//! Like Claude's Run free launcher (`run_free_launch.rs`) and Codex's session
//! launcher (`codex_launch.rs`), nebula's `gemini` harness program points at a
//! small wrapper script beside `permissions.json` when Gemini is configured:
//!
//! - In a Run free project's folder, it starts `agy` with
//!   `--dangerously-skip-permissions` so tool calls run without prompting.
//! - When a thread wakes after sleeping, if its Antigravity conversation ID
//!   was recorded (by our `SessionStart` hook in `~/.gemini/config/hooks.json`
//!   or discovered by `gemini_find.rs`) and its transcript file still exists,
//!   it passes `--resume <id>` so the thread continues in its own conversation.

use crate::cli_files::{json_object, json_text, update_file};
use crate::run_free_launch::{FLAG as RUN_FREE_FLAG, YES as RUN_FREE_YES};
use crate::scope_guard::{home, quote};
use serde_json::{json, Map, Value};
use std::io::Read;
use std::path::{Path, PathBuf};

/// The launcher's file name, beside the Run free and Codex ones.
pub const LAUNCHER: &str = "gemini-launch";
/// CLI flag invoked by Antigravity's `SessionStart` hook to record a thread's
/// conversation ID under `gemini-sessions/<NEBULA_AGENT_ID>`.
pub const SESSION_HOOK_FLAG: &str = "--gemini-session-hook";
/// The folder of noted conversation IDs, one file per thread, beside `permissions.json`.
const FOUND: &str = "gemini-sessions";
/// Key in `~/.gemini/config/hooks.json` owned by Observatory.
const HOOK_KEY: &str = "observatory-session";

/// Where Antigravity CLI keeps its local data (`$AGY_DIR` or `~/.gemini/antigravity-cli`).
pub fn cli_root() -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os("AGY_DIR") {
        if !dir.is_empty() {
            return Some(PathBuf::from(dir));
        }
    }
    Some(home().join(".gemini/antigravity-cli"))
}

/// Where Antigravity CLI stores conversation brain directories (`<cli_root>/brain`).
pub fn brain_root() -> Option<PathBuf> {
    Some(cli_root()?.join("brain"))
}

/// Antigravity CLI's global `hooks.json` (`~/.gemini/config/hooks.json`).
pub fn hooks_path() -> PathBuf {
    home().join(".gemini/config/hooks.json")
}

/// Whether Antigravity CLI has been used on this machine.
pub fn used() -> bool {
    cli_root().is_some_and(|p| p.is_dir())
}

/// The launcher script, wrapping `agy` (the user's configured program).
pub fn script(exe: &Path, config: &Path, found: &Path, limit: u32, agy: &str) -> String {
    format!(
        r#"#!/bin/sh
# Observatory: how nebula starts Gemini (Antigravity CLI), so a Run free
# project skips tool prompts and a sleeping thread wakes in its conversation.
exe={exe}
config={config}
found={found}
[ -n "$NEBULA_AGENT_ID" ] || exec {agy} "$@"
resuming=
for a in "$@"; do
  case "$a" in
    -r|--resume|--conversation|-c|--continue) resuming=1 ;;
  esac
done
if [ -z "$resuming" ] && [ -r "$found/$NEBULA_AGENT_ID" ]; then
  id=$(cat "$found/$NEBULA_AGENT_ID")
  if [ -n "$id" ] && [ -r "${{AGY_DIR:-$HOME/.gemini/antigravity-cli}}/brain/$id/.system_generated/logs/transcript.jsonl" ]; then
    set -- --resume "$id" "$@"
  fi
fi
answer=
reply=$(mktemp "${{TMPDIR:-/tmp}}/run-free-gemini.XXXXXX" 2>/dev/null) || reply=
if [ -n "$reply" ] && [ -x "$exe" ]; then
  "$exe" {RUN_FREE_FLAG} --config "$config" -- "$@" </dev/null >"$reply" 2>/dev/null &
  asker=$!
  (sleep {limit}; kill "$asker") </dev/null >/dev/null 2>&1 &
  timer=$!
  wait "$asker" 2>/dev/null
  kill "$timer" 2>/dev/null
  answer=$(cat "$reply")
fi
[ -n "$reply" ] && rm -f "$reply"
case "$answer" in
  "{RUN_FREE_YES} "/*)
    OBSERVATORY_RUN_FREE_ROOT=${{answer#"{RUN_FREE_YES} "}}
    export OBSERVATORY_RUN_FREE_ROOT
    set -- --dangerously-skip-permissions "$@" ;;
esac
exec {agy} "$@"
"#,
        exe = quote(&exe.to_string_lossy()),
        config = quote(&config.to_string_lossy()),
        found = quote(&found.to_string_lossy()),
        agy = if agy == "agy" {
            agy.to_string()
        } else {
            quote(agy)
        },
    )
}

/// Where the launcher beside `config` looks for noted conversation IDs.
pub fn found_dir(config: &Path) -> PathBuf {
    config.with_file_name(FOUND)
}

/// Whether `s` is a plain ID (letters, digits, dashes, underscores) and no path.
fn plain(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 128
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// The conversation ID noted for `agent`'s thread.
pub fn noted(dir: &Path, agent: &str) -> Option<String> {
    let text = std::fs::read_to_string(dir.join(plain(agent).then_some(agent)?)).ok()?;
    let id = text.trim();
    plain(id).then(|| id.to_string())
}

/// Note that `agent`'s thread is Antigravity conversation `session`.
pub fn note(dir: &Path, agent: &str, session: &str) -> Result<(), String> {
    if !plain(agent) || !plain(session) {
        return Err("not a thread's id".into());
    }
    crate::permission_hooks::write_atomic(&dir.join(agent), session)
}

/// The shell command for Antigravity's `SessionStart` hook.
pub fn session_hook_command(exe: &Path, found: &Path) -> String {
    format!(
        "[ -n \"$NEBULA_AGENT_ID\" ] || {{ printf '{{}}'; exit 0; }}; {} {SESSION_HOOK_FLAG} --found {}",
        quote(&exe.to_string_lossy()),
        quote(&found.to_string_lossy()),
    )
}

/// Install or update Observatory's `SessionStart` hook in `hooks_file`,
/// preserving every other hook entry.
pub fn sync_session_hook_at(hooks_file: &Path, exe: &Path, found: &Path) -> Result<(), String> {
    let path = std::fs::canonicalize(hooks_file).unwrap_or_else(|_| hooks_file.to_path_buf());
    let cmd = session_hook_command(exe, found);
    let entry = json!({
        "SessionStart": [
            {
                "type": "command",
                "command": cmd,
                "timeout": 5
            }
        ]
    });
    update_file(&path, |text| {
        let mut root: Map<String, Value> = json_object(&path, text)?.unwrap_or_default();
        if root.get(HOOK_KEY) == Some(&entry) {
            return Ok(None);
        }
        root.insert(HOOK_KEY.into(), entry.clone());
        json_text(root).map(Some)
    })
    .map(|_| ())
}

/// Install Observatory's `SessionStart` hook in `~/.gemini/config/hooks.json`.
pub fn sync_session_hook(exe: &Path, found: &Path) -> Result<(), String> {
    sync_session_hook_at(&hooks_path(), exe, found)
}

/// `--gemini-session-hook --found <dir>`: reads Antigravity's `SessionStart`
/// JSON from stdin, notes `conversationId` for `$NEBULA_AGENT_ID`, and prints `{}`.
pub fn run_session_hook_cli(args: &[String]) -> i32 {
    let mut found = None;
    let mut it = args.iter();
    while let Some(a) = it.next() {
        if a == "--found" {
            found = it.next().map(PathBuf::from);
        }
    }
    let mut input = String::new();
    let _ = std::io::stdin().read_to_string(&mut input);
    if let (Some(dir), Ok(agent)) = (found, std::env::var("NEBULA_AGENT_ID")) {
        if let Ok(v) = serde_json::from_str::<Value>(&input) {
            if let Some(cid) = v.get("conversationId").and_then(Value::as_str) {
                let _ = note(&dir, &agent, cid);
            }
        }
    }
    println!("{{}}");
    0
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!(
            "observatory-gemini-launch-{tag}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn script_passes_resume_and_dangerously_skip_permissions() {
        let s = script(
            Path::new("/opt/obs"),
            Path::new("/cfg/permissions.json"),
            Path::new("/cfg/gemini-sessions"),
            5,
            "/usr/local/bin/agy",
        );
        assert!(s.contains("--resume \"$id\""));
        assert!(s.contains("--dangerously-skip-permissions"));
        assert!(s.contains("'/usr/local/bin/agy'"));
    }

    #[test]
    fn note_and_read_roundtrip() {
        let d = scratch("note");
        note(&d, "01AGENT", "c1f9c7c1-adb8-45eb-9707-d78860b43e95").unwrap();
        assert_eq!(
            noted(&d, "01AGENT").as_deref(),
            Some("c1f9c7c1-adb8-45eb-9707-d78860b43e95")
        );
        assert!(note(&d, "../bad", "ok").is_err());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn sync_session_hook_preserves_other_hooks() {
        let d = scratch("hooks");
        let hooks = d.join("hooks.json");
        std::fs::write(&hooks, r#"{ "other": { "Stop": [] } }"#).unwrap();
        sync_session_hook_at(&hooks, Path::new("/opt/obs"), Path::new("/cfg/s")).unwrap();
        let v: Value = serde_json::from_str(&std::fs::read_to_string(&hooks).unwrap()).unwrap();
        assert!(v.get("other").is_some());
        assert!(v["observatory-session"]["SessionStart"][0]["command"]
            .as_str()
            .unwrap()
            .contains(SESSION_HOOK_FLAG));
        let _ = std::fs::remove_dir_all(&d);
    }
}
