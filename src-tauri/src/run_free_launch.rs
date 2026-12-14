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
//! serve. The launcher asks this binary (`--run-free-launch`, for at most a
//! few seconds) whether the folder it starts in is a Run free project's; on
//! its printed yes it pre-accepts Claude's folder-trust prompt there and
//! starts `claude --permission-mode bypassPermissions --settings <file>`,
//! with the checkout in `OBSERVATORY_RUN_FREE_ROOT`. Anything else (another
//! project, a lead, a subcommand like `claude agents`, a Cloud launch,
//! Observatory gone, slow or saying nothing) starts plain `claude` with
//! nebula's arguments as they were.
//!
//! Hooks still run in bypass mode and a `deny` still stops the call, so
//! Run free's hook (permissions.rs) keeps the hard limits. The settings file
//! hands Claude the hook again with `disableAllHooks: false`, so a
//! checkout's settings can't turn it off, and turns bypass mode's one-time
//! warning off for these launches only.
//!
//! A Claude program you set in nebula is wrapped, not replaced: the
//! launcher runs it instead of `claude`, and it's put back when Run free goes.
//!
//! nebula lays its local layer over the shared `config.json` key by key, so
//! naming the launcher there takes a copy of the shared `harnesses`; the
//! copy is refreshed from the shared one at each sync while you haven't
//! changed it locally, and goes again with the launcher.

use crate::cli_files::{json_object, json_text, update_file};
use crate::permission_hooks::{launch_settings, write_atomic, Files};
use crate::permissions::{checkout_of, real, Config, LEVEL_FREE};
use crate::scope_guard::{home, lexical, quote};
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};

/// The flag the launcher runs this binary with.
pub const FLAG: &str = "--run-free-launch";
/// The launcher's file name, beside the hook's list (permissions.json).
pub const LAUNCHER: &str = "run-free-claude";
/// The settings it hands Claude, beside it.
pub const SETTINGS: &str = "run-free-settings.json";
/// The shared `harnesses` as last copied into nebula's local layer.
const BASE: &str = "run-free-harnesses.json";
/// What starts Claude in bypass mode.
pub const BYPASS: [&str; 2] = ["--permission-mode", "bypassPermissions"];
/// The yes the launcher waits for, followed by the checkout.
pub const YES: &str = "observatory-run-free:bypass";
/// Seconds the launcher waits for it.
const LIMIT: u32 = 5;

/// The checkout a Claude thread starting in `cwd` with `args` (nebula's,
/// for `claude`) starts in bypass mode for, or None: its folder is a Run
/// free project's, it isn't a lead (their own guard decides), and it's an
/// interactive start, not a subcommand (`claude agents --json`), a Cloud
/// launch, or one that names its own permission mode.
pub fn bypass(config: &Config, cwd: &Path, agent: &str, args: &[String]) -> Option<PathBuf> {
    if !agent.is_empty() && config.skip.iter().any(|s| s == agent) {
        return None;
    }
    let flags = args.iter().take_while(|a| *a != "--");
    let mut own = false;
    for a in flags {
        own |= a.starts_with("--cloud")
            || a.starts_with("--permission-mode")
            || a == "--dangerously-skip-permissions";
    }
    let subcommand = args.first().is_some_and(|a| !a.starts_with('-'));
    if own || subcommand {
        return None;
    }
    config.roots(cwd, LEVEL_FREE)?;
    let cwd = real(cwd);
    Some(checkout_of(&cwd).map_or(cwd, |(top, _)| top))
}

