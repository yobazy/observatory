//! Run free: a project whose card says so runs its threads without
//! permission prompts. Its Claude threads start in bypass mode
//! (run_free_launch.rs), so Claude Code itself never asks, and one
//! `PreToolUse` hook in your Claude settings (`~/.claude/settings.json`) runs
//! this binary with `--permissions` before each tool call in a nebula thread.
//! Hooks still run in bypass mode and a `deny` still stops the call, so the
//! hook holds the hard limits. It works out the thread's project from the
//! folder it runs in (a worktree counts as its repo's), so a worktree made a
//! moment ago is covered too, and reads the app's list of Run free projects:
//!
//! - Outside a Run free project it says nothing, and Claude Code asks as usual.
//! - Inside one it allows the call, anywhere on the machine and with any
//!   tool (MCP tools, skills and programs like `osascript` among them),
//!   except:
//!   - it refuses `~/Library`, your keys and sign-ins (`~/.ssh`, `~/.aws`, …),
//!     deleting a folder outside the checkout (or the checkout itself),
//!     force-pushing main, and wiping disks;
//!   - it refuses `sudo`, `su`, `doas`, the keychain (`security`), and
//!     shutting the machine down or restarting it;
//!   - it refuses changes to files that run code or set the agent's own rules
//!     (`GUARDED`: shell startup files, `~/.gitconfig` and `git config
//!     --global`, Claude's settings and hooks in any `.claude` folder,
//!     Observatory's and nebula's own config), so a thread can't take this
//!     hook or bypass mode's launcher out. File tools still read them; a
//!     shell command naming one is refused, since it can't be told from a read;
//!   - one part of `~/Library` it lets threads read: WhatsApp's shared folder
//!     (`Group Containers/group.net.whatsapp.WhatsApp.shared`, with its chats
//!     in `ChatStorage.sqlite` and photos in `Message/Media`), so a project's
//!     script can pull them. Read, Grep and Glob there, `sqlite3` with
//!     `-readonly` or only queries, and `cp`/`rsync` out of it are allowed;
//!     writing, deleting or moving anything in it is refused;
//!   - it says nothing for the tools that ask you a question rather than for
//!     permission (`AskUserQuestion`, `ExitPlanMode`).
//!
//! Reviewer approves (permission_judge.rs) uses the same binary from a
//! `PermissionRequest` hook: a judge model decides the calls you'd be asked.
//!
//! The hooks are in your settings only while some project uses their level
//! (permission_hooks.rs), and they're inert outside nebula threads (they check
//! `NEBULA_AGENT_ID`) and for leads, which keep their own guard (scope_guard.rs).

use crate::scope_guard::{home, lexical, segments, subcommand, words};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use shell::{git_config_writes, refused_program};
use std::io::Read;
use std::path::{Path, PathBuf};
use whatsapp::{rejoin_group_containers, whatsapp_no, WHATSAPP};

#[path = "permissions_shell.rs"]
mod shell;
#[path = "permissions_whatsapp.rs"]
mod whatsapp;

/// The flag that runs the check instead of the app.
pub const FLAG: &str = "--permissions";
pub const LEVEL_FREE: &str = "free";
pub const LEVEL_REVIEW: &str = "review";

/// A project's rule, as the app hands it over: its main checkout and level.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ProjectRule {
    pub root: String,
    pub level: String,
}

/// What the check reads: the projects with a rule, and threads to leave alone.
#[derive(Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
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
    /// The folders a thread in `cwd` counts as its project's, when it's in a
    /// project on `level`: its own checkout and the project's main one.
    pub fn roots(&self, cwd: &Path, level: &str) -> Option<Vec<PathBuf>> {
        let cwd = real(cwd);
        let checkout = checkout_of(&cwd).map(|(top, main)| (real(&top), real(&main)));
        self.projects
            .iter()
            .filter(|r| r.level == level)
            .find_map(|r| {
                let root = real(Path::new(&r.root));
                match &checkout {
                    Some((top, main)) if *main == root => Some(vec![top.clone(), root]),
                    _ if cwd.starts_with(&root) => Some(vec![root]),
                    _ => None,
                }
            })
    }
}

#[derive(Debug, PartialEq, Eq)]
enum Place {
    Project,
    Temp,
    /// WhatsApp's shared folder: the one part of `~/Library` threads may read.
    WhatsApp,
    Library,
    Secrets,
    /// Under your home, outside the project.
    Home,
    /// Outside your home: `/usr`, `/dev/null`.
    System,
}

/// Where keys and sign-ins live, under your home.
const SECRETS: &[&str] = &[
    ".ssh",
    ".aws",
    ".gnupg",
    ".netrc",
    ".kube",
    ".docker/config.json",
    ".config/gh",
    ".config/gcloud",
];

