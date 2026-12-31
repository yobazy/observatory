//! Putting the permission hooks (permissions.rs) in your Claude settings
//! (`~/.claude/settings.json`, or `$CLAUDE_CONFIG_DIR`'s) and taking them out.
//!
//! - Run free needs a `PreToolUse` hook, before every tool call.
//! - Reviewer approves needs a `PermissionRequest` hook, which Claude Code runs
//!   only when it would otherwise ask you, so the judge sees just those calls.
//!
//! Each is there only while some project uses its level, and both run this
//! binary with `--permissions`, which tells them apart by the event.
//!
//! While some project runs free, the same sync also starts its Claude threads
//! in bypass mode (run_free_launch.rs), handing each the hook again through
//! `--settings` (with `disableAllHooks: false`, and bypass mode's one-time
//! warning off for that launch only), and pre-accepts Claude's folder trust
//! for the project's checkouts.
//!
//! In bypass mode a hook that says nothing lets the call through, so there
//! the hook fails closed: when this binary can't run (moved, deleted,
//! crashed) the command refuses the call instead of staying silent.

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
    if crate::app_dirs::DEV {
        "dev"
    } else {
        "app"
    }
}

/// The hook's command: inert outside nebula threads. When the app can't run
/// (moved, deleted, crashed) it's silent, so the usual prompt shows, except
/// in bypass mode, where silence would allow: there it refuses (exit 2).
pub fn hook_command(exe: &str, config: &str) -> String {
    format!(
        "[ -n \"$NEBULA_AGENT_ID\" ] || exit 0; in=$(cat); printf '%s' \"$in\" | {} {FLAG} --config {} 2>/dev/null && exit 0; case \"$in\" in *'\"bypassPermissions\"'*) echo {} >&2; exit 2;; esac; exit 0",
        quote(exe),
        quote(config),
        quote("Observatory: the Run free check did not run, so bypass mode refuses this call.")
    )
}