/// The launcher script, for this binary, the hook's list at `config` and the
/// settings at `settings`, starting `claude` (yours, when you set one); it
/// waits `limit` seconds for the yes.
pub fn script(exe: &Path, config: &Path, settings: &Path, limit: u32, claude: &str) -> String {
    format!(
        r#"#!/bin/sh
# Observatory: how nebula starts Claude while a project runs free (S113).
# In a Run free project's folder Claude starts in bypass mode, with Run
# free's hook handed over again; anywhere else, or with Observatory gone,
# slow or not saying yes, it starts as nebula would have started it.
exe={exe}
config={config}
settings={settings}
answer=
reply=$(mktemp "${{TMPDIR:-/tmp}}/run-free.XXXXXX" 2>/dev/null) || reply=
if [ -n "$reply" ] && [ -x "$exe" ] && [ -r "$settings" ]; then
  "$exe" {FLAG} --config "$config" -- "$@" </dev/null >"$reply" 2>/dev/null &
  asker=$!
  (sleep {limit}; kill "$asker") </dev/null >/dev/null 2>&1 &
  timer=$!
  wait "$asker" 2>/dev/null
  kill "$timer" 2>/dev/null
  answer=$(cat "$reply")
fi
[ -n "$reply" ] && rm -f "$reply"
case "$answer" in
  "{YES} "/*)
    OBSERVATORY_RUN_FREE_ROOT=${{answer#"{YES} "}}
    export OBSERVATORY_RUN_FREE_ROOT
    exec {claude} {mode} --settings "$settings" "$@" ;;
esac
exec {claude} "$@"
"#,
        exe = quote(&exe.to_string_lossy()),
        config = quote(&config.to_string_lossy()),
        settings = quote(&settings.to_string_lossy()),
        mode = BYPASS.join(" "),
        claude = if claude == "claude" {
            claude.to_string()
        } else {
            quote(claude)
        },
    )
}

fn is_launcher(program: &str) -> bool {
    Path::new(program)
        .file_name()
        .is_some_and(|n| n == LAUNCHER)
}

/// nebula's local layer after a change, with what it was made from: the
/// shared `harnesses` as copied (`base`), and a Claude program of yours the
/// launcher took the place of in the local layer (`kept`), put back when it
/// goes.
#[derive(Debug, Clone, PartialEq)]
pub struct Layer {
    pub local: Map<String, Value>,
    pub base: Option<Value>,
    pub kept: Option<String>,
}

fn program(h: &Value) -> Option<&str> {
    h.get("claude")?.get("program")?.as_str()
}

/// `harnesses` without the launcher in it.
fn without_launcher(h: &Value) -> Value {
    let mut h = h.clone();
    if let Some(all) = h.as_object_mut() {
        if let Some(claude) = all.get_mut("claude").and_then(Value::as_object_mut) {
            if claude
                .get("program")
                .and_then(Value::as_str)
                .is_some_and(is_launcher)
            {
                claude.remove("program");
            }
            if claude.is_empty() {
                all.remove("claude");
            }
        }
    }
    h
}

/// nebula's local settings layer (`local`) with Claude's harness program
/// set to `launcher`, or with the launcher taken out (None). `shared` is the
/// portable layer (`config.json`), whose `harnesses` the local key covers;
/// `base` is the shared `harnesses` as last copied (Null for none). The
/// local copy follows the shared one while it still matches what was
/// copied, and keeps changes you made to it. A Claude program of yours is
/// never lost: one in the local layer is `kept` and put back, and the
/// launcher runs it (or the shared layer's) instead of `claude`
/// ([`inner_program`]). Ok(None) when nothing changes.
pub fn with_launcher(
    mut local: Map<String, Value>,
    shared: &Map<String, Value>,
    base: Option<&Value>,
    kept: Option<&str>,
    launcher: Option<&str>,
) -> Result<Option<Layer>, String> {
    let shared_h = shared.get("harnesses").cloned().unwrap_or(Value::Null);
    let as_map = |v: &Value| if v.is_null() { json!({}) } else { v.clone() };
    let local_h = local.get("harnesses").cloned();
    let before = Layer {
        local: local.clone(),
        base: base.cloned(),
        kept: kept.map(str::to_string),
    };
    let copied = |h: &Value| base.is_some_and(|b| without_launcher(h) == as_map(b));
    match launcher {
        Some(launcher) => {
            let yours = local_h
                .as_ref()
                .and_then(program)
                .filter(|p| !is_launcher(p))
                .map(str::to_string);
            let (mut h, next_base) = match &local_h {
                // Not there, or still the copy: (again) the shared ones.
                Some(h) if !copied(h) => (without_launcher(h), base.cloned()),
                _ => (as_map(&shared_h), Some(shared_h.clone())),
            };
            let Some(all) = h.as_object_mut() else {
                return Err("nebula's harnesses setting isn't an object".into());
            };
            let claude = all.entry("claude").or_insert_with(|| json!({}));
            let Some(claude) = claude.as_object_mut() else {
                return Err("nebula's Claude harness setting isn't an object".into());
            };
            claude.insert("program".into(), Value::String(launcher.into()));
            local.insert("harnesses".into(), h);
            let after = Layer {
                local,
                base: next_base,
                kept: yours.or(kept.map(str::to_string)),
            };
            Ok((after != before).then_some(after))
        }
        None => {
            let Some(h) = local_h.filter(|h| program(h).is_some_and(is_launcher)) else {
                return Ok(None);
            };
            let mut rest = without_launcher(&h);
            if let (Some(p), Some(all)) = (kept, rest.as_object_mut()) {
                let claude = all.entry("claude").or_insert_with(|| json!({}));
                if let Some(claude) = claude.as_object_mut() {
                    claude.insert("program".into(), Value::String(p.into()));
                }
                local.insert("harnesses".into(), rest);
            } else if copied(&h) || rest == json!({}) {
                local.remove("harnesses");
            } else {
                local.insert("harnesses".into(), rest);
            }
            Ok(Some(Layer {
                local,
                base: None,
                kept: None,
            }))
        }
    }
}

/// The Claude the launcher runs: yours, kept from the local layer or named
/// in the shared one, else `claude` from the PATH.
pub fn inner_program(shared: &Map<String, Value>, kept: Option<&str>) -> String {
    kept.map(str::to_string)
        .or_else(|| {
            shared
                .get("harnesses")
                .and_then(program)
                .filter(|p| !is_launcher(p))
                .map(str::to_string)
        })
        .unwrap_or_else(|| "claude".into())
}

/// A JSON object file, empty when it isn't there; an error when it isn't an
/// object, so it's never written over from a blank view.
fn read_object(path: &Path) -> Result<Map<String, Value>, String> {
    let text = match std::fs::read_to_string(path) {
        Ok(t) => Some(t),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(format!("{}: {e}", path.display())),
    };
    Ok(json_object(path, text.as_deref())?.unwrap_or_default())
}

/// Write the launcher and its settings (when they differ) and point nebula's
/// Claude harness at it while `on`, refreshing the copied harnesses; take it
/// out of nebula's settings otherwise. The script stays, so a thread nebula
/// is starting meanwhile still finds it.
pub fn sync(at: &Files, on: bool) -> Result<(), String> {
    let launcher = at.config.with_file_name(LAUNCHER);
    let settings = at.config.with_file_name(SETTINGS);
    let state_path = at.config.with_file_name(BASE);
    let path = std::fs::canonicalize(&at.nebula_local).unwrap_or_else(|_| at.nebula_local.clone());
    let shared = read_object(&at.nebula_shared)?;
    let mut state = read_object(&state_path)?;
    let base = state.remove("base");
    let kept = state
        .remove("kept")
        .and_then(|k| k.as_str().map(str::to_string));
    let wanted = on.then(|| launcher.to_string_lossy().into_owned());
    let mut next = (base.clone(), kept.clone());
    update_file(&path, |text| {
        let local = json_object(&path, text)?.unwrap_or_default();
        match with_launcher(
            local,
            &shared,
            base.as_ref(),
            kept.as_deref(),
            wanted.as_deref(),
        )? {
            None => Ok(None),
            Some(layer) => {
                next = (layer.base, layer.kept);
                json_text(layer.local).map(Some)
            }
        }
    })?;
    if on {
        let claude = inner_program(&shared, next.1.as_deref());
        let text = script(&at.exe, &at.config, &settings, LIMIT, &claude);
        if std::fs::read_to_string(&launcher).ok().as_deref() != Some(text.as_str()) {
            write_executable(&launcher, &text)?;
        }
        let (exe, config) = (at.exe.to_string_lossy(), at.config.to_string_lossy());
        let wanted = serde_json::to_string_pretty(&launch_settings(&exe, &config))
            .map_err(|e| e.to_string())?;
        write_atomic(&settings, &(wanted + "\n"))?;
    }
    if next != (base, kept) {
        let mut out = Map::new();
        if let Some(b) = next.0 {
            out.insert("base".into(), b);
        }
        if let Some(k) = next.1 {
            out.insert("kept".into(), Value::String(k));
        }
        if out.is_empty() {
            let _ = std::fs::remove_file(&state_path);
        } else {
            write_atomic(&state_path, &json_text(out)?)?;
        }
    }
    Ok(())
}

fn write_executable(path: &Path, text: &str) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = crate::cli_files::unique_tmp(path);
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o755))
            .map_err(|e| e.to_string())?;
    }
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        e.to_string()
    })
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
/// file changed.
pub fn trust(claude_json: &Path, folder: &Path, home: &Path) -> Result<bool, String> {
    let folder = lexical(folder);
    if folder == Path::new("/") || folder == lexical(home) || real(&folder) == real(home) {
        return Ok(false);
    }
    crate::trust::apply("claude-json", claude_json, &folder.to_string_lossy())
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
/// launcher: prints the yes and the checkout to start Claude in bypass mode
/// (trusting the folder first), and nothing to start it as it was. Any
/// trouble reading the list is a no.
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
    let (Ok(config), Ok(cwd)) = (
        crate::permissions::read_config(config_path.as_deref()),
        std::env::current_dir(),
    ) else {
        return 1;
    };
    let agent = std::env::var("NEBULA_AGENT_ID").unwrap_or_default();
    let Some(top) = bypass(&config, &cwd, &agent, &claude_args) else {
        return 1;
    };
    let _ = trust(&crate::trust::claude_config(), &top, &home());
    println!("{YES} {}", top.display());
    0
}

#[cfg(test)]
#[path = "run_free_launch_tests.rs"]
mod tests;
