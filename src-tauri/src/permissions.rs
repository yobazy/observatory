//! Run free: a project whose card says so runs its threads without
//! permission prompts. Its Claude threads start in bypass mode
//! (run_free_launch.rs), so Claude Code itself never asks, and one
//! `PreToolUse` hook in your Claude settings (`~/.claude/settings.json`) runs
//! this binary with `--permissions` before each tool call in a nebula thread.
//! Hooks still run in bypass mode and a `deny` still stops the call, so the
//! hook holds the hard limits. It works out the thread's project from the
//! folder it runs in (a worktree counts as its repo's; the innermost
//! project when one sits inside another), so a worktree made a moment ago is
//! covered too, and reads the app's list of projects' levels:
//!
//! - Outside a Run free project it says nothing, and Claude Code asks as usual.
//! - In bypass mode it fails closed, since saying nothing there allows: the
//!   hard limits always apply (to the checkout the thread was launched in
//!   when its folder has moved), a list it can't read refuses every call,
//!   and a thread whose project isn't on Run free any more is asked.
//! - Inside one it allows the call, anywhere on the machine and with any
//!   tool (MCP tools, skills and programs like `osascript` among them),
//!   except:
//!   - it refuses `~/Library`, your keys and sign-ins (`~/.ssh`, `~/.aws`,
//!     Claude's and git's credentials, …), paths an MCP tool is handed among them,
//!     deleting a folder outside the checkout (or the checkout itself),
//!     force-pushing main, and wiping disks;
//!   - it refuses `sudo`, `su`, `doas`, the keychain (`security`), and
//!     shutting the machine down or restarting it;
//!   - it refuses changes to files that run code or set the agent's own rules
//!     (`GUARDED`: shell startup files, `~/.gitconfig` and `git config
//!     --global`, Claude's settings and hooks in any `.claude` folder,
//!     Observatory's and nebula's own config and binary, any `claude` on your
//!     PATH, user systemd units, and crontab edits), so a thread can't take
//!     this hook or bypass mode's launcher out. File tools and read-only
//!     commands still read them; any other command naming one is refused;
//!   - one part of `~/Library` it lets threads read: WhatsApp's shared folder
//!     (`Group Containers/group.net.whatsapp.WhatsApp.shared`, with its chats
//!     in `ChatStorage.sqlite` and photos in `Message/Media`), so a project's
//!     script can pull them. Read, Grep and Glob there, `sqlite3` with
//!     `-readonly` or only queries, and `cp`/`rsync` out of it are allowed;
//!     writing, deleting or moving anything in it is refused;
//!   - `~/Library/Caches` it lets threads read too, never write;
//!   - a read-only command (`cat`, `grep`, `ls`, `cd`, …) may name a file
//!     that runs code or sets Claude's rules: reading one changes nothing;
//!   - it says nothing for the tools that ask you a question rather than for
//!     permission (`AskUserQuestion`, `ExitPlanMode`).
//!
//! It guards against mistakes; it isn't a sandbox against a hostile agent:
//! an interpreter, `base64` or a script written first can get past any list
//! of programs and paths. Paths are read as the shell would (relative ones
//! from the folder `cd` left it in, quotes taken off, symlinks followed).
//!
//! Reviewer approves (permission_judge.rs) uses the same binary from a
//! `PermissionRequest` hook: a judge model decides the calls you'd be asked.
//!
//! The hooks are in your settings only while some project uses their level
//! (permission_hooks.rs), and they're inert outside nebula threads (they check
//! `NEBULA_AGENT_ID`) and for leads, which keep their own guard (scope_guard.rs).

use crate::scope_guard::{home, lexical};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::Read;
use std::path::{Path, PathBuf};
use whatsapp::{whatsapp_no, WHATSAPP};

#[path = "permissions_lex.rs"]
mod lex;
#[path = "permissions_places.rs"]
mod places;
#[path = "permissions_shell.rs"]
mod shell;
#[path = "permissions_whatsapp.rs"]
mod whatsapp;

pub(crate) use places::current_branch;
use places::{follow, guarded_in, is_secret, own_files};
use std::cell::OnceCell;
use std::time::{Duration, Instant};