/// Files under your home that run code or set the agent's own rules: shell
/// startup files, git's config, and Claude's MCP servers. Run free refuses
/// changing them; reading them stays allowed.
const GUARDED: &[&str] = &[
    ".zshrc",
    ".zprofile",
    ".zshenv",
    ".zlogin",
    ".zlogout",
    ".bashrc",
    ".bash_profile",
    ".bash_login",
    ".bash_logout",
    ".profile",
    ".config/fish",
    ".gitconfig",
    ".config/git",
    ".claude.json",
];
/// The same, in any `.claude` folder (yours, a checkout's) and in
/// `$CLAUDE_CONFIG_DIR`: its settings and hooks, so a thread can't take Run
/// free's own hook out, turn hooks off, or add one of its own.
const CLAUDE_GUARDED: &[&str] = &[
    "settings.json",
    "settings.local.json",
    "hooks",
    ".claude.json",
];

/// Whether `p` is one of the guarded files, with Claude's settings folder
/// at `claude` as well as any `.claude` folder, and `own` the folders that
/// hold Observatory's and nebula's config (the hook's list, bypass mode's
/// launcher, the harness it's named in).
fn guarded(home: &Path, claude: Option<&Path>, own: &[PathBuf], p: &Path) -> bool {
    let named_claude = p
        .ancestors()
        .filter(|a| a.file_name().is_some_and(|n| n == ".claude"))
        .map(Path::to_path_buf);
    GUARDED.iter().any(|g| p.starts_with(home.join(g)))
        || own.iter().any(|d| p.starts_with(d))
        || named_claude
            .chain(claude.map(Path::to_path_buf))
            .any(|d| CLAUDE_GUARDED.iter().any(|f| p.starts_with(d.join(f))))
}

/// The folders whose files set how Run free itself works: Observatory's
/// config (permissions.json, the launcher) and nebula's (its harnesses).
fn own_config() -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = crate::app_dirs::config_dir().into_iter().collect();
    for f in [
        nebula_core::paths::config_path(),
        nebula_core::paths::config_local_path(),
    ] {
        out.push(lexical(&f));
    }
    out
}

/// Programs that wipe or repartition disks.
const WIPES: &[&str] = &["diskutil", "dd", "mkfs", "fdisk", "newfs_apfs"];
/// Tools that ask you a question rather than for permission: left to Claude.
const ASKS_YOU: &[&str] = &["AskUserQuestion", "ExitPlanMode"];

pub struct Check {
    pub roots: Vec<PathBuf>,
    pub home: PathBuf,
    pub cwd: PathBuf,
    pub temp: Vec<PathBuf>,
}

