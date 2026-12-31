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
//! Hooks still run in bypass mode, so Run free's hook (permissions.rs)
//! asks again once a thread's project leaves Run free. The settings file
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
//! changed it locally, and goes again with the launcher. Codex's launcher
//! (codex_launch.rs) goes in and out by the same sync.

use crate::cli_files::{json_object, json_text, update_file};
use crate::permission_hooks::{launch_settings, write_atomic, Files};
use crate::permissions::{checkout_of, real, Config, LEVEL_FREE};
use crate::scope_guard::{home, lexical, quote};
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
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

/// The harnesses nebula starts through a launcher of ours, and its name.
const LAUNCHERS: [(&str, &str); 3] = [
    ("claude", LAUNCHER),
    ("codex", crate::codex_launch::LAUNCHER),
    ("gemini", crate::gemini_launch::LAUNCHER),
];
/// A program per harness: the launchers wanted, or yours they stand in for.
pub type Programs = BTreeMap<String, String>;

fn is_launcher(program: &str) -> bool {
    Path::new(program)
        .file_name()
        .is_some_and(|n| LAUNCHERS.iter().any(|(_, l)| n == *l))
}

/// nebula's local layer after a change, with what it was made from: the
/// shared `harnesses` as copied (`base`), and the programs of yours the
/// launchers took the place of in the local layer (`kept`), put back when
/// they go.
#[derive(Debug, Clone, PartialEq)]
pub struct Layer {
    pub local: Map<String, Value>,
    pub base: Option<Value>,
    pub kept: Programs,
}

fn program<'a>(h: &'a Value, harness: &str) -> Option<&'a str> {
    h.get(harness)?.get("program")?.as_str()
}

fn set_program(h: &mut Value, harness: &str, to: &str) -> Result<(), String> {
    let all = h
        .as_object_mut()
        .ok_or("nebula's harnesses setting isn't an object")?;
    let one = all.entry(harness).or_insert_with(|| json!({}));
    let one = one
        .as_object_mut()
        .ok_or_else(|| format!("nebula's {harness} harness setting isn't an object"))?;
    one.insert("program".into(), Value::String(to.into()));
    Ok(())
}

/// `h` without the programs of the harnesses `drop` says.
fn without_programs(h: &Value, drop: impl Fn(&str) -> bool) -> Value {
    let mut h = h.clone();
    if let Some(all) = h.as_object_mut() {
        for (harness, _) in LAUNCHERS {
            if !drop(harness) {
                continue;
            }
            if let Some(one) = all.get_mut(harness).and_then(Value::as_object_mut) {
                one.remove("program");
                if one.is_empty() {
                    all.remove(harness);
                }
            }
        }
    }
    h
}

/// nebula's local settings layer (`local`) with each harness in `wanted` run
/// through its launcher, and the other launchers taken out. `shared` is the
/// portable layer (`config.json`), whose `harnesses` the local key covers;
/// `base` is the shared `harnesses` as last copied (Null for none). The
/// local copy follows the shared one while it still matches what was
/// copied, and keeps changes you made to it. A program of yours is never
/// lost: one in the local layer is `kept` and put back, and the launcher
/// runs it (or the shared layer's) instead of the CLI ([`inner_program`]).
/// Ok(None) when nothing changes.
pub fn with_launchers(
    mut local: Map<String, Value>,
    shared: &Map<String, Value>,
    base: Option<&Value>,
    kept: &Programs,
    wanted: &Programs,
) -> Result<Option<Layer>, String> {
    let shared_h = shared.get("harnesses").cloned().unwrap_or(Value::Null);
    let as_map = |v: &Value| if v.is_null() { json!({}) } else { v.clone() };
    let local_h = local.get("harnesses").cloned();
    let before = Layer {
        local: local.clone(),
        base: base.cloned(),
        kept: kept.clone(),
    };
    let now = |harness: &str| local_h.as_ref().and_then(|h| program(h, harness));
    let ours = |harness: &str| now(harness).is_some_and(is_launcher);
    if wanted.is_empty() && !LAUNCHERS.iter().any(|(h, _)| ours(h)) {
        return Ok(None);
    }
    // Still the copy, launchers aside.
    let copied = match (&local_h, base) {
        (Some(h), Some(b)) => without_programs(h, ours) == without_programs(&as_map(b), ours),
        _ => false,
    };
    if wanted.is_empty() && copied && kept.is_empty() {
        local.remove("harnesses");
        return Ok(Some(Layer {
            local,
            base: None,
            kept: Programs::new(),
        }));
    }
    let (mut h, next_base) = match &local_h {
        // Not there, or still the copy: (again) the shared ones.
        Some(h) if !copied => (without_programs(h, ours), base.cloned()),
        _ => (as_map(&shared_h), Some(shared_h.clone())),
    };
    let mut next_kept = Programs::new();
    for (harness, _) in LAUNCHERS {
        // In a copy it's the shared layer's, not yours.
        let yours = now(harness)
            .filter(|p| !copied && !is_launcher(p))
            .or(kept.get(harness).map(String::as_str));
        if let Some(launcher) = wanted.get(harness) {
            set_program(&mut h, harness, launcher)?;
            if let Some(yours) = yours {
                next_kept.insert(harness.into(), yours.into());
            }
        } else if ours(harness) {
            if let Some(p) = yours.or(program(&shared_h, harness)) {
                set_program(&mut h, harness, p)?;
            }
        }
    }
    if wanted.is_empty() && h == json!({}) {
        local.remove("harnesses");
    } else {
        local.insert("harnesses".into(), h);
    }
    let after = Layer {
        local,
        base: next_base.filter(|_| !wanted.is_empty()),
        kept: next_kept,
    };
    Ok((after != before).then_some(after))
}