/// The flag that runs the check instead of the app.
pub const FLAG: &str = "--permissions";
pub const LEVEL_FREE: &str = "free";
pub const LEVEL_REVIEW: &str = "review";
/// What the launcher sets to the checkout a Run free thread started in.
pub const LAUNCHED: &str = "OBSERVATORY_RUN_FREE_ROOT";

/// A project's rule, as the app hands it over: its main checkout and level.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ProjectRule {
    pub root: String,
    pub level: String,
}

/// What the check reads: the projects with a rule (Ask me among them where
/// one sits inside another's folder), and threads to leave alone.
#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Config {
    #[serde(default)]
    pub projects: Vec<ProjectRule>,
    /// Leads' agent ids: their guard decides for them.
    #[serde(default)]
    pub skip: Vec<String>,
}

/// What the check says about one tool call.
#[derive(Debug, PartialEq, Eq)]
pub enum Call {
    Allow,
    Deny(String),
    /// Ask you, even in bypass mode.
    Ask(String),
    /// Nothing: Claude Code's own rules decide, as without the hook.
    Pass,
}

/// The checkout a folder is in: its top, and the repo's main checkout (the
/// same folder unless it's a worktree). None outside git.
pub(crate) fn checkout_of(dir: &Path) -> Option<(PathBuf, PathBuf)> {
    for top in dir.ancestors() {
        let git = top.join(".git");
        if git.is_dir() {
            return Some((top.to_path_buf(), top.to_path_buf()));
        }
        if let Ok(text) = std::fs::read_to_string(&git) {
            let gitdir = text.trim().strip_prefix("gitdir:")?.trim();
            let gitdir = lexical(&top.join(gitdir));
            // `<main>/.git/worktrees/<name>`
            let mut main = PathBuf::new();
            for c in gitdir.components() {
                if c.as_os_str() == ".git" {
                    return Some((top.to_path_buf(), main));
                }
                main.push(c);
            }
            return Some((top.to_path_buf(), top.to_path_buf()));
        }
    }
    None
}

/// `p` as the disk has it (`/var` is `/private/var` on macOS), or as written.
pub fn real(p: &Path) -> PathBuf {
    std::fs::canonicalize(p).unwrap_or_else(|_| lexical(p))
}

impl Config {
    /// The folders a thread in `cwd` counts as its project's, when its
    /// project is on `level`: its own checkout and the project's main one.
    /// Its project is the rule for its checkout's repo, else the innermost
    /// rule around the folder, so an Ask me project inside a Run free
    /// folder stays Ask me, and `/repo` never takes in `/repo2`.
    pub fn roots(&self, cwd: &Path, level: &str) -> Option<Vec<PathBuf>> {
        let cwd = real(cwd);
        let checkout = checkout_of(&cwd).map(|(top, main)| (real(&top), real(&main)));
        let (_, rule, roots) = self
            .projects
            .iter()
            .filter_map(|r| {
                let root = real(Path::new(&r.root));
                let depth = root.components().count();
                match &checkout {
                    Some((top, main)) if *main == root => {
                        Some(((1, depth), r, vec![top.clone(), root]))
                    }
                    _ if cwd.starts_with(&root) => Some(((0, depth), r, vec![root])),
                    _ => None,
                }
            })
            .max_by_key(|(rank, _, _)| *rank)?;
        (rule.level == level).then_some(roots)
    }
}

#[derive(Debug, PartialEq, Eq)]
enum Place {
    Project,
    Temp,
    /// WhatsApp's shared folder: the one part of `~/Library` threads may read.
    WhatsApp,
    /// `~/Library/Caches`: read freely (a browser Playwright installed, how
    /// much room caches take), never written.
    Caches,
    Library,
    Secrets,
    /// Under your home, outside the project.
    Home,
    /// Outside your home: `/usr`, `/dev/null`.
    System,
}

/// Why a write into `~/Library/Caches` is refused.
fn caches_no(p: &Path) -> String {
    format!(
        "{} is in ~/Library/Caches, which Run free only reads.",
        p.display()
    )
}

/// Tools that ask you a question rather than for permission: left to Claude.
const ASKS_YOU: &[&str] = &["AskUserQuestion", "ExitPlanMode"];