impl Check {
    fn resolve(&self, raw: &str) -> PathBuf {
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
            self.cwd.join(raw)
        };
        lexical(&expanded)
    }

    /// Where `p` is. `~/Library` and the secrets come first, so a project
    /// or temp folder around them (a project at `~`) never lets them in.
    fn place(&self, p: &Path) -> Place {
        if p.starts_with(self.home.join(WHATSAPP)) {
            Place::WhatsApp
        } else if p.starts_with(self.home.join("Library")) {
            Place::Library
        } else if SECRETS.iter().any(|s| p.starts_with(self.home.join(s))) {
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
        if writes && self.guarded(&p) {
            return Call::Deny(format!(
                "{} runs code or sets Claude's own rules, so Run free doesn't change it.",
                p.display()
            ));
        }
        Call::Allow
    }

    fn removes(&self, args: &[String]) -> Option<Call> {
        let recursive = args.iter().any(|a| {
            a == "--recursive"
                || (a.starts_with('-') && !a.starts_with("--") && a.contains(['r', 'R']))
        });
        if !recursive {
            return None;
        }
        for a in args.iter().filter(|a| !a.starts_with('-')) {
            let p = self.resolve(a);
            let inside = matches!(self.place(&p), Place::Project | Place::Temp);
            if !inside || self.roots.contains(&p) || self.temp.contains(&p) {
                return Some(Call::Deny(format!(
                    "Run free doesn't delete {}: only folders inside the checkout.",
                    p.display()
                )));
            }
        }
        None
    }

    fn pushes(&self, args: &[String]) -> Option<Call> {
        let force = args.iter().any(|a| {
            a == "-f"
                || a.starts_with("--force")
                || (a.starts_with('-') && !a.starts_with("--") && a.contains('f'))
        }) || args.iter().any(|a| a.starts_with('+'));
        if !force {
            return None;
        }
        let main = args.iter().any(|a| {
            let dest = a.trim_start_matches('+');
            let dest = dest.rsplit(':').next().unwrap_or(dest);
            let dest = dest.strip_prefix("refs/heads/").unwrap_or(dest);
            dest == "main" || dest == "master"
        });
        main.then(|| Call::Deny("Run free never force-pushes main.".into()))
    }

    fn guarded(&self, p: &Path) -> bool {
        let claude = std::env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from);
        let claude = claude.as_deref().filter(|d| d.is_absolute());
        guarded(&self.home, claude, &own_config(), p)
    }

    fn shell(&self, command: &str) -> Call {
        if let Some(no) = self.whatsapp_writes(command) {
            return no;
        }
        if let Some(no) = refused_program(command, 0) {
            return no;
        }
        // `git config --global x y` changes ~/.gitconfig without naming it.
        if segments(command).iter().any(|seg| git_config_writes(seg)) {
            return Call::Deny(
                "`git config --global` changes ~/.gitconfig, which runs code, so Run free doesn't."
                    .into(),
            );
        }
        let words = rejoin_group_containers(words(command));
        // Each program and its arguments, up to the next operator.
        for (i, w) in words.iter().enumerate() {
            let name = w.rsplit('/').next().unwrap_or(w);
            let rest = &words[i + 1..];
            if WIPES.contains(&name) {
                return Call::Deny(format!("Run free never runs `{name}`."));
            }
            if name == "rm" {
                if let Some(no) = self.removes(rest) {
                    return no;
                }
            }
            if name == "git" && subcommand(rest) == Some("push") {
                if let Some(no) = self.pushes(rest) {
                    return no;
                }
            }
        }
        for w in &words {
            // `--file=/x` names a path too.
            let w = w.rsplit_once('=').map_or(w.as_str(), |(_, v)| v);
            let pathy = w.starts_with('/')
                || w.starts_with('~')
                || w.starts_with("$HOME")
                || w.starts_with("${HOME}");
            if !pathy || w.contains("://") {
                continue;
            }
            let p = self.resolve(w);
            let place = self.place(&p);
            if let Some(no) = self.refused(&p, &place) {
                return no;
            }
            // Writes into it were refused above, so this mention only reads.
            if place == Place::WhatsApp {
                continue;
            }
            // A command can change a file it names in too many ways to tell
            // apart, so any mention of a guarded one is refused.
            if self.guarded(&p) {
                return Call::Deny(format!(
                    "{} runs code or sets Claude's own rules, so Run free doesn't run commands that name it. Read it with the Read tool.",
                    p.display()
                ));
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
            _ => Call::Allow,
        }
    }
}

/// What the hook prints: nothing for Pass, so Claude Code's own rules decide.
pub fn hook_output(c: &Call) -> Option<Value> {
    let (decision, reason) = match c {
        Call::Pass => return None,
        Call::Allow => ("allow", "this project runs free."),
        Call::Deny(r) => ("deny", r.as_str()),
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
    }
    out
}

/// The verdict for one hook call: the app's config, the tool call as Claude
/// Code sends it on stdin, and the thread's agent id.
pub fn decide(config: &Config, call: &Value, agent: &str, home: PathBuf) -> Call {
    if agent.is_empty() || config.skip.iter().any(|s| s == agent) {
        return Call::Pass;
    }
    let Some(cwd) = call.get("cwd").and_then(Value::as_str).map(PathBuf::from) else {
        return Call::Pass;
    };
    let Some(roots) = config.roots(&cwd, LEVEL_FREE) else {
        return Call::Pass;
    };
    let check = Check {
        roots,
        home: real(&home),
        cwd: real(&cwd),
        temp: temp_dirs(),
    };
    let tool = call.get("tool_name").and_then(Value::as_str).unwrap_or("");
    let input = call.get("tool_input").cloned().unwrap_or(Value::Null);
    check.judge(tool, &input)
}

/// `--permissions --config <file>`, with the tool call on stdin. Any trouble
/// reading either says nothing, so the usual prompt shows.
pub fn run_cli(args: &[String]) -> i32 {
    let mut config_path = None;
    let mut it = args.iter();
    while let Some(a) = it.next() {
        if a == "--config" {
            config_path = it.next().map(PathBuf::from);
        }
    }
    let config: Config = config_path
        .as_ref()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default();
    let mut stdin = String::new();
    let _ = std::io::stdin().read_to_string(&mut stdin);
    let call: Value = serde_json::from_str(&stdin).unwrap_or(Value::Null);
    let agent = std::env::var("NEBULA_AGENT_ID").unwrap_or_default();
    if call.get("hook_event_name").and_then(Value::as_str) == Some("PermissionRequest") {
        let log = config_path
            .as_deref()
            .and_then(Path::parent)
            .map(crate::permission_log::log_path);
        return crate::permission_judge::run(&config, &call, &agent, home(), log.as_deref());
    }
    if let Some(out) = hook_output(&decide(&config, &call, &agent, home())) {
        println!("{out}");
    }
    0
}

#[cfg(test)]
#[path = "permissions_tests.rs"]
mod tests;