/// The settings a Run free thread is launched with (`claude --settings`):
/// the hook again, so the limits travel with bypass mode even when a
/// checkout's settings turn hooks off (the same entry as in your settings,
/// which Claude runs once), blocking the call if it fails or times out, and
/// bypass mode's warning off for this launch.
pub fn launch_settings(exe: &str, config: &str) -> Value {
    json!({
        "disableAllHooks": false,
        "skipDangerousModePermissionPrompt": true,
        "hooks": { "PreToolUse": [{ MARK: build(), "matcher": "*", "hooks": [
            { "type": "command", "command": hook_command(exe, config), "timeout": PRE_TIMEOUT, "onFailure": "block" }
        ] }] }
    })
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
        let mut hook = json!({ "type": "command", "command": command, "timeout": timeout });
        // Run free's check blocks the call when it fails or runs out of time
        // (Claude Code 2.1.295 and later), rather than letting it through.
        if event == "PreToolUse" {
            hook["onFailure"] = json!("block");
        }
        groups.push(json!({ MARK: build, "matcher": "*", "hooks": [hook] }));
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

/// Write `path` (Observatory's own) through a temporary file, so a crash
/// never leaves half of it.
pub(crate) fn write_atomic(path: &Path, text: &str) -> Result<(), String> {
    crate::cli_files::update_file(
        path,
        |now| Ok((now != Some(text)).then(|| text.to_string())),
    )
    .map(|_| ())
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
    let path = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    crate::cli_files::update_file(&path, |text| {
        let now = match crate::cli_files::json_object(&path, text)? {
            Some(m) => m,
            None if pre.is_none() && request.is_none() => return Ok(None),
            None => Map::new(),
        };
        let at = |e: String| format!("{}: {e}", path.display());
        let next = with_hook(now.clone(), "PreToolUse", build, pre, PRE_TIMEOUT).map_err(at)?;
        let next =
            with_hook(next, "PermissionRequest", build, request, REQUEST_TIMEOUT).map_err(at)?;
        if next == now {
            return Ok(None);
        }
        crate::cli_files::json_text(next).map(Some)
    })
    .map(|_| ())
}

/// Where the hooks read the projects with a level from.
pub fn config_path() -> Result<PathBuf, String> {
    Ok(crate::app_dirs::config_dir()?.join("permissions.json"))
}

/// The files the sync writes, and the binary its hooks run.
pub struct Files {
    /// The hooks' list (permissions.json); the launcher goes beside it.
    pub config: PathBuf,
    /// Claude's settings, for the hooks.
    pub claude: PathBuf,
    /// Claude's `.claude.json`, for folder trust.
    pub claude_json: PathBuf,
    /// nebula's local settings layer, for the launcher.
    pub nebula_local: PathBuf,
    /// nebula's shared settings, which the local layer lies over.
    pub nebula_shared: PathBuf,
    pub exe: PathBuf,
    /// Whether Codex is used here, so it gets its launcher (codex_launch.rs).
    pub codex: bool,
    /// Whether Antigravity CLI (Gemini) is used here, so it gets its launcher.
    pub gemini: bool,
}

impl Files {
    /// This machine's.
    pub fn here() -> Result<Files, String> {
        Ok(Files {
            config: config_path()?,
            claude: claude_settings(),
            claude_json: crate::trust::claude_config(),
            nebula_local: nebula_core::paths::config_local_path(),
            nebula_shared: nebula_core::paths::config_path(),
            exe: std::env::current_exe().map_err(|e| e.to_string())?,
            codex: crate::codex_launch::used(),
            gemini: crate::gemini_launch::used(),
        })
    }
}

/// Save `config` for the hooks to read, and put each hook in Claude's
/// settings while some project uses its level, running `at.exe`; taken out
/// when none does. While some project runs free its threads start in bypass
/// mode and its checkouts are trusted. Those two only print a problem: the
/// hook still holds Run free's limits without them.
pub fn apply(config: &Config, at: &Files) -> Result<(), String> {
    let text = serde_json::to_string_pretty(config).map_err(|e| e.to_string())?;
    write_atomic(&at.config, &text)?;
    let uses = |level: &str| config.projects.iter().any(|p| p.level == level);
    let command = hook_command(&at.exe.to_string_lossy(), &at.config.to_string_lossy());
    let pick = |level: &str| uses(level).then_some(command.as_str());
    rewrite(&at.claude, build(), pick(LEVEL_FREE), pick(LEVEL_REVIEW))?;
    let free = uses(LEVEL_FREE);
    if let Err(e) = crate::run_free_launch::sync(at, free) {
        eprintln!("permissions: {e}");
    }
    if free {
        let home = crate::scope_guard::home();
        for e in crate::run_free_launch::trust_free(config, &at.claude_json, &home) {
            eprintln!("permissions: {e}");
        }
        if at.gemini {
            let gemini_json = crate::trust::gemini_config();
            for rule in config.projects.iter().filter(|r| r.level == LEVEL_FREE) {
                for folder in crate::run_free_launch::checkouts(Path::new(&rule.root)) {
                    let _ =
                        crate::trust::apply("gemini-json", &gemini_json, &folder.to_string_lossy());
                }
            }
        }
    }
    Ok(())
}

/// Hand over the projects with a level (and the leads to leave alone): saved
/// for the hooks to read, and each hook put in your Claude settings while
/// some project uses its level, taken out when none does.
#[tauri::command]
pub fn permissions_sync(projects: Vec<ProjectRule>, skip: Vec<String>) -> Result<(), String> {
    apply(&Config { projects, skip }, &Files::here()?)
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
        let v: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        // Run free's check blocks when it fails; the judge's falls back to asking.
        assert_eq!(
            v["hooks"]["PreToolUse"][0]["hooks"][0]["onFailure"],
            "block"
        );
        assert!(v["hooks"]["PermissionRequest"][0]["hooks"][0]
            .get("onFailure")
            .is_none());

        rewrite(&path, "app", Some("free"), None).unwrap();
        assert_eq!(events(&path), ["PreToolUse"]);

        rewrite(&path, "app", None, None).unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "{}\n");
        let _ = std::fs::remove_dir_all(&d);
    }
}