/// How long one check may take before it refuses: Claude gives the hook
/// 10 s, and a hook that runs out is blocked only where `onFailure` says so.
const DEADLINE: Duration = Duration::from_secs(3);

pub struct Check {
    pub roots: Vec<PathBuf>,
    pub home: PathBuf,
    pub cwd: PathBuf,
    pub temp: Vec<PathBuf>,
    /// The branch the thread's checkout is on, for `git push`.
    pub branch: Option<String>,
    /// Run free's own files, worked out once per check.
    pub own: OnceCell<Vec<PathBuf>>,
    /// When the check gives up and refuses.
    pub deadline: Instant,
}

impl Default for Check {
    fn default() -> Check {
        Check {
            roots: Vec::new(),
            home: PathBuf::from("/"),
            cwd: PathBuf::from("/"),
            temp: Vec::new(),
            branch: None,
            own: OnceCell::new(),
            deadline: Instant::now() + DEADLINE,
        }
    }
}

impl Check {
    /// The check for a thread in `cwd` whose project's folders are `roots`.
    pub fn new(roots: Vec<PathBuf>, home: &Path, cwd: &Path) -> Check {
        Check {
            roots,
            home: real(home),
            cwd: real(cwd),
            temp: temp_dirs(),
            branch: current_branch(cwd),
            ..Check::default()
        }
    }

    fn resolve(&self, raw: &str) -> PathBuf {
        self.resolve_in(&self.cwd, raw)
    }

    /// `raw` from `cwd`, with `~` and `$HOME` expanded and symlinks followed
    /// as far as the path exists, so a link can't hide where it leads.
    fn resolve_in(&self, cwd: &Path, raw: &str) -> PathBuf {
        let raw = raw.trim();
        let expanded = if raw == "~" || raw == "$HOME" || raw == "${HOME}" {
            self.home.clone()
        } else if let Some(rest) = raw
            .strip_prefix("~/")
            .or_else(|| raw.strip_prefix("$HOME/"))
            .or_else(|| raw.strip_prefix("${HOME}/"))
        {
            self.home.join(rest)
        } else {
            cwd.join(raw)
        };
        follow(&expanded, &[])
    }

    /// Run free's own files (permissions_places.rs), worked out once.
    fn own(&self) -> &[PathBuf] {
        self.own.get_or_init(own_files)
    }

    /// Whether this check has run past its deadline.
    fn late(&self) -> bool {
        Instant::now() > self.deadline
    }

    /// Where `p` is. `~/Library` and the secrets come first, so a project
    /// or temp folder around them (a project at `~`) never lets them in.
    fn place(&self, p: &Path) -> Place {
        if p.starts_with(self.home.join(WHATSAPP)) {
            Place::WhatsApp
        } else if p.starts_with(self.home.join("Library/Caches")) {
            Place::Caches
        } else if p.starts_with(self.home.join("Library")) {
            Place::Library
        } else if is_secret(&self.home, p) {
            Place::Secrets
        } else if self.roots.iter().any(|r| p.starts_with(r)) {
            Place::Project
        } else if self.temp.iter().any(|t| p.starts_with(t)) {
            Place::Temp
        } else if p.starts_with(&self.home) {
            Place::Home
        } else {
            Place::System
        }
    }

    fn refused(&self, p: &Path, place: &Place) -> Option<Call> {
        match place {
            Place::Library => Some(Call::Deny(format!(
                "{} is in ~/Library, which Run free never touches.",
                p.display()
            ))),
            Place::Secrets => Some(Call::Deny(format!(
                "{} holds keys or sign-ins, which Run free never touches.",
                p.display()
            ))),
            _ => None,
        }
    }

    fn file(&self, raw: Option<&str>, writes: bool) -> Call {
        let Some(raw) = raw.filter(|r| !r.trim().is_empty()) else {
            return Call::Allow;
        };
        let p = self.resolve(raw);
        let place = self.place(&p);
        if let Some(no) = self.refused(&p, &place) {
            return no;
        }
        if place == Place::WhatsApp {
            return if writes { whatsapp_no(&p) } else { Call::Allow };
        }
        if place == Place::Caches && writes {
            return Call::Deny(caches_no(&p));
        }
        if writes && self.guarded(&p) {
            return Call::Deny(format!(
                "{} runs code or sets Claude's own rules, so Run free doesn't change it.",
                p.display()
            ));
        }
        Call::Allow
    }

