//! How a thread gets its token and the `observatory` command: a SessionStart
//! hook in each worktree's `.claude/settings.local.json`, tagged
//! `_observatoryAgentEnv` with the build and merged in beside every other
//! hook, put there whenever the guard's hook is (scope_guard.rs `sync`). In a
//! nebula session Claude Code gives the hook `$CLAUDE_ENV_FILE`, a script it
//! runs before each Bash call; the hook runs this binary with `--agent-env`,
//! which adds two lines to it: the token in `OBSERVATORY_AGENT_TOKEN`, and
//! the app's `bin` folder at the front of PATH. The token is in neither the
//! settings file nor the hook's command.

use super::{bin_dir, install_script, token, TOKEN_VAR};
use crate::scope_guard::quote;
use serde_json::{json, Map, Value};
use std::path::Path;

/// The flag the hook runs this binary with.
pub const FLAG: &str = "--agent-env";
const MARK: &str = "_observatoryAgentEnv";
const SETTINGS: &str = ".claude/settings.local.json";
const EVENT: &str = "SessionStart";

/// The hook's command: inert outside nebula sessions and without an env
/// file, and never failing the session's start.
pub fn hook_command(exe: &str) -> String {
    format!(
        "[ -n \"$NEBULA_AGENT_ID\" ] && [ -n \"$CLAUDE_ENV_FILE\" ] || exit 0; {} {FLAG} >> \"$CLAUDE_ENV_FILE\" 2>/dev/null; exit 0",
        quote(exe)
    )
}

/// The lines added to the session's env file.
pub fn exports(token: &str, bin: &Path) -> String {
    format!(
        "export {TOKEN_VAR}={}\nexport PATH={}:\"$PATH\"\n",
        quote(token),
        quote(&bin.to_string_lossy())
    )
}

/// `--agent-env`: the lines, for the hook to add.
pub fn run_cli() -> i32 {
    if let Ok(exe) = std::env::current_exe() {
        let _ = install_script(&bin_dir(), &exe);
        // Its full builds take turns with other threads' (S153).
        let _ = crate::load::install_cargo(&bin_dir(), &exe);
        // And its test runs, servers and browsers wait for room.
        let _ = crate::load::install_js(&bin_dir(), &exe);
    }
    match token() {
        Ok(t) => {
            print!("{}", exports(&t, &bin_dir()));
            0
        }
        Err(e) => {
            eprintln!("observatory: {e}");
            1
        }
    }
}

/// `settings` with this build's hook taken out, and put back with `command`
/// when given. Every other hook is left as it was.
pub fn with_hook(
    mut settings: Map<String, Value>,
    build: &str,
    command: Option<&str>,
) -> Result<Map<String, Value>, String> {
    let hooks = settings.entry("hooks").or_insert_with(|| json!({}));
    let Some(hooks) = hooks.as_object_mut() else {
        return Err("its hooks aren't an object".into());
    };
    let list = hooks.entry(EVENT).or_insert_with(|| json!([]));
    let Some(list) = list.as_array_mut() else {
        return Err(format!("its {EVENT} hooks aren't a list"));
    };
    list.retain(|g| g.get(MARK).and_then(Value::as_str) != Some(build));
    if let Some(command) = command {
        list.push(json!({ MARK: build, "hooks": [{ "type": "command", "command": command, "timeout": 5 }] }));
    }
    if list.is_empty() {
        hooks.remove(EVENT);
    }
    if hooks.is_empty() {
        settings.remove("hooks");
    }
    Ok(settings)
}

/// Put the hook in a checkout's settings, leaving the file alone when that
/// changes nothing, or when it isn't a JSON object (the guard's sync says
/// so already). A checkout whose folder is gone is skipped.
fn rewrite(checkout: &Path, build: &str, command: &str) -> Result<(), String> {
    if !checkout.is_dir() {
        return Ok(());
    }
    let path = checkout.join(SETTINGS);
    let now = match std::fs::read_to_string(&path) {
        Ok(text) => match serde_json::from_str::<Value>(&text) {
            Ok(Value::Object(m)) => m,
            _ => return Ok(()),
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Map::new(),
        Err(e) => return Err(e.to_string()),
    };
    let next = with_hook(now.clone(), build, Some(command))?;
    if next == now {
        return Ok(());
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string_pretty(&Value::Object(next)).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.observatory-env-tmp");
    std::fs::write(&tmp, text + "\n").map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

/// The hook in each worktree, for this binary at `exe`. A file it can't
/// write is left for the next sync: the guard's own sync reports it.
pub fn sync(worktrees: &[String], build: &str, exe: &str) {
    let command = hook_command(exe);
    for w in worktrees {
        let _ = rewrite(Path::new(w), build, &command);
    }
}
