//! Run free's Claude threads start in bypass mode (S113), so Claude Code
//! never asks, not even for the writes it guards in bypass's absence
//! (`.claude/`, `.git/`, `.vscode/`): a hook's "allow" doesn't reach those.
//!
//! nebula starts each thread itself, and its CreateAgent has no field for
//! launch flags, but it runs Claude through its harness registry, read from
//! its settings at every spawn. So while some project runs free, Claude's
//! harness `program` in nebula's local settings layer (`config.local.json`,
//! this machine's own) points at a small launcher script beside the hook's
//! list. Every way a thread starts goes through it: New task, restart and
//! resume, Dispatch and automations, the phone, a lead's spawn, and pc's
//! serve. The launcher asks this binary (`--run-free-launch`) whether the
//! folder it starts in is a Run free project's; if so it pre-accepts Claude's
//! folder-trust prompt there and starts `claude --permission-mode
//! bypassPermissions`, and otherwise (another project, a lead, a subcommand
//! like `claude agents`, a Cloud launch, or Observatory gone) plain `claude`
//! with nebula's arguments as they were.
//!
//! Hooks still run in bypass mode and a `deny` still stops the call, so
//! Run free's hook (permissions.rs) keeps the hard limits.
//!
//! A Claude program you set in nebula yourself is left alone, and its
//! threads start as before (the hook still allows what it can). When no
//! project runs free the launcher comes out of nebula's settings again.

use crate::permission_hooks::Files;
use crate::permissions::{checkout_of, real, Config, LEVEL_FREE};
use crate::scope_guard::{home, lexical, quote};
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};

/// The flag the launcher runs this binary with.
pub const FLAG: &str = "--run-free-launch";
/// The launcher's file name, beside the hook's list (permissions.json).
pub const LAUNCHER: &str = "run-free-claude";
/// What starts Claude in bypass mode.
pub const BYPASS: [&str; 2] = ["--permission-mode", "bypassPermissions"];

/// Whether a Claude thread starting in `cwd` with `args` (nebula's, for
/// `claude`) starts in bypass mode: its folder is a Run free project's, it
/// isn't a lead (their own guard decides), and it's an interactive start,
/// not a subcommand (`claude agents --json`), a Cloud launch, or one that
/// names its own permission mode.
pub fn bypass(config: &Config, cwd: &Path, agent: &str, args: &[String]) -> bool {
    if !agent.is_empty() && config.skip.iter().any(|s| s == agent) {
        return false;
    }
    let flags = args.iter().take_while(|a| *a != "--");
    let mut own = false;
    for a in flags {
        own |= a.starts_with("--cloud")
            || a.starts_with("--permission-mode")
            || a == "--dangerously-skip-permissions";
    }
    let subcommand = args.first().is_some_and(|a| !a.starts_with('-'));
    !own && !subcommand && config.roots(cwd, LEVEL_FREE).is_some()
}

/// The launcher script, for this binary and the hook's list at `config`.
pub fn script(exe: &Path, config: &Path) -> String {
    format!(
        r#"#!/bin/sh
# Observatory: how nebula starts Claude while a project runs free (S113).
# In a Run free project's folder Claude starts in bypass mode; anywhere else,
# or with Observatory gone, it starts as nebula would have started it.
exe={exe}
config={config}
if [ -x "$exe" ] && "$exe" {FLAG} --config "$config" -- "$@" </dev/null >/dev/null 2>&1; then
  exec claude {mode} "$@"
fi
exec claude "$@"
"#,
        exe = quote(&exe.to_string_lossy()),
        config = quote(&config.to_string_lossy()),
        mode = BYPASS.join(" "),
    )
}

fn is_launcher(program: &str) -> bool {
    Path::new(program)
        .file_name()
        .is_some_and(|n| n == LAUNCHER)
}

/// nebula's local settings layer (`local`) with Claude's harness program
/// set to `launcher`, or with the launcher taken out (None). `shared` is the
/// portable layer (`config.json`): nebula lays the local one over it key by
/// key, so a local `harnesses` starts as a copy of the shared one, and goes
/// again when taking the launcher out leaves it the same. Ok(None) when
/// nothing changes; an error when Claude's program is one you set.
pub fn with_launcher(
    mut local: Map<String, Value>,
    shared: &Map<String, Value>,
    launcher: Option<&str>,
) -> Result<Option<Map<String, Value>>, String> {
    let shared_harnesses = shared.get("harnesses");
    let had_local = local.contains_key("harnesses");
    let mut harnesses = local
        .get("harnesses")
        .or(shared_harnesses)
        .cloned()
        .unwrap_or_else(|| json!({}));
    let Some(all) = harnesses.as_object_mut() else {
        return Err("nebula's harnesses setting isn't an object".into());
    };
    let program = all
        .get("claude")
        .and_then(|c| c.get("program"))
        .and_then(Value::as_str)
        .map(str::to_string);
    match launcher {
        Some(launcher) => {
            match program.as_deref() {
                Some(p) if p == launcher => return Ok(None),
                Some(p) if !is_launcher(p) => {
                    return Err(format!(
                        "nebula starts Claude with {p}, which you set, so Run free's threads start without bypass mode"
                    ))
                }
                _ => {}
            }
            let claude = all.entry("claude").or_insert_with(|| json!({}));
            let Some(claude) = claude.as_object_mut() else {
                return Err("nebula's Claude harness setting isn't an object".into());
            };
            claude.insert("program".into(), Value::String(launcher.into()));
            local.insert("harnesses".into(), harnesses);
            Ok(Some(local))
        }
        None => {
            if !had_local || !program.as_deref().is_some_and(is_launcher) {
                return Ok(None);
            }
            if let Some(claude) = all.get_mut("claude").and_then(Value::as_object_mut) {
                claude.remove("program");
                if claude.is_empty() {
                    all.remove("claude");
                }
            }
            let same = match shared_harnesses {
                Some(s) => *s == harnesses,
                None => harnesses.as_object().is_some_and(Map::is_empty),
            };
            if same {
                local.remove("harnesses");
            } else {
                local.insert("harnesses".into(), harnesses);
            }
            Ok(Some(local))
        }
    }
}