    fn guarded(&self, p: &Path) -> bool {
        let claude = std::env::var_os("CLAUDE_CONFIG_DIR")
            .map(PathBuf::from)
            .filter(|d| d.is_absolute());
        guarded_in(&self.home, claude.as_deref(), self.own(), p)
    }

    /// An MCP tool's or unknown tool's arguments: each string that's a path
    /// is checked as a write, so one can't be handed a key or a file that
    /// runs code.
    fn handed(&self, input: &Value) -> Call {
        fn strings<'a>(v: &'a Value, out: &mut Vec<&'a str>) {
            match v {
                Value::String(s) => out.push(s),
                Value::Array(a) => a.iter().for_each(|v| strings(v, out)),
                Value::Object(m) => m.values().for_each(|v| strings(v, out)),
                _ => {}
            }
        }
        let mut all = Vec::new();
        strings(input, &mut all);
        for s in all {
            let s = s.trim().strip_prefix("file://").unwrap_or(s.trim());
            // Relative ones (`../../.ssh/id`) are read from the thread's folder.
            let relative = s.starts_with('.') && !s.contains(' ');
            let pathy = relative
                || s.starts_with('/')
                || s.starts_with('~')
                || s.starts_with("$HOME")
                || s.starts_with("${HOME}");
            if pathy && !s.contains("://") && !s.contains('\n') {
                if let no @ Call::Deny(_) = self.file(Some(s), true) {
                    return no;
                }
            }
        }
        Call::Allow
    }

    pub fn judge(&self, tool: &str, input: &Value) -> Call {
        let s = |k: &str| input.get(k).and_then(Value::as_str);
        match tool {
            "Read" => self.file(s("file_path"), false),
            "Glob" | "Grep" | "LS" => self.file(s("path"), false),
            "NotebookRead" => self.file(s("notebook_path"), false),
            "Edit" | "Write" | "MultiEdit" => self.file(s("file_path"), true),
            "NotebookEdit" => self.file(s("notebook_path"), true),
            "Bash" => self.shell(s("command").unwrap_or("")),
            t if ASKS_YOU.contains(&t) => Call::Pass,
            // MCP tools, skills, slash commands and tools not known yet.
            _ => self.handed(input),
        }
    }
}

/// What the hook prints: nothing for Pass, so Claude Code's own rules decide.
pub fn hook_output(c: &Call) -> Option<Value> {
    let (decision, reason) = match c {
        Call::Pass => return None,
        Call::Allow => ("allow", "this project runs free."),
        Call::Deny(r) => ("deny", r.as_str()),
        Call::Ask(r) => ("ask", r.as_str()),
    };
    Some(json!({ "hookSpecificOutput": {
        "hookEventName": "PreToolUse",
        "permissionDecision": decision,
        "permissionDecisionReason": format!("Observatory: {reason}"),
    }}))
}

pub fn temp_dirs() -> Vec<PathBuf> {
    let mut out = vec![
        PathBuf::from("/tmp"),
        PathBuf::from("/private/tmp"),
        PathBuf::from("/var/folders"),
        PathBuf::from("/private/var/folders"),
    ];
    if let Some(t) = std::env::var_os("TMPDIR") {
        out.push(lexical(Path::new(&t)));
        out.push(real(Path::new(&t)));
    }
    out
}

