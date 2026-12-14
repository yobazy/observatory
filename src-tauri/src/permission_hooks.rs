//! Putting the permission hooks (permissions.rs) in your Claude settings
//! (`~/.claude/settings.json`, or `$CLAUDE_CONFIG_DIR`'s) and taking them out.
//!
//! - Run free needs a `PreToolUse` hook, before every tool call.
//! - Reviewer approves needs a `PermissionRequest` hook, which Claude Code runs
//!   only when it would otherwise ask you, so the judge sees just those calls.
//!
//! Each is there only while some project uses its level, and both run this
//! binary with `--permissions`, which tells them apart by the event.

use crate::permissions::{Config, ProjectRule, FLAG, LEVEL_FREE, LEVEL_REVIEW};
use crate::scope_guard::quote;
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};

/// Marks a hook group as this app's; its value is the build, so the
/// installed app and a dev build each keep their own.
const MARK: &str = "_observatoryPermissions";

/// Run free's check is quick; the judge gets its own time (permission_judge.rs)
/// with room to say "ask" before Claude Code gives up on the hook.
const PRE_TIMEOUT: u64 = 10;
const REQUEST_TIMEOUT: u64 = 90;

fn build() -> &'static str {
    if cfg!(debug_assertions) {
        "dev"
    } else {
        "app"
    }
}

/// The hook's command: inert outside nebula threads, and silent when the app
/// can't run (moved, deleted), so the usual prompt shows.
pub fn hook_command(exe: &str, config: &str) -> String {
    format!(
        "[ -n \"$NEBULA_AGENT_ID\" ] || exit 0; {} {FLAG} --config {} || exit 0",
        quote(exe),
        quote(config)
    )
}

/// `settings` with this build's group for `event` taken out, and `command`
/// put in when given. Every other setting and hook is left as it was.
pub fn with_hook(
    mut settings: Map<String, Value>,
    event: &str,
    build: &str,
    command: Option<&str>,
    timeout: u64,
) -> Result<Map<String, Value>, String> {
    let hooks = settings.entry("hooks").or_insert_with(|| json!({}));
    let Some(hooks) = hooks.as_object_mut() else {
        return Err("its hooks aren't an object".into());
    };
    let groups = hooks.entry(event).or_insert_with(|| json!([]));
    let Some(groups) = groups.as_array_mut() else {
        return Err(format!("its {event} hooks aren't a list"));
    };
    groups.retain(|g| g.get(MARK).and_then(Value::as_str) != Some(build));
    if let Some(command) = command {
        groups.push(json!({ MARK: build, "matcher": "*", "hooks": [{ "type": "command", "command": command, "timeout": timeout }] }));
    }
    if groups.is_empty() {
        hooks.remove(event);
    }
    if hooks.is_empty() {
        settings.remove("hooks");
    }
    Ok(settings)
}