/// A JSON object file, empty when it isn't there; an error when it isn't an
/// object, so it's never written over from a blank view.
fn read_object(path: &Path) -> Result<Map<String, Value>, String> {
    match std::fs::read_to_string(path) {
        Ok(text) => match serde_json::from_str::<Value>(&text) {
            Ok(Value::Object(m)) => Ok(m),
            _ => Err(format!(
                "{} isn't a JSON object, so it was left alone",
                path.display()
            )),
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Map::new()),
        Err(e) => Err(format!("{}: {e}", path.display())),
    }
}

/// Write the launcher (when it differs) and point nebula's Claude harness at
/// it while `on`; take it out of nebula's settings otherwise. The script
/// stays, so a thread nebula is starting meanwhile still finds it.
pub fn sync(at: &Files, on: bool) -> Result<(), String> {
    let launcher = at.config.with_file_name(LAUNCHER);
    if on {
        let text = script(&at.exe, &at.config);
        if std::fs::read_to_string(&launcher).ok().as_deref() != Some(text.as_str()) {
            write_executable(&launcher, &text)?;
        }
    }
    let path = std::fs::canonicalize(&at.nebula_local).unwrap_or_else(|_| at.nebula_local.clone());
    let seen = crate::trust::stamp(&path);
    let local = read_object(&path)?;
    let shared = read_object(&at.nebula_shared)?;
    let wanted = on.then(|| launcher.to_string_lossy().into_owned());
    let Some(next) = with_launcher(local, &shared, wanted.as_deref())? else {
        return Ok(());
    };
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string_pretty(&Value::Object(next)).map_err(|e| e.to_string())?;
    crate::trust::write_if_unchanged(&path, seen, &(text + "\n"))
}

fn write_executable(path: &Path, text: &str) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("observatory-tmp");
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o755))
            .map_err(|e| e.to_string())?;
    }
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

/// A repo's checkouts: its main one and each worktree git knows of
/// (`.git/worktrees/<name>/gitdir` names the worktree's `.git` file).
pub fn checkouts(root: &Path) -> Vec<PathBuf> {
    let mut out = vec![root.to_path_buf()];
    let Ok(entries) = std::fs::read_dir(root.join(".git/worktrees")) else {
        return out;
    };
    for e in entries.flatten() {
        let Ok(text) = std::fs::read_to_string(e.path().join("gitdir")) else {
            continue;
        };
        if let Some(top) = Path::new(text.trim()).parent() {
            if top.is_dir() {
                out.push(top.to_path_buf());
            }
        }
    }
    out
}

/// Pre-accept Claude's folder-trust prompt (`hasTrustDialogAccepted` in
/// `claude_json`) for `folder`, never for your home or `/`. True when the
/// file changed. A write that meets Claude's own is tried again once.
pub fn trust(claude_json: &Path, folder: &Path, home: &Path) -> Result<bool, String> {
    let folder = lexical(folder);
    if folder == Path::new("/") || folder == lexical(home) || real(&folder) == real(home) {
        return Ok(false);
    }
    let f = folder.to_string_lossy();
    crate::trust::apply("claude-json", claude_json, &f)
        .or_else(|_| crate::trust::apply("claude-json", claude_json, &f))
}

/// Trust every checkout of the Run free projects in `config`. Problems are
/// said, not fatal: an untrusted folder only means Claude asks once.
pub fn trust_free(config: &Config, claude_json: &Path, home: &Path) -> Vec<String> {
    let mut problems = Vec::new();
    for rule in config.projects.iter().filter(|r| r.level == LEVEL_FREE) {
        for folder in checkouts(Path::new(&rule.root)) {
            if let Err(e) = trust(claude_json, &folder, home) {
                problems.push(format!("trust {}: {e}", folder.display()));
            }
        }
    }
    problems
}

/// `--run-free-launch --config <file> -- <claude's args>`, from the
/// launcher: exits 0 to start Claude in bypass mode (and trusts the folder
/// first), 1 to start it as it was. Any trouble reading the list is a 1.
pub fn run_cli(args: &[String]) -> i32 {
    let mut config_path = None;
    let mut it = args.iter();
    while let Some(a) = it.next() {
        if a == "--config" {
            config_path = it.next().map(PathBuf::from);
        } else if a == "--" {
            break;
        }
    }
    let claude_args: Vec<String> = it.cloned().collect();
    let config: Option<Config> = config_path
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|t| serde_json::from_str(&t).ok());
    let (Some(config), Ok(cwd)) = (config, std::env::current_dir()) else {
        return 1;
    };
    let agent = std::env::var("NEBULA_AGENT_ID").unwrap_or_default();
    if !bypass(&config, &cwd, &agent, &claude_args) {
        return 1;
    }
    let top = checkout_of(&real(&cwd)).map_or(cwd, |(top, _)| top);
    let _ = trust(&crate::trust::claude_config(), &top, &home());
    0
}

#[cfg(test)]
#[path = "run_free_launch_tests.rs"]
mod tests;