/// The CLI a harness's launcher runs: yours, kept from the local layer or
/// named in the shared one, else the harness's own from the PATH.
pub fn inner_program(shared: &Map<String, Value>, kept: &Programs, harness: &str) -> String {
    kept.get(harness)
        .cloned()
        .or_else(|| {
            shared
                .get("harnesses")
                .and_then(|h| program(h, harness))
                .filter(|p| !is_launcher(p))
                .map(str::to_string)
        })
        .unwrap_or_else(|| harness.into())
}

/// The program nebula starts `harness`'s threads with, as its settings have
/// it now, looking past a launcher of ours. An error when they can't be read.
pub fn threads_program(at: &Files, harness: &str) -> Result<String, String> {
    let local = read_object(&at.nebula_local)?;
    let shared = read_object(&at.nebula_shared)?;
    let all = local.get("harnesses").or(shared.get("harnesses"));
    let set = match all.and_then(|h| h.get(harness)?.get("program")) {
        None => return Ok(harness.into()),
        Some(Value::String(p)) => p,
        Some(_) => return Err(format!("nebula's program for {harness} isn't a name")),
    };
    if !is_launcher(set) {
        return Ok(set.clone());
    }
    let state = read_object(&at.config.with_file_name(BASE))?;
    let kept = state.get(&kept_key(harness)).and_then(Value::as_str);
    let kept = kept.map(|p| (harness.to_string(), p.to_string()));
    Ok(inner_program(&shared, &kept.into_iter().collect(), harness))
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

/// The state file's key for a kept program (Claude's came first).
fn kept_key(harness: &str) -> String {
    if harness == "claude" {
        "kept".into()
    } else {
        format!("kept_{harness}")
    }
}

/// Write the launchers (when they differ) and point nebula's harnesses at
/// them: Claude's, with its settings, while some project runs free (`free`),
/// and Codex's while `at.codex` (codex_launch.rs), refreshing the copied
/// harnesses. One not wanted is taken out of nebula's settings; its script
/// stays, so a thread nebula is starting meanwhile still finds it.
pub fn sync(at: &Files, free: bool) -> Result<(), String> {
    let settings = at.config.with_file_name(SETTINGS);
    let state_path = at.config.with_file_name(BASE);
    let path = std::fs::canonicalize(&at.nebula_local).unwrap_or_else(|_| at.nebula_local.clone());
    let shared = read_object(&at.nebula_shared)?;
    let mut state = read_object(&state_path)?;
    let base = state.remove("base");
    let mut kept = Programs::new();
    let mut wanted = Programs::new();
    let local_now = read_object(&path)?;
    let has_gemini = local_now
        .get("harnesses")
        .and_then(|h| h.get("gemini"))
        .is_some()
        || shared
            .get("harnesses")
            .and_then(|h| h.get("gemini"))
            .is_some();
    for (harness, name) in LAUNCHERS {
        if let Some(Value::String(p)) = state.remove(&kept_key(harness)) {
            kept.insert(harness.into(), p);
        }
        let want = match harness {
            "claude" => free,
            "codex" => at.codex,
            "gemini" => at.gemini && has_gemini,
            _ => false,
        };
        if want {
            let launcher = at.config.with_file_name(name);
            wanted.insert(harness.into(), launcher.to_string_lossy().into_owned());
        }
    }
    let mut next = (base.clone(), kept.clone());
    update_file(&path, |text| {
        let local = json_object(&path, text)?.unwrap_or_default();
        match with_launchers(local, &shared, base.as_ref(), &kept, &wanted)? {
            None => Ok(None),
            Some(layer) => {
                next = (layer.base, layer.kept);
                json_text(layer.local).map(Some)
            }
        }
    })?;
    for (harness, launcher) in &wanted {
        let inner = inner_program(&shared, &next.1, harness);
        let text = match harness.as_str() {
            "claude" => script(&at.exe, &at.config, &settings, LIMIT, &inner),
            "gemini" => crate::gemini_launch::script(
                &at.exe,
                &at.config,
                &crate::gemini_launch::found_dir(&at.config),
                LIMIT,
                &inner,
            ),
            _ => crate::codex_launch::script(&crate::codex_launch::found_dir(&at.config), &inner),
        };
        let launcher = Path::new(launcher);
        if std::fs::read_to_string(launcher).ok().as_deref() != Some(text.as_str()) {
            write_executable(launcher, &text)?;
        }
        if harness == "gemini" {
            let _ = crate::gemini_launch::sync_session_hook(
                &at.exe,
                &crate::gemini_launch::found_dir(&at.config),
            );
        }
    }
    if free {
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
        for (harness, p) in next.1 {
            out.insert(kept_key(&harness), Value::String(p));
        }
        if out.is_empty() {
            let _ = std::fs::remove_file(&state_path);
        } else {
            write_atomic(&state_path, &json_text(out)?)?;
        }
    }
    Ok(())
}

pub(crate) fn write_executable(path: &Path, text: &str) -> Result<(), String> {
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
    let _ = crate::trust::apply(
        "gemini-json",
        &crate::trust::gemini_config(),
        &top.to_string_lossy(),
    );
    println!("{YES} {}", top.display());
    0
}

#[cfg(test)]
#[path = "run_free_launch_tests.rs"]
mod tests;