/// Your Claude settings file: `$CLAUDE_CONFIG_DIR/settings.json` when set.
pub fn claude_settings() -> PathBuf {
    std::env::var_os("CLAUDE_CONFIG_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| crate::scope_guard::home().join(".claude"))
        .join("settings.json")
}

/// Write `path` through a temporary file, so a crash never leaves half of it.
fn write_atomic(path: &Path, text: &str) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("json.observatory-tmp");
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

/// Put the hooks in `path` or take them out, leaving the file alone when that
/// changes nothing (or it can't be read: your own settings are in it).
/// `pre` and `request` are the commands for each event, None to take it out.
fn rewrite(
    path: &Path,
    build: &str,
    pre: Option<&str>,
    request: Option<&str>,
) -> Result<(), String> {
    let now = match std::fs::read_to_string(path) {
        Ok(text) => match serde_json::from_str::<Value>(&text) {
            Ok(Value::Object(m)) => m,
            _ => {
                return Err(format!(
                    "{} isn't a JSON object, so it was left alone",
                    path.display()
                ))
            }
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            if pre.is_none() && request.is_none() {
                return Ok(());
            }
            Map::new()
        }
        Err(e) => return Err(format!("{}: {e}", path.display())),
    };
    let at = |e: String| format!("{}: {e}", path.display());
    let next = with_hook(now.clone(), "PreToolUse", build, pre, PRE_TIMEOUT).map_err(at)?;
    let next = with_hook(next, "PermissionRequest", build, request, REQUEST_TIMEOUT).map_err(at)?;
    if next == now {
        return Ok(());
    }
    let text = serde_json::to_string_pretty(&Value::Object(next)).map_err(|e| e.to_string())?;
    write_atomic(path, &(text + "\n"))
}

/// Where the hooks read the projects with a level from.
pub fn config_path() -> Result<PathBuf, String> {
    Ok(crate::app_dirs::config_dir()?.join("permissions.json"))
}

/// Save `config` at `config_path` for the hooks to read, and put each hook
/// in the Claude settings at `claude` while some project uses its level,
/// running `exe`; taken out when none does.
pub fn apply(config: &Config, config_path: &Path, claude: &Path, exe: &Path) -> Result<(), String> {
    let text = serde_json::to_string_pretty(config).map_err(|e| e.to_string())?;
    if std::fs::read_to_string(config_path).ok().as_deref() != Some(text.as_str()) {
        write_atomic(config_path, &text)?;
    }
    let uses = |level: &str| config.projects.iter().any(|p| p.level == level);
    let command = hook_command(&exe.to_string_lossy(), &config_path.to_string_lossy());
    let pick = |level: &str| uses(level).then_some(command.as_str());
    rewrite(claude, build(), pick(LEVEL_FREE), pick(LEVEL_REVIEW))
}

/// Hand over the projects with a level (and the leads to leave alone): saved
/// for the hooks to read, and each hook put in your Claude settings while
/// some project uses its level, taken out when none does.
#[tauri::command]
pub fn permissions_sync(projects: Vec<ProjectRule>, skip: Vec<String>) -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    apply(
        &Config { projects, skip },
        &config_path()?,
        &claude_settings(),
        &exe,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_hooks_go_in_and_out_leaving_the_rest() {
        let settings: Map<String, Value> = serde_json::from_value(json!({
            "model": "opus",
            "permissions": { "defaultMode": "auto" },
            "hooks": { "PreToolUse": [{ "matcher": "Bash", "hooks": [{ "type": "command", "command": "mine" }] }] }
        }))
        .unwrap();
        let cmd = hook_command(
            "/Applications/Observatory.app/Contents/MacOS/observatory",
            "/Users/me/x y/permissions.json",
        );
        assert!(cmd.contains("'/Users/me/x y/permissions.json'"));
        let with = with_hook(settings.clone(), "PreToolUse", "app", Some(&cmd), 10).unwrap();
        assert_eq!(with["hooks"]["PreToolUse"].as_array().unwrap().len(), 2);
        // Installing again replaces it; a dev build's sits beside it.
        let again = with_hook(with.clone(), "PreToolUse", "app", Some(&cmd), 10).unwrap();
        assert_eq!(again, with);
        let dev = with_hook(with.clone(), "PreToolUse", "dev", Some("dev"), 10).unwrap();
        assert_eq!(dev["hooks"]["PreToolUse"].as_array().unwrap().len(), 3);
        assert_eq!(
            with_hook(with, "PreToolUse", "app", None, 10).unwrap(),
            settings
        );
        let bare = with_hook(Map::new(), "PreToolUse", "app", Some(&cmd), 10).unwrap();
        assert_eq!(
            with_hook(bare, "PreToolUse", "app", None, 10).unwrap(),
            Map::new()
        );
    }

    #[test]
    fn each_level_brings_only_its_own_hook() {
        let d = std::env::temp_dir().join(format!("observatory-hooks-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let path = d.join("settings.json");
        let events = |p: &Path| -> Vec<String> {
            let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
            let mut keys: Vec<String> = v["hooks"]
                .as_object()
                .map(|h| h.keys().cloned().collect())
                .unwrap_or_default();
            keys.sort();
            keys
        };

        // Nothing to put in and no file: none is made.
        rewrite(&path, "app", None, None).unwrap();
        assert!(!path.exists());

        rewrite(&path, "app", None, Some("judge")).unwrap();
        assert_eq!(events(&path), ["PermissionRequest"]);
        let v: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        let hook = &v["hooks"]["PermissionRequest"][0]["hooks"][0];
        assert_eq!(hook["command"], "judge");
        assert_eq!(hook["timeout"], 90);

        rewrite(&path, "app", Some("free"), Some("judge")).unwrap();
        assert_eq!(events(&path), ["PermissionRequest", "PreToolUse"]);

        rewrite(&path, "app", Some("free"), None).unwrap();
        assert_eq!(events(&path), ["PreToolUse"]);

        rewrite(&path, "app", None, None).unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "{}\n");
        let _ = std::fs::remove_dir_all(&d);
    }
}