/// The verdict for one hook call. `config` is the app's list, or why it
/// couldn't be read; `launched` the checkout the launcher started a Run free
/// thread in. Outside bypass mode it's Run free's check or nothing. In
/// bypass mode, where nothing allows, it fails closed: the hard limits hold
/// for every thread, an unreadable list refuses, and a thread whose project
/// isn't on Run free (switched off since it started, or never) is asked.
pub fn verdict(
    config: Result<&Config, &str>,
    call: &Value,
    agent: &str,
    home: &Path,
    launched: Option<&Path>,
) -> Call {
    if agent.is_empty() {
        return Call::Pass;
    }
    let tool = call.get("tool_name").and_then(Value::as_str).unwrap_or("");
    let input = call.get("tool_input").cloned().unwrap_or(Value::Null);
    let cwd = call.get("cwd").and_then(Value::as_str).map(PathBuf::from);
    let bypass = call.get("permission_mode").and_then(Value::as_str) == Some("bypassPermissions");
    if !bypass {
        let (Ok(config), Some(cwd)) = (config, cwd) else {
            return Call::Pass;
        };
        if config.skip.iter().any(|s| s == agent) {
            return Call::Pass;
        }
        return match config.roots(&cwd, LEVEL_FREE) {
            Some(roots) => Check::new(roots, home, &cwd).judge(tool, &input),
            None => Call::Pass,
        };
    }
    if ASKS_YOU.contains(&tool) {
        return Call::Pass;
    }
    let config = match config {
        Ok(c) => c,
        Err(e) => {
            return Call::Deny(format!(
                "this thread runs in bypass mode and Run free's list couldn't be read ({e}), so every call is refused until it can."
            ))
        }
    };
    let Some(cwd) = cwd.or_else(|| launched.map(Path::to_path_buf)) else {
        return Call::Deny("this call names no folder, so bypass mode refuses it.".into());
    };
    let lead = config.skip.iter().any(|s| s == agent);
    // Its project: where it runs now, else the checkout it was started in.
    let free = (!lead)
        .then(|| {
            config
                .roots(&cwd, LEVEL_FREE)
                .or_else(|| launched.and_then(|l| config.roots(l, LEVEL_FREE)))
        })
        .flatten();
    let roots = free.clone().unwrap_or_else(|| {
        let from = launched.unwrap_or(&cwd);
        checkout_of(&real(from)).map_or_else(Vec::new, |(top, main)| vec![real(&top), real(&main)])
    });
    match Check::new(roots, home, &cwd).judge(tool, &input) {
        no @ Call::Deny(_) => no,
        yes if free.is_some() => yes,
        _ => Call::Ask(
            "this thread runs in bypass mode, but its project isn't on Run free (any more), so Observatory asks.".into(),
        ),
    }
}

/// The app's list at `path`, with the leads the app has started since it
/// last wrote it (scope_guard.rs keeps them), or why it couldn't be read.
pub fn read_config(path: Option<&Path>) -> Result<Config, String> {
    let path = path.ok_or("no list was named")?;
    let text = std::fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let mut config: Config =
        serde_json::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))?;
    config.skip.extend(places::lead_ids());
    Ok(config)
}

/// `--permissions --config <file>`, with the tool call on stdin.
pub fn run_cli(args: &[String]) -> i32 {
    let mut config_path = None;
    let mut it = args.iter();
    while let Some(a) = it.next() {
        if a == "--config" {
            config_path = it.next().map(PathBuf::from);
        }
    }
    let config = read_config(config_path.as_deref());
    let mut stdin = String::new();
    let _ = std::io::stdin().read_to_string(&mut stdin);
    let call: Value = serde_json::from_str(&stdin).unwrap_or(Value::Null);
    let agent = std::env::var("NEBULA_AGENT_ID").unwrap_or_default();
    if call.get("hook_event_name").and_then(Value::as_str) == Some("PermissionRequest") {
        let log = config_path
            .as_deref()
            .and_then(Path::parent)
            .map(crate::permission_log::log_path);
        let config = config.unwrap_or_default();
        return crate::permission_judge::run(&config, &call, &agent, home(), log.as_deref());
    }
    let launched = std::env::var_os(LAUNCHED).map(PathBuf::from);
    let verdict = verdict(
        config.as_ref().map_err(String::as_str),
        &call,
        &agent,
        &home(),
        launched.as_deref(),
    );
    if let Some(out) = hook_output(&verdict) {
        println!("{out}");
    }
    0
}

#[cfg(test)]
#[path = "permissions_s113_tests.rs"]
mod s113_tests;
#[cfg(test)]
#[path = "permissions_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "permissions_review_tests.rs"]
mod review_tests;
