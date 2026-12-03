//! Every thread's guard: keeps each agent to its own project. Each worktree
//! gets a `PreToolUse` hook in `.claude/settings.local.json`, the file nebula
//! keeps its own hooks in. It's inert outside nebula sessions (it checks
//! `NEBULA_AGENT_ID`, the way nebula's hooks do), and runs this binary with
//! `--scope-guard`, which finds the agent in the app's `scopes.json`, reads
//! the tool call on stdin, and allows it, asks you about it, or refuses it.
//! An agent the file doesn't name is let through as before.
//!
//! A project lead (S31):
//!
//! - Reading inside the project (its checkout and worktrees) or the lead's
//!   notes folder is fine; anywhere else asks, and `~/Library` is refused.
//! - Writing is only for its notes. A lead never edits the project's files:
//!   it starts a task for that.
//! - Shell commands that start, send, move or merge (`nebula spawn`, `git
//!   push`, `gh pr merge`, …) are refused, since Observatory does those for
//!   it within its level; paths under your home outside the project ask.
//! - `observatory://` links are refused at Watch, and need `from=` above it,
//!   so the app knows which lead sent them.
//!
//! The top lead keeps a lead's rules, except that it reads anywhere (but
//! `~/Library`) and may start tasks in any project.
//!
//! A task thread (S32):
//!
//! - Reads anywhere in its project, and edits anywhere in its own worktree;
//!   edits elsewhere in the project ask.
//! - Reads, edits and paths outside the project ask, `~/Library` is refused.
//! - `nebula spawn` only in its own project, and `nebula ask`/`send` only to
//!   threads in its project (or `Lead`, the top lead). Work elsewhere goes
//!   through the top lead, which each reason says.
//! - A card with "Keep threads to this project" off lets its threads through.
//!
//! Each `nebula spawn` the guard lets through gets a line in `spawns.log`,
//! beside `scopes.json`, so the app can tell who started the new thread.
//!
//! The older `--lead-guard` hook (S31, in a lead's main checkout only) still
//! runs, so a checkout the app hasn't rewritten yet keeps its guard.

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};

use crate::traffic;

/// The flag S31's per-lead hook runs the guard with.
pub const FLAG: &str = "--lead-guard";
/// The flag every worktree's hook runs the guard with.
pub const SCOPE_FLAG: &str = "--scope-guard";

/// What the guard says about one tool call.
#[derive(Debug, PartialEq, Eq)]
pub enum Verdict {
    Allow,
    Ask(String),
    Deny(String),
}

/// A lead's limits: where its project is, where its notes are, its level.
pub struct Guard {
    pub roots: Vec<PathBuf>,
    /// The folder its notes file is in (and the answers log beside it).
    pub notes: PathBuf,
    pub level: u8,
    pub home: PathBuf,
    pub cwd: PathBuf,
    /// The top lead: reads anywhere and may start tasks in any project.
    pub top: bool,
}

#[derive(Debug, PartialEq, Eq)]
enum Place {
    Notes,
    Project,
    Library,
    /// Under your home, outside the project: another repo, your documents.
    Home,
    /// Outside your home: `/usr`, `/tmp`, `/dev/null`.
    System,
}

/// `p` without `.` and `..`, without touching the disk.
pub(crate) fn lexical(p: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other),
        }
    }
    out
}

/// Nebula's subcommands a lead may run: they only read, title or show.
const NEBULA_OK: &[&str] = &[
    "ask", "read", "sessions", "rename", "open", "help", "--help", "-h",
];
/// git subcommands that change the checkout or the remote.
const GIT_NO: &[&str] = &[
    "push",
    "merge",
    "commit",
    "reset",
    "checkout",
    "switch",
    "rebase",
    "worktree",
    "branch",
    "tag",
    "cherry-pick",
    "revert",
    "stash",
    "clean",
];

/// `raw` as an absolute path: `~` and `$HOME` expanded, relative to `cwd`.
fn resolve_in(home: &Path, cwd: &Path, raw: &str) -> PathBuf {
    let raw = raw.trim();
    let expanded = if raw == "~" || raw == "$HOME" || raw == "${HOME}" {
        home.to_path_buf()
    } else if let Some(rest) = raw
        .strip_prefix("~/")
        .or_else(|| raw.strip_prefix("$HOME/"))
        .or_else(|| raw.strip_prefix("${HOME}/"))
    {
        home.join(rest)
    } else {
        cwd.join(raw)
    };
    lexical(&expanded)
}

impl Guard {
    fn resolve(&self, raw: &str) -> PathBuf {
        resolve_in(&self.home, &self.cwd, raw)
    }

    fn place(&self, p: &Path) -> Place {
        if p.starts_with(&self.notes) {
            Place::Notes
        } else if self.roots.iter().any(|r| p.starts_with(r)) {
            Place::Project
        } else if p.starts_with(self.home.join("Library")) {
            Place::Library
        } else if p.starts_with(&self.home) {
            Place::Home
        } else {
            Place::System
        }
    }

    fn reading(&self, raw: Option<&str>) -> Verdict {
        let Some(raw) = raw.filter(|r| !r.trim().is_empty()) else {
            return Verdict::Allow;
        };
        let p = self.resolve(raw);
        match self.place(&p) {
            Place::Notes | Place::Project => Verdict::Allow,
            Place::Library => Verdict::Deny(format!(
                "{} is in ~/Library, which a lead never reads.",
                p.display()
            )),
            Place::Home | Place::System if self.top => Verdict::Allow,
            Place::Home | Place::System => {
                Verdict::Ask(format!("{} is outside this lead's project.", p.display()))
            }
        }
    }

    fn writing(&self, raw: Option<&str>) -> Verdict {
        let p = self.resolve(raw.unwrap_or(""));
        match self.place(&p) {
            Place::Notes => Verdict::Allow,
            Place::Project => Verdict::Deny(
                "A lead doesn't edit the project's files. Start a task for it instead (START <branch>: <brief>, or a new-task link).".into(),
            ),
            _ => Verdict::Deny(format!("{} is outside this lead's project; a lead only writes its notes.", p.display())),
        }
    }

    fn shell(&self, command: &str) -> Verdict {
        if command.contains("observatory://") {
            if self.level < 2 {
                return Verdict::Deny("At Watch, a lead only keeps notes and answers questions: it doesn't open observatory:// links.".into());
            }
            if !command.contains("from=") {
                return Verdict::Deny("An observatory:// link from a lead has to say who it's from: add &from=$NEBULA_AGENT_ID.".into());
            }
        }
        let words = words(command);
        for (i, w) in words.iter().enumerate() {
            let next = subcommand(&words[i + 1..]);
            let name = w.rsplit('/').next().unwrap_or(w);
            if name == "nebula" {
                if let Some(sub) = next {
                    // The top lead starts tasks in any project (3B).
                    let starts = sub == "spawn"
                        || (sub == "orchestrator"
                            && words
                                .iter()
                                .skip(i + 2)
                                .find(|w| !w.starts_with('-'))
                                .map(String::as_str)
                                == Some("spawn"));
                    if !NEBULA_OK.contains(&sub) && !(self.top && starts) {
                        return Verdict::Deny(format!(
                            "A lead doesn't run `nebula {sub}`: Observatory starts and sends for it, within its level. Write an action line instead."
                        ));
                    }
                }
            }
            if name == "git" {
                if let Some(sub) = next.filter(|s| GIT_NO.contains(s)) {
                    return Verdict::Deny(format!("A lead doesn't run `git {sub}`: tasks change the project, in their own worktrees."));
                }
            }
            if name == "gh"
                && words.get(i + 1).map(String::as_str) == Some("pr")
                && words.get(i + 2).map(String::as_str) == Some("merge")
            {
                return Verdict::Deny("A lead doesn't merge PRs itself: at Merge and release, write MERGE #<number>: <why> and Observatory merges it.".into());
            }
            if name == "gh" && words.get(i + 1).map(String::as_str) == Some("release") {
                return Verdict::Deny("A lead doesn't cut releases itself: at Merge and release, write RELEASE <branch>: <brief>.".into());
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
            match self.place(&p) {
                Place::Library => {
                    return Verdict::Deny(format!(
                        "{} is in ~/Library, which a lead never touches.",
                        p.display()
                    ))
                }
                Place::Home if !self.top => {
                    return Verdict::Ask(format!("{} is outside this lead's project.", p.display()))
                }
                _ => {}
            }
        }
        Verdict::Allow
    }

    pub fn judge(&self, tool: &str, input: &Value) -> Verdict {
        let s = |k: &str| input.get(k).and_then(Value::as_str);
        match tool {
            "Read" => self.reading(s("file_path")),
            "Glob" | "Grep" | "LS" => self.reading(s("path")),
            "NotebookRead" => self.reading(s("notebook_path")),
            "Edit" | "Write" | "MultiEdit" => self.writing(s("file_path")),
            "NotebookEdit" => self.writing(s("notebook_path")),
            "Bash" => self.shell(s("command").unwrap_or("")),
            _ => Verdict::Allow,
        }
    }
}

/// A command's words, near enough: split on spaces and shell operators,
/// quotes dropped.
pub(crate) fn words(command: &str) -> Vec<String> {
    command
        .split(|c: char| {
            c.is_whitespace() || matches!(c, ';' | '|' | '&' | '(' | ')' | '<' | '>' | '`')
        })
        .map(|w| w.trim_matches(|c| c == '"' || c == '\''))
        .filter(|w| !w.is_empty())
        .map(String::from)
        .collect()
}

/// The subcommand in a program's arguments: the first word that isn't a
/// flag, skipping `-C <dir>` and `-c <key=value>` as git takes them.
pub(crate) fn subcommand(args: &[String]) -> Option<&str> {
    let mut i = 0;
    while let Some(a) = args.get(i) {
        if a == "-C" || a == "-c" {
            i += 2;
        } else if a.starts_with('-') {
            i += 1;
        } else {
            return Some(a);
        }
    }
    None
}

// ---- reading a command more closely ----

/// A command line as the shell splits it: one list of words per simple
/// command (`a && b; c | d` is four), quotes kept together and taken off.
fn segments(command: &str) -> Vec<Vec<String>> {
    let mut out = Vec::new();
    let mut seg: Vec<String> = Vec::new();
    let mut word = String::new();
    let mut in_word = false;
    let mut chars = command.chars().peekable();
    let mut quote: Option<char> = None;
    while let Some(c) = chars.next() {
        match quote {
            Some('\'') if c == '\'' => quote = None,
            Some('"') if c == '"' => quote = None,
            Some('"') if c == '\\' => {
                if let Some(n) = chars.next() {
                    word.push(n);
                }
            }
            Some(_) => word.push(c),
            None => match c {
                '\'' | '"' => {
                    quote = Some(c);
                    in_word = true;
                }
                '\\' => {
                    if let Some(n) = chars.next() {
                        word.push(n);
                        in_word = true;
                    }
                }
                ';' | '|' | '&' | '(' | ')' | '\n' | '`' => {
                    if in_word {
                        seg.push(std::mem::take(&mut word));
                        in_word = false;
                    }
                    if !seg.is_empty() {
                        out.push(std::mem::take(&mut seg));
                    }
                }
                c if c.is_whitespace() => {
                    if in_word {
                        seg.push(std::mem::take(&mut word));
                        in_word = false;
                    }
                }
                c => {
                    word.push(c);
                    in_word = true;
                }
            },
        }
    }
    if in_word {
        seg.push(word);
    }
    if !seg.is_empty() {
        out.push(seg);
    }
    out
}

/// nebula's flags that take a value, as `spawn`, `ask` and `orchestrator`
/// take them.
const NEBULA_VALUED: &[&str] = &[
    "--kind",
    "--worktree",
    "--base",
    "--project",
    "--timeout",
    "--bytes",
    "--tab",
    "--model",
];

/// One `nebula …` in a command: its subcommand (`orchestrator spawn` reads as
/// `spawn`), the project it names, and its other words.
#[derive(Debug, PartialEq, Eq)]
struct NebulaCall {
    sub: String,
    project: Option<String>,
    args: Vec<String>,
}

/// Every `nebula …` in a command.
fn nebula_calls(command: &str) -> Vec<NebulaCall> {
    let mut out = Vec::new();
    for seg in segments(command) {
        let Some(at) = seg
            .iter()
            .position(|w| w.rsplit('/').next() == Some("nebula"))
        else {
            continue;
        };
        let mut rest = seg[at + 1..].iter();
        let Some(mut sub) = rest.next().cloned() else {
            continue;
        };
        if sub == "orchestrator" {
            let Some(s) = rest.next() else { continue };
            sub = s.clone();
        }
        let mut project = None;
        let mut args = Vec::new();
        while let Some(w) = rest.next() {
            if let Some((flag, value)) = w.split_once('=').filter(|(f, _)| f.starts_with("--")) {
                if flag == "--project" {
                    project = Some(value.to_string());
                }
            } else if NEBULA_VALUED.contains(&w.as_str()) {
                let value = rest.next().cloned();
                if w == "--project" {
                    project = value;
                }
            } else if !w.starts_with('-') {
                args.push(w.clone());
            }
        }
        out.push(NebulaCall { sub, project, args });
    }
    out
}

// ---- every agent's limits, as the app writes them ----

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Task,
    Lead,
    Top,
}

fn yes() -> bool {
    true
}

/// One agent's entry in `scopes.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Scope {
    pub id: String,
    /// Its title, so `nebula ask <name>` can be placed.
    #[serde(default)]
    pub name: String,
    pub kind: Kind,
    /// Its project's id and name.
    pub project: String,
    #[serde(default)]
    pub project_name: String,
    /// Its project's folders: the repo, every worktree, the folder they sit
    /// in (and your notes folder, for a lead).
    #[serde(default)]
    pub roots: Vec<String>,
    /// Its worktree's id and folder.
    #[serde(default)]
    pub worktree: String,
    #[serde(default)]
    pub worktree_path: String,
    /// Its project lead's level (its own, for a lead); None with no lead.
    #[serde(default)]
    pub level: Option<u8>,
    /// A lead's notes file.
    #[serde(default)]
    pub notes: Option<String>,
    /// False when its card's "Keep threads to this project" is off.
    #[serde(default = "yes")]
    pub guarded: bool,
}

#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Scopes {
    #[serde(default)]
    pub agents: Vec<Scope>,
}

impl Scopes {
    fn get(&self, id: &str) -> Option<&Scope> {
        self.agents.iter().find(|a| a.id == id)
    }

    /// The agents a session name could mean, as nebula resolves one: its id
    /// (or the start of it), its exact title, else titles that contain it.
    fn named(&self, target: &str) -> Vec<&Scope> {
        let t = target.trim().to_lowercase();
        if t.is_empty() {
            return vec![];
        }
        let exact: Vec<&Scope> = self
            .agents
            .iter()
            .filter(|a| a.id == target || a.name.to_lowercase() == t)
            .collect();
        if !exact.is_empty() {
            return exact;
        }
        self.agents
            .iter()
            .filter(|a| a.id.starts_with(target) || a.name.to_lowercase().contains(&t))
            .collect()
    }

    /// The agent id a session name means, for the traffic log: `Lead` is the
    /// top lead, `Lead <project>` that project's lead, else the one agent the
    /// name matches. A name it can't place is kept as given.
    fn agent_id(&self, target: &str) -> String {
        let t = target.trim();
        let lower = t.to_lowercase();
        let lead = if lower == "lead" {
            self.agents.iter().find(|a| a.kind == Kind::Top)
        } else if let Some(p) = lower.strip_prefix("lead ") {
            let p = p.trim();
            self.agents.iter().find(|a| {
                a.kind == Kind::Lead && (a.project_name.to_lowercase() == p || a.project == p)
            })
        } else {
            None
        };
        if let Some(a) = lead {
            return a.id.clone();
        }
        match self.named(t).as_slice() {
            [one] => one.id.clone(),
            _ => t.to_string(),
        }
    }

    /// A project's id from its id or name, kept as given when no agent's in it.
    fn project_id(&self, name: &str) -> String {
        self.agents
            .iter()
            .find(|a| a.project == name || a.project_name.eq_ignore_ascii_case(name))
            .map_or_else(|| name.to_string(), |a| a.project.clone())
    }
}

/// What a task thread is told whenever it's stopped or asked about.
const HAND_OFF: &str =
    "For work outside this thread's project, ask the top lead: nebula ask Lead \"<what you need>\".";

/// Home folders a thread reads its tools from: Claude's own, and the
/// toolchains' (`~/.local/bin/nebula`, `~/.cargo/bin/cargo`).
const TOOL_DIRS: &[&str] = &[
    ".claude", ".local", ".cargo", ".rustup", ".npm", ".nvm", ".bun", ".pyenv", ".cache",
];

/// Folders outside your home a thread reads from without asking: the
/// system's own and its toolchains'. Anything else outside its project asks.
const SYSTEM_READS: &[&str] = &[
    "/usr",
    "/bin",
    "/sbin",
    "/opt",
    "/etc",
    "/private/etc",
    "/dev",
    "/System",
    "/Library",
    "/Applications",
    "/nix",
];
/// Folders a thread writes scratch files to without asking.
const TEMP_DIRS: &[&str] = &[
    "/tmp",
    "/private/tmp",
    "/var/folders",
    "/private/var/folders",
    "/dev",
];

/// A task thread's limits.
struct TaskGuard<'a> {
    me: &'a Scope,
    all: &'a Scopes,
    roots: Vec<PathBuf>,
    worktree: PathBuf,
    home: PathBuf,
    cwd: PathBuf,
    /// `$TMPDIR`, beside TEMP_DIRS.
    temp: Option<PathBuf>,
}

impl TaskGuard<'_> {
    fn project(&self) -> &str {
        if self.me.project_name.is_empty() {
            &self.me.project
        } else {
            &self.me.project_name
        }
    }

    fn leaving(&self, why: String) -> String {
        format!("Leaving {}: {why} {HAND_OFF}", self.project())
    }

    fn place(&self, p: &Path) -> Place {
        if self.roots.iter().any(|r| p.starts_with(r)) {
            Place::Project
        } else if p.starts_with(self.home.join("Library")) {
            Place::Library
        } else if p.starts_with(&self.home) {
            Place::Home
        } else {
            Place::System
        }
    }

    /// In its own worktree, and not in another worktree inside it.
    fn own(&self, p: &Path) -> bool {
        p.starts_with(&self.worktree)
            && !self
                .roots
                .iter()
                .any(|r| r != &self.worktree && r.starts_with(&self.worktree) && p.starts_with(r))
    }

    fn tool_dir(&self, p: &Path) -> bool {
        TOOL_DIRS.iter().any(|d| p.starts_with(self.home.join(d)))
    }

    fn temp_dir(&self, p: &Path) -> bool {
        TEMP_DIRS.iter().any(|d| p.starts_with(d))
            || self.temp.as_ref().is_some_and(|t| p.starts_with(t))
    }

    /// The other project whose folders `p` is in, wherever they are.
    fn theirs(&self, p: &Path) -> Option<&Scope> {
        self.all.agents.iter().find(|a| {
            a.project != self.me.project
                && a.roots
                    .iter()
                    .any(|r| p.starts_with(lexical(&expand(&self.home, r))))
        })
    }

    /// A path outside its project: `~/Library` is refused; another
    /// project's folders ask; system and toolchain folders read freely and
    /// scratch folders take writes; anything else asks.
    fn elsewhere(&self, p: &Path, write: bool) -> Verdict {
        if p.starts_with(self.home.join("Library")) {
            return self.library(p);
        }
        if let Some(other) = self.theirs(p) {
            let name = if other.project_name.is_empty() {
                &other.project
            } else {
                &other.project_name
            };
            return Verdict::Ask(self.leaving(format!(
                "{} is in {name}, outside {}.",
                p.display(),
                self.project()
            )));
        }
        let free = if write {
            self.temp_dir(p)
        } else {
            self.temp_dir(p)
                || self.tool_dir(p)
                || (!p.starts_with(&self.home) && SYSTEM_READS.iter().any(|d| p.starts_with(d)))
        };
        if free {
            Verdict::Allow
        } else {
            self.outside(p)
        }
    }

    fn outside(&self, p: &Path) -> Verdict {
        Verdict::Ask(self.leaving(format!("{} is outside {}.", p.display(), self.project())))
    }

    fn library(&self, p: &Path) -> Verdict {
        Verdict::Deny(self.leaving(format!(
            "{} is in ~/Library, which threads never touch.",
            p.display()
        )))
    }

    fn reading(&self, raw: Option<&str>) -> Verdict {
        let Some(raw) = raw.filter(|r| !r.trim().is_empty()) else {
            return Verdict::Allow;
        };
        let p = resolve_in(&self.home, &self.cwd, raw);
        match self.place(&p) {
            Place::Project => Verdict::Allow,
            _ => self.elsewhere(&p, false),
        }
    }

    fn writing(&self, raw: Option<&str>) -> Verdict {
        let Some(raw) = raw.filter(|r| !r.trim().is_empty()) else {
            return Verdict::Allow;
        };
        let p = resolve_in(&self.home, &self.cwd, raw);
        match self.place(&p) {
            Place::Project if self.own(&p) => Verdict::Allow,
            Place::Project => Verdict::Ask(format!(
                "{} is in {} but outside this thread's worktree ({}). {HAND_OFF}",
                p.display(),
                self.project(),
                self.worktree.display()
            )),
            _ => self.elsewhere(&p, true),
        }
    }

    /// Whether `name` is this thread's project, by id or name.
    fn mine(&self, name: &str) -> bool {
        name == self.me.project || name.eq_ignore_ascii_case(&self.me.project_name)
    }

    /// A session this thread talks to: allowed in its project and for the
    /// top lead, refused in another project, asked when it can't be placed.
    fn talking(&self, sub: &str, target: Option<&String>, unknown_asks: bool) -> Verdict {
        let Some(target) = target else {
            return Verdict::Allow;
        };
        let t = target.trim();
        if t.eq_ignore_ascii_case("lead")
            || t.eq_ignore_ascii_case(&format!("lead {}", self.project()))
        {
            return Verdict::Allow;
        }
        let them = self.all.named(t);
        if let Some(other) = them.iter().find(|a| a.project != self.me.project) {
            let theirs = if other.project_name.is_empty() {
                &other.project
            } else {
                &other.project_name
            };
            let why = format!("`nebula {sub} {t}` reaches a thread in {theirs}.");
            return if sub == "read" {
                Verdict::Ask(self.leaving(why))
            } else {
                Verdict::Deny(self.leaving(why))
            };
        }
        if them.is_empty() && unknown_asks {
            return Verdict::Ask(
                self.leaving(format!("Observatory can't tell which project `{t}` is in.")),
            );
        }
        Verdict::Allow
    }

    fn shell(&self, command: &str) -> Verdict {
        for call in nebula_calls(command) {
            let v = match call.sub.as_str() {
                "spawn" => match call.project.as_deref() {
                    Some(p) if !self.mine(p) => Verdict::Deny(self.leaving(format!(
                        "`nebula spawn --project {p}` would start a thread outside {}.",
                        self.project()
                    ))),
                    _ => Verdict::Allow,
                },
                "ask" => self.talking("ask", call.args.first(), true),
                "send" => self.talking("send", call.args.first(), true),
                "read" => self.talking("read", call.args.first(), false),
                _ => Verdict::Allow,
            };
            if v != Verdict::Allow {
                return v;
            }
        }
        for seg in segments(command) {
            for w in &seg {
                // `--file=/x` names a path too.
                let w = w.rsplit_once('=').map_or(w.as_str(), |(_, v)| v);
                let pathy = w.starts_with('/')
                    || w.starts_with('~')
                    || w.starts_with("$HOME")
                    || w.starts_with("${HOME}")
                    || w == ".."
                    || w.starts_with("../")
                    || w.contains("/../");
                if !pathy || w.contains("://") {
                    continue;
                }
                let p = resolve_in(&self.home, &self.cwd, w);
                if self.place(&p) == Place::Project {
                    continue;
                }
                // A word like `/api/users` in a grep or curl isn't a folder:
                // outside your home and other projects, only a path that's
                // there on disk counts.
                let real = p.starts_with(&self.home)
                    || self.theirs(&p).is_some()
                    || p.exists()
                    || p.parent()
                        .is_some_and(|d| d != Path::new("/") && d.exists());
                if !real {
                    continue;
                }
                let v = self.elsewhere(&p, false);
                if v != Verdict::Allow {
                    return v;
                }
            }
        }
        Verdict::Allow
    }

    fn judge(&self, tool: &str, input: &Value) -> Verdict {
        let s = |k: &str| input.get(k).and_then(Value::as_str);
        match tool {
            "Read" => self.reading(s("file_path")),
            "Glob" | "Grep" | "LS" => self.reading(s("path")),
            "NotebookRead" => self.reading(s("notebook_path")),
            "Edit" | "Write" | "MultiEdit" => self.writing(s("file_path")),
            "NotebookEdit" => self.writing(s("notebook_path")),
            "Bash" => self.shell(s("command").unwrap_or("")),
            _ => Verdict::Allow,
        }
    }
}

/// The verdict for one tool call by agent `me`, with the tool call as Claude
/// Code sends it on stdin.
pub fn decide(scopes: &Scopes, me: &Scope, call: &Value, home: &Path) -> Verdict {
    let cwd = call
        .get("cwd")
        .and_then(Value::as_str)
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(&me.worktree_path));
    let tool = call.get("tool_name").and_then(Value::as_str).unwrap_or("");
    let input = call.get("tool_input").cloned().unwrap_or(Value::Null);
    let roots: Vec<PathBuf> = me.roots.iter().map(|r| lexical(&expand(home, r))).collect();
    match me.kind {
        Kind::Lead | Kind::Top => {
            let notes = me
                .notes
                .as_deref()
                .map(|n| lexical(&expand(home, n)))
                .and_then(|n| n.parent().map(Path::to_path_buf))
                .unwrap_or_else(|| home.join(".config/observatory/leads"));
            Guard {
                roots,
                notes,
                level: me.level.unwrap_or(2),
                home: home.to_path_buf(),
                cwd,
                top: me.kind == Kind::Top,
            }
            .judge(tool, &input)
        }
        Kind::Task if !me.guarded => Verdict::Allow,
        Kind::Task => TaskGuard {
            me,
            all: scopes,
            roots,
            worktree: lexical(&expand(home, &me.worktree_path)),
            home: home.to_path_buf(),
            cwd,
            temp: std::env::var_os("TMPDIR").map(|t| lexical(Path::new(&t))),
        }
        .judge(tool, &input),
    }
}

// ---- the logs it keeps ----

/// The spawn log's name, beside `scopes.json`.
pub const SPAWNS: &str = "spawns.log";

/// One line for one of the guard's logs.
#[derive(Debug, PartialEq, Eq)]
pub struct Record {
    /// The log's file name, in the folder `scopes.json` is in.
    pub log: &'static str,
    pub line: String,
}

/// Seconds since 1970 as RFC 3339 in UTC: `2026-11-28T09:05:00Z`.
pub fn rfc3339(secs: u64) -> String {
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    // Howard Hinnant's civil_from_days.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z",
        rem / 3600,
        rem % 3600 / 60,
        rem % 60
    )
}

/// `text` on one line, cut to `most` characters.
fn one_line(text: &str, most: usize) -> String {
    text.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(most)
        .collect()
}

/// What an allowed tool call leaves in the logs: a spawn-log line for each
/// `nebula spawn`, `<time> <agent id> <project id> <worktree id> <task>`,
/// and a traffic-log line (traffic.rs, S39) for each `nebula ask`, `send`
/// and `spawn`, from this agent to the one it names (or, for a spawn, the
/// project it starts in).
pub fn records(scopes: &Scopes, me: &Scope, tool: &str, input: &Value, now: u64) -> Vec<Record> {
    if tool != "Bash" {
        return vec![];
    }
    let command = input.get("command").and_then(Value::as_str).unwrap_or("");
    let mut out = Vec::new();
    for c in nebula_calls(command) {
        let (kind, to, text) = match c.sub.as_str() {
            "spawn" => {
                out.push(Record {
                    log: SPAWNS,
                    line: format!(
                        "{} {} {} {} {}",
                        rfc3339(now),
                        me.id,
                        me.project,
                        me.worktree,
                        one_line(&c.args.join(" "), 200)
                    ),
                });
                let to = c
                    .project
                    .as_deref()
                    .map_or_else(|| me.project.clone(), |p| scopes.project_id(p));
                (traffic::Kind::Spawn, to, c.args.join(" "))
            }
            "ask" | "send" => {
                let Some((target, words)) = c.args.split_first() else {
                    continue;
                };
                let kind = if c.sub == "ask" {
                    traffic::Kind::Ask
                } else {
                    traffic::Kind::Send
                };
                (kind, scopes.agent_id(target), words.join(" "))
            }
            _ => continue,
        };
        out.push(Record {
            log: traffic::LOG,
            line: traffic::line(rfc3339(now), &me.id, &to, kind, &text),
        });
    }
    out
}

/// Write one record into its log in `dir`; the traffic log trims itself.
fn write_record(dir: &Path, r: &Record) -> std::io::Result<()> {
    let path = dir.join(r.log);
    if r.log == traffic::LOG {
        traffic::append(&path, &r.line)
    } else {
        append_line(&path, &r.line)
    }
}

/// Add one line to the log at `path`, making its folder if need be. One
/// write in append mode, so lines from threads running at once don't mix.
pub fn append_line(path: &Path, line: &str) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)?;
    file.write_all(format!("{line}\n").as_bytes())
}

// ---- running it ----

/// What the hook prints for a verdict: nothing for Allow, so Claude Code's
/// own permissions carry on as usual.
pub fn hook_output(v: &Verdict) -> Option<Value> {
    let (decision, reason) = match v {
        Verdict::Allow => return None,
        Verdict::Ask(r) => ("ask", r),
        Verdict::Deny(r) => ("deny", r),
    };
    Some(json!({ "hookSpecificOutput": {
        "hookEventName": "PreToolUse",
        "permissionDecision": decision,
        "permissionDecisionReason": format!("Observatory: {reason}"),
    }}))
}

pub(crate) fn home() -> PathBuf {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("/"))
}

fn expand(home: &Path, raw: &str) -> PathBuf {
    raw.strip_prefix("~/")
        .map_or_else(|| PathBuf::from(raw), |rest| home.join(rest))
}

fn stdin_call() -> Value {
    let mut stdin = String::new();
    let _ = std::io::stdin().read_to_string(&mut stdin);
    serde_json::from_str(&stdin).unwrap_or(Value::Null)
}

/// `--lead-guard --level N --notes <file> --root <dir>…`, with the tool call
/// on stdin: S31's hook, still in checkouts the app hasn't rewritten.
pub fn run_cli(args: &[String]) -> i32 {
    let home = home();
    let mut roots = Vec::new();
    let mut notes = None;
    let mut level = 2u8;
    let mut it = args.iter();
    while let Some(a) = it.next() {
        match a.as_str() {
            "--root" => roots.extend(it.next().map(|r| lexical(&expand(&home, r)))),
            "--notes" => notes = it.next().map(|n| lexical(&expand(&home, n))),
            "--level" => level = it.next().and_then(|l| l.parse().ok()).unwrap_or(2),
            _ => {}
        }
    }
    let call = stdin_call();
    let cwd = call
        .get("cwd")
        .and_then(Value::as_str)
        .map(PathBuf::from)
        .or_else(|| std::env::current_dir().ok())
        .unwrap_or_else(|| home.clone());
    let notes = notes
        .and_then(|n| n.parent().map(Path::to_path_buf))
        .unwrap_or_else(|| home.join(".config/observatory/leads"));
    let guard = Guard {
        roots,
        notes,
        level,
        home,
        cwd,
        top: false,
    };
    let tool = call.get("tool_name").and_then(Value::as_str).unwrap_or("");
    let input = call.get("tool_input").cloned().unwrap_or(Value::Null);
    if let Some(out) = hook_output(&guard.judge(tool, &input)) {
        println!("{out}");
    }
    0
}

/// Ask, because the guard can't tell: `scopes.json` is there but unreadable.
fn cannot_tell() -> Verdict {
    Verdict::Ask("its project guard couldn't read the app's list of threads, so this asks.".into())
}

/// `--scope-guard --scopes <file>`, with the tool call on stdin and the
/// agent in `NEBULA_AGENT_ID`. Returns the process's exit code.
pub fn run_scope_cli(args: &[String]) -> i32 {
    let mut path = None;
    let mut it = args.iter();
    while let Some(a) = it.next() {
        if a == "--scopes" {
            path = it.next().map(PathBuf::from);
        }
    }
    let path = path.unwrap_or_else(scopes_path);
    let agent = std::env::var("NEBULA_AGENT_ID").unwrap_or_default();
    let scopes: Scopes = match std::fs::read_to_string(&path) {
        Ok(text) => match serde_json::from_str(&text) {
            Ok(s) => s,
            Err(_) => {
                println!("{}", hook_output(&cannot_tell()).unwrap());
                return 0;
            }
        },
        // No file yet: nothing is scoped.
        Err(_) => return 0,
    };
    let Some(me) = scopes.get(&agent) else {
        return 0;
    };
    let call = stdin_call();
    let verdict = decide(&scopes, me, &call, &home());
    if verdict == Verdict::Allow {
        let tool = call.get("tool_name").and_then(Value::as_str).unwrap_or("");
        let input = call.get("tool_input").cloned().unwrap_or(Value::Null);
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_secs());
        let dir = path.parent().unwrap_or(Path::new("."));
        for r in records(&scopes, me, tool, &input, now) {
            // A log that can't be written never stops the thread.
            let _ = write_record(dir, &r);
        }
    }
    if let Some(out) = hook_output(&verdict) {
        println!("{out}");
    }
    0
}

// ---- installing it ----

const SETTINGS: &str = ".claude/settings.local.json";
/// Marks S31's per-lead hook group, which the scope hook replaces.
const LEAD_MARK: &str = "_observatoryLead";
/// Marks the scope hook group; its value is the build, so the installed app
/// and a dev build each keep their own.
const MARK: &str = "_observatoryScope";

fn build() -> &'static str {
    if cfg!(debug_assertions) {
        "dev"
    } else {
        "app"
    }
}

/// The app's folder for the guard's files: `~/.config/observatory`, or its
/// `dev` folder for a debug build (the sandbox), so the two never mix.
pub fn guard_dir() -> PathBuf {
    let dir = home().join(".config/observatory");
    if cfg!(debug_assertions) {
        dir.join("dev")
    } else {
        dir
    }
}

pub fn scopes_path() -> PathBuf {
    guard_dir().join("scopes.json")
}

pub(crate) fn quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', r"'\''"))
}

/// The hook's command: inert outside nebula sessions, and asking (not
/// allowing) when the guard can't run, e.g. the app was moved.
pub fn hook_command(exe: &str, scopes: &str) -> String {
    let fallback = hook_output(&Verdict::Ask(
        "its project guard couldn't run, so this asks.".into(),
    ))
    .unwrap();
    format!(
        "[ -n \"$NEBULA_AGENT_ID\" ] || exit 0; {} {SCOPE_FLAG} --scopes {} || printf '%s' {}",
        quote(exe),
        quote(scopes),
        quote(&fallback.to_string())
    )
}

/// `settings` with this build's scope hook (and S31's lead hook) taken out,
/// and `command` put in when given. Every other hook is left as it was.
pub fn with_hook(
    mut settings: Map<String, Value>,
    build: &str,
    command: Option<&str>,
) -> Result<Map<String, Value>, String> {
    let hooks = settings.entry("hooks").or_insert_with(|| json!({}));
    let Some(hooks) = hooks.as_object_mut() else {
        return Err("its hooks aren't an object".into());
    };
    let pre = hooks.entry("PreToolUse").or_insert_with(|| json!([]));
    let Some(pre) = pre.as_array_mut() else {
        return Err("its PreToolUse hooks aren't a list".into());
    };
    pre.retain(|g| {
        g.get(LEAD_MARK).is_none() && g.get(MARK).and_then(Value::as_str) != Some(build)
    });
    if let Some(command) = command {
        pre.push(json!({ MARK: build, "matcher": "*", "hooks": [{ "type": "command", "command": command, "timeout": 10 }] }));
    }
    if pre.is_empty() {
        hooks.remove("PreToolUse");
    }
    if hooks.is_empty() {
        settings.remove("hooks");
    }
    Ok(settings)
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

/// Put the hook in a worktree's settings or take it out, leaving the file
/// alone when that changes nothing, or when it can't be read (your hooks are
/// in it). A worktree whose folder is gone is skipped.
fn rewrite(checkout: &Path, build: &str, command: Option<&str>) -> Result<(), String> {
    if !checkout.is_dir() {
        return Ok(());
    }
    let path = checkout.join(SETTINGS);
    let now = match std::fs::read_to_string(&path) {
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
            if command.is_none() {
                return Ok(());
            }
            Map::new()
        }
        Err(e) => return Err(format!("{}: {e}", path.display())),
    };
    let next =
        with_hook(now.clone(), build, command).map_err(|e| format!("{}: {e}", path.display()))?;
    if next == now {
        return Ok(());
    }
    let text = serde_json::to_string_pretty(&Value::Object(next)).map_err(|e| e.to_string())?;
    write_atomic(&path, &(text + "\n"))
}

/// Save every agent's limits where the hook reads them, and make sure each
/// worktree's settings have the hook.
fn sync(dir: &Path, exe: &str, scopes: &Scopes, worktrees: &[String]) -> Result<(), String> {
    let path = dir.join("scopes.json");
    let text = serde_json::to_string_pretty(scopes).map_err(|e| e.to_string())? + "\n";
    if std::fs::read_to_string(&path).ok().as_deref() != Some(text.as_str()) {
        write_atomic(&path, &text)?;
    }
    let command = hook_command(exe, &path.to_string_lossy());
    let failed: Vec<String> = worktrees
        .iter()
        .filter_map(|w| rewrite(Path::new(w), build(), Some(&command)).err())
        .collect();
    match failed.first() {
        None => Ok(()),
        Some(first) if failed.len() == 1 => Err(first.clone()),
        Some(first) => Err(format!("{first} (and {} more)", failed.len() - 1)),
    }
}

/// Hand over every live agent's limits and the worktrees to guard.
#[tauri::command]
pub fn scopes_sync(scopes: Scopes, worktrees: Vec<String>) -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    sync(&guard_dir(), &exe.to_string_lossy(), &scopes, &worktrees)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn guard(level: u8) -> Guard {
        Guard {
            roots: vec![
                PathBuf::from("/Users/me/code/shop"),
                PathBuf::from("/Users/me/code/shop-worktrees"),
            ],
            notes: PathBuf::from("/Users/me/.config/observatory/leads"),
            level,
            home: PathBuf::from("/Users/me"),
            cwd: PathBuf::from("/Users/me/code/shop"),
            top: false,
        }
    }

    fn bash(g: &Guard, cmd: &str) -> Verdict {
        g.judge("Bash", &json!({ "command": cmd }))
    }

    fn is_ask(v: &Verdict) -> bool {
        matches!(v, Verdict::Ask(_))
    }
    fn is_deny(v: &Verdict) -> bool {
        matches!(v, Verdict::Deny(_))
    }

    #[test]
    fn reads_inside_the_project_and_notes_but_asks_elsewhere() {
        let g = guard(3);
        assert_eq!(
            g.judge(
                "Read",
                &json!({ "file_path": "/Users/me/code/shop/README.md" })
            ),
            Verdict::Allow
        );
        assert_eq!(
            g.judge("Read", &json!({ "file_path": "src/app.ts" })),
            Verdict::Allow
        );
        assert_eq!(
            g.judge(
                "Read",
                &json!({ "file_path": "/Users/me/code/shop-worktrees/fix/a.ts" })
            ),
            Verdict::Allow
        );
        assert_eq!(
            g.judge(
                "Read",
                &json!({ "file_path": "~/.config/observatory/leads/shop.md" })
            ),
            Verdict::Allow
        );
        assert_eq!(g.judge("Grep", &json!({ "pattern": "x" })), Verdict::Allow);
        assert!(is_ask(&g.judge(
            "Read",
            &json!({ "file_path": "/Users/me/code/billing/.env" })
        )));
        assert!(is_ask(
            &g.judge("Read", &json!({ "file_path": "../billing/README.md" }))
        ));
        assert!(is_ask(
            &g.judge("Glob", &json!({ "path": "/Users/me/code" }))
        ));
        assert!(is_deny(&g.judge(
            "Read",
            &json!({ "file_path": "~/Library/Keychains/login.keychain-db" })
        )));
    }

    #[test]
    fn writes_only_its_notes() {
        let g = guard(4);
        assert_eq!(
            g.judge(
                "Write",
                &json!({ "file_path": "/Users/me/.config/observatory/leads/shop.md" })
            ),
            Verdict::Allow
        );
        assert!(is_deny(&g.judge(
            "Edit",
            &json!({ "file_path": "/Users/me/code/shop/src/app.ts" })
        )));
        assert!(is_deny(&g.judge(
            "Write",
            &json!({ "file_path": "/Users/me/code/billing/x" })
        )));
        assert!(is_deny(&g.judge(
            "Write",
            &json!({ "file_path": "/Users/me/.config/observatory/leads/../../../.zshrc" })
        )));
    }

    #[test]
    fn shell_commands_that_act_for_it_are_refused() {
        let g = guard(4);
        for cmd in [
            "nebula spawn \"fix it\"",
            "cd /Users/me/code/shop && nebula send a1 hi",
            "/opt/homebrew/bin/nebula worktree x",
            "git push origin main",
            "git -C . commit -m x",
            "gh pr merge 12 --squash",
            "gh release create v1",
        ] {
            assert!(is_deny(&bash(&g, cmd)), "{cmd}");
        }
        for cmd in [
            "nebula ask lead-billing \"what's the API?\"",
            "nebula sessions --json",
            "git status",
            "git log --oneline -5",
            "gh pr view 12",
            "ls -la",
            "cat README.md > /dev/null",
        ] {
            assert_eq!(bash(&g, cmd), Verdict::Allow, "{cmd}");
        }
    }

    #[test]
    fn shell_paths_outside_the_project_ask_and_library_is_refused() {
        let g = guard(3);
        assert!(is_ask(&bash(&g, "cat /Users/me/code/billing/.env")));
        assert!(is_ask(&bash(&g, "cd ~/Documents && ls")));
        assert!(is_deny(&bash(&g, "ls ~/Library/Application\\ Support")));
        assert!(is_deny(&bash(
            &g,
            "cat \"$HOME/Library/Preferences/x.plist\""
        )));
        assert_eq!(
            bash(&g, "cat ~/.config/observatory/leads/shop.md"),
            Verdict::Allow
        );
        assert_eq!(bash(&g, "ls /Users/me/code/shop-worktrees"), Verdict::Allow);
        assert_eq!(bash(&g, "echo hi > /tmp/x"), Verdict::Allow);
    }

    #[test]
    fn links_are_refused_at_watch_and_need_a_sender_above_it() {
        let link = "open \"observatory://new-task?project=shop&prompt=x&from=$NEBULA_AGENT_ID\"";
        assert!(is_deny(&bash(&guard(1), link)));
        assert_eq!(bash(&guard(2), link), Verdict::Allow);
        assert!(is_deny(&bash(
            &guard(2),
            "open \"observatory://new-task?project=shop&prompt=x\""
        )));
    }

    #[test]
    fn other_tools_pass_and_allow_prints_nothing() {
        let g = guard(1);
        assert_eq!(
            g.judge("WebSearch", &json!({ "query": "x" })),
            Verdict::Allow
        );
        assert_eq!(hook_output(&Verdict::Allow), None);
        let out = hook_output(&Verdict::Deny("no".into())).unwrap();
        assert_eq!(out["hookSpecificOutput"]["permissionDecision"], "deny");
        assert_eq!(out["hookSpecificOutput"]["hookEventName"], "PreToolUse");
    }

    #[test]
    fn the_hook_group_replaces_its_own_and_keeps_everyone_elses() {
        let theirs = json!({ "_nebulaManaged": true, "matcher": "AskUserQuestion", "hooks": [{ "type": "command", "command": "curl x" }] });
        let s31 = json!({ "_observatoryLead": true, "matcher": "*", "hooks": [{ "type": "command", "command": "old guard" }] });
        let dev = json!({ "_observatoryScope": "dev", "matcher": "*", "hooks": [{ "type": "command", "command": "dev guard" }] });
        let start = json!({ "permissions": { "allow": ["Bash(ls)"] }, "hooks": { "PreToolUse": [theirs.clone(), s31, dev.clone()], "Stop": [] } });
        let once = with_hook(start.as_object().unwrap().clone(), "app", Some("guard 1")).unwrap();
        let twice = with_hook(once, "app", Some("guard 2")).unwrap();
        let pre = twice["hooks"]["PreToolUse"].as_array().unwrap();
        assert_eq!(pre.len(), 3);
        assert_eq!(pre[0], theirs);
        assert_eq!(pre[1], dev);
        assert_eq!(pre[2]["hooks"][0]["command"], "guard 2");
        assert_eq!(pre[2]["_observatoryScope"], "app");
        assert_eq!(twice["permissions"]["allow"][0], "Bash(ls)");
        assert_eq!(twice["hooks"]["Stop"], json!([]));
        let gone = with_hook(twice, "app", None).unwrap();
        assert_eq!(
            gone["hooks"]["PreToolUse"].as_array().unwrap(),
            &vec![theirs, dev]
        );
        let empty = with_hook(Map::new(), "app", Some("g")).unwrap();
        assert!(with_hook(empty, "app", None).unwrap().is_empty());
    }

    #[test]
    fn the_hook_command_is_inert_for_other_sessions_and_asks_when_it_cannot_run() {
        let cmd = hook_command(
            "/Apps/Obs.app/Contents/MacOS/observatory",
            "/Users/me/it's/scopes.json",
        );
        assert!(cmd.starts_with("[ -n \"$NEBULA_AGENT_ID\" ] || exit 0;"));
        assert!(cmd.contains("--scope-guard"));
        assert!(cmd.contains(r"--scopes '/Users/me/it'\''s/scopes.json'"));
        assert!(cmd.contains("\"permissionDecision\":\"ask\""));
        let run = |agent: Option<&str>| {
            let mut c = std::process::Command::new("sh");
            c.arg("-c")
                .arg(hook_command("/nonexistent/observatory", "/x/scopes.json"))
                .env_remove("NEBULA_AGENT_ID");
            if let Some(a) = agent {
                c.env("NEBULA_AGENT_ID", a);
            }
            c.output().unwrap()
        };
        let out = run(None);
        assert!(out.status.success() && out.stdout.is_empty());
        let out = run(Some("a1"));
        let printed: Value = serde_json::from_slice(&out.stdout).unwrap();
        assert_eq!(printed["hookSpecificOutput"]["permissionDecision"], "ask");
    }

    // ---- S32: every thread kept to its project ----

    fn scope(id: &str, kind: Kind, project: &str, worktree: &str) -> Scope {
        let repo = format!("/Users/me/code/{project}");
        Scope {
            id: id.into(),
            name: format!("Thread {id}"),
            kind,
            project: format!("p-{project}"),
            project_name: project.into(),
            roots: vec![repo.clone(), format!("{repo}-worktrees")],
            worktree: format!("w-{worktree}"),
            worktree_path: if worktree == "main" {
                repo
            } else {
                format!("{repo}-worktrees/{worktree}")
            },
            level: Some(3),
            notes: matches!(kind, Kind::Lead | Kind::Top)
                .then(|| format!("~/.config/observatory/leads/{id}.md")),
            guarded: true,
        }
    }

    fn fleet() -> Scopes {
        let mut lead = scope("lead-shop", Kind::Lead, "shop", "main");
        lead.name = "Lead shop".into();
        let mut top = scope("top", Kind::Top, "home", "main");
        top.name = "Lead".into();
        Scopes {
            agents: vec![
                scope("t1", Kind::Task, "shop", "fix"),
                scope("t2", Kind::Task, "shop", "main"),
                lead,
                scope("b1", Kind::Task, "billing", "main"),
                top,
            ],
        }
    }

    const HOME: &str = "/Users/me";

    fn call(id: &str, tool: &str, input: Value) -> Verdict {
        let all = fleet();
        let me = all.get(id).unwrap();
        let c = json!({ "tool_name": tool, "tool_input": input, "cwd": me.worktree_path });
        decide(&all, me, &c, Path::new(HOME))
    }

    fn t1_bash(cmd: &str) -> Verdict {
        call("t1", "Bash", json!({ "command": cmd }))
    }

    #[test]
    fn a_task_thread_works_freely_in_its_project() {
        for path in [
            "/Users/me/code/shop/README.md",
            "/Users/me/code/shop-worktrees/other/src/a.ts",
            "src/app.ts",
            "~/.claude/skills/tdd/SKILL.md",
            "/usr/include/stdio.h",
        ] {
            assert_eq!(
                call("t1", "Read", json!({ "file_path": path })),
                Verdict::Allow,
                "{path}"
            );
        }
        assert_eq!(
            call(
                "t1",
                "Edit",
                json!({ "file_path": "/Users/me/code/shop-worktrees/fix/src/a.ts" })
            ),
            Verdict::Allow
        );
        assert_eq!(
            call("t1", "Write", json!({ "file_path": "notes/plan.md" })),
            Verdict::Allow
        );
        for cmd in [
            "nebula spawn \"write the tests\"",
            "nebula spawn --worktree tests write the tests",
            "nebula spawn --project shop write the tests",
            "nebula ask \"Thread t2\" \"is the API done?\"",
            "nebula ask Lead \"can billing take this?\"",
            "nebula ask \"Lead shop\" \"which branch?\"",
            "nebula send t2 \"rebase please\"",
            "npm test && git commit -m x",
            "ls ..",
            "~/.local/bin/nebula sessions",
        ] {
            assert_eq!(t1_bash(cmd), Verdict::Allow, "{cmd}");
        }
    }

    #[test]
    fn a_task_thread_asks_before_it_leaves_its_worktree_or_project() {
        assert!(is_ask(&call(
            "t1",
            "Edit",
            json!({ "file_path": "/Users/me/code/shop/src/a.ts" })
        )));
        for path in ["/Users/me/code/billing/.env", "../../billing/README.md"] {
            assert!(
                is_ask(&call("t1", "Read", json!({ "file_path": path }))),
                "{path}"
            );
            assert!(
                is_ask(&call("t1", "Write", json!({ "file_path": path }))),
                "{path}"
            );
        }
        assert!(is_ask(&call(
            "t1",
            "Glob",
            json!({ "path": "/Users/me/Documents" })
        )));
        for cmd in [
            "cat ../../billing/README.md",
            "cd /Users/me/code/billing && npm test",
            "cd ~/Documents",
            "nebula ask somebody-unknown hi",
        ] {
            assert!(is_ask(&t1_bash(cmd)), "{cmd}");
        }
        // From the main checkout, a sibling repo is one `..` away.
        assert!(is_ask(&call(
            "t2",
            "Bash",
            json!({ "command": "cat ../billing/README.md" })
        )));
    }

    /// Two projects outside your home, as the PC sandbox keeps them.
    fn scratch() -> Scopes {
        let at = |id: &str, project: &str| Scope {
            id: id.into(),
            name: format!("Thread {id}"),
            kind: Kind::Task,
            project: format!("p-{project}"),
            project_name: project.into(),
            roots: vec![format!("/data/scratch/{project}")],
            worktree: format!("w-{project}"),
            worktree_path: format!("/data/scratch/{project}"),
            level: None,
            notes: None,
            guarded: true,
        };
        Scopes {
            agents: vec![at("d1", "demo-api"), at("d2", "demo-web")],
        }
    }

    fn d1(tool: &str, input: Value) -> Verdict {
        let all = scratch();
        let me = all.get("d1").unwrap();
        let c = json!({ "tool_name": tool, "tool_input": input, "cwd": "/data/scratch/demo-api" });
        decide(&all, me, &c, Path::new(HOME))
    }

    #[test]
    fn a_sibling_project_outside_home_asks_too() {
        for v in [
            d1("Bash", json!({ "command": "cat ../demo-web/README.md" })),
            d1(
                "Read",
                json!({ "file_path": "/data/scratch/demo-web/README.md" }),
            ),
            d1("Write", json!({ "file_path": "../demo-web/src/a.ts" })),
            d1("Grep", json!({ "path": "/data/scratch/demo-web" })),
        ] {
            let Verdict::Ask(r) = &v else {
                panic!("{v:?} not asked")
            };
            assert!(r.starts_with("Leaving demo-api: "), "{r}");
            assert!(r.contains("is in demo-web"), "{r}");
        }
        // Anywhere else outside the project asks too, but system folders
        // read freely and scratch folders take writes.
        assert!(is_ask(&d1(
            "Read",
            json!({ "file_path": "/data/other/secret.txt" })
        )));
        assert!(is_ask(&d1("Write", json!({ "file_path": "/etc/hosts" }))));
        assert!(is_ask(&d1(
            "Write",
            json!({ "file_path": "/data/scratch/new.txt" })
        )));
        assert_eq!(
            d1("Read", json!({ "file_path": "/usr/include/stdio.h" })),
            Verdict::Allow
        );
        assert_eq!(
            d1("Write", json!({ "file_path": "/tmp/notes.txt" })),
            Verdict::Allow
        );
        assert_eq!(
            d1("Read", json!({ "file_path": "src/main.rs" })),
            Verdict::Allow
        );
        for cmd in [
            "grep -r \"/api/users\" src",
            "cargo test > /dev/null",
            "ls ../demo-api/src",
        ] {
            assert_eq!(
                d1("Bash", json!({ "command": cmd })),
                Verdict::Allow,
                "{cmd}"
            );
        }
    }

    #[test]
    fn a_task_thread_is_refused_library_and_other_projects_threads() {
        assert!(is_deny(&call(
            "t1",
            "Read",
            json!({ "file_path": "~/Library/Keychains/login.keychain-db" })
        )));
        assert!(is_deny(&call(
            "t1",
            "Write",
            json!({ "file_path": "/Users/me/Library/LaunchAgents/x.plist" })
        )));
        for cmd in [
            "ls ~/Library/Application\\ Support",
            "nebula spawn --project billing \"fix invoices\"",
            "nebula orchestrator spawn --project=billing fix invoices",
            "nebula send b1 \"stop that\"",
            "nebula ask \"Thread b1\" \"what's the schema?\"",
            "git status; nebula ask b1 hi",
        ] {
            assert!(is_deny(&t1_bash(cmd)), "{cmd}");
        }
    }

    #[test]
    fn every_refusal_and_ask_names_the_project_and_the_hand_off() {
        let verdicts = [
            t1_bash("cat ../../billing/README.md"),
            t1_bash("nebula spawn --project billing x"),
            t1_bash("nebula ask b1 hi"),
            call(
                "t1",
                "Read",
                json!({ "file_path": "~/Library/Preferences/x.plist" }),
            ),
            call(
                "t1",
                "Edit",
                json!({ "file_path": "/Users/me/code/shop/a.ts" }),
            ),
        ];
        for v in verdicts {
            let (Verdict::Ask(r) | Verdict::Deny(r)) = &v else {
                panic!("{v:?} let through")
            };
            assert!(r.contains("shop"), "{r}");
            assert!(r.contains("nebula ask Lead"), "{r}");
        }
        let Verdict::Ask(r) = t1_bash("cat ../../billing/README.md") else {
            panic!()
        };
        assert!(
            r.starts_with(
                "Leaving shop: /Users/me/code/billing/README.md is in billing, outside shop."
            ),
            "{r}"
        );
        let Verdict::Ask(r) = t1_bash("cat ~/Documents/plan.md") else {
            panic!()
        };
        assert!(
            r.starts_with("Leaving shop: /Users/me/Documents/plan.md is outside shop."),
            "{r}"
        );
    }

    #[test]
    fn an_agent_not_in_the_file_or_with_the_switch_off_is_let_through() {
        let mut all = fleet();
        assert!(all.get("stranger").is_none());
        all.agents[0].guarded = false;
        let me = all.get("t1").unwrap();
        for (tool, input) in [
            (
                "Read",
                json!({ "file_path": "/Users/me/code/billing/.env" }),
            ),
            (
                "Bash",
                json!({ "command": "nebula spawn --project billing x" }),
            ),
        ] {
            let c = json!({ "tool_name": tool, "tool_input": input, "cwd": me.worktree_path });
            assert_eq!(decide(&all, me, &c, Path::new(HOME)), Verdict::Allow);
        }
        // Still logged, for S33.
        assert_eq!(
            records(&all, me, "Bash", &json!({ "command": "nebula spawn x" }), 0)
                .iter()
                .filter(|r| r.log == SPAWNS)
                .count(),
            1
        );
    }

    #[test]
    fn leads_keep_s31s_rules_and_the_top_lead_starts_tasks_anywhere() {
        let lead = |tool: &str, input: Value| call("lead-shop", tool, input);
        let top = |tool: &str, input: Value| call("top", tool, input);
        assert!(is_deny(&lead(
            "Bash",
            json!({ "command": "nebula spawn \"fix it\"" })
        )));
        assert!(is_deny(&lead(
            "Bash",
            json!({ "command": "nebula orchestrator spawn --project billing x" })
        )));
        assert!(is_deny(&lead(
            "Edit",
            json!({ "file_path": "/Users/me/code/shop/a.ts" })
        )));
        assert!(is_ask(&lead(
            "Read",
            json!({ "file_path": "/Users/me/code/billing/a.ts" })
        )));
        assert_eq!(
            lead(
                "Write",
                json!({ "file_path": "~/.config/observatory/leads/lead-shop.md" })
            ),
            Verdict::Allow
        );
        for cmd in [
            "nebula spawn --project billing \"fix invoices\"",
            "nebula orchestrator spawn --project shop --worktree fix-auth \"fix the login\"",
            "cat /Users/me/code/billing/README.md",
        ] {
            assert_eq!(
                top("Bash", json!({ "command": cmd })),
                Verdict::Allow,
                "{cmd}"
            );
        }
        assert_eq!(
            top(
                "Read",
                json!({ "file_path": "/Users/me/code/billing/a.ts" })
            ),
            Verdict::Allow
        );
        assert!(is_deny(&top(
            "Read",
            json!({ "file_path": "~/Library/Keychains/x" })
        )));
        assert!(is_deny(&top(
            "Write",
            json!({ "file_path": "/Users/me/code/billing/a.ts" })
        )));
        assert!(is_deny(&top(
            "Bash",
            json!({ "command": "nebula send b1 hi" })
        )));
        assert!(is_deny(&top(
            "Bash",
            json!({ "command": "git push origin main" })
        )));
    }

    #[test]
    fn an_allowed_spawn_writes_one_spawn_log_line() {
        let all = fleet();
        let me = all.get("t1").unwrap();
        let long = "x".repeat(300);
        let cmd = format!(
            "cd src && nebula spawn --kind claude \"write the\n tests {long}\" && echo started"
        );
        let got: Vec<Record> = records(&all, me, "Bash", &json!({ "command": cmd }), 1_795_000_000)
            .into_iter()
            .filter(|r| r.log == SPAWNS)
            .collect();
        assert_eq!(got.len(), 1);
        let line = &got[0].line;
        assert!(
            line.starts_with("2026-11-18T11:06:40Z t1 p-shop w-fix write the tests xxx"),
            "{line}"
        );
        let task = line.splitn(5, ' ').nth(4).unwrap();
        assert_eq!(task.chars().count(), 200);
        assert!(!line.contains('\n'));
        let spawns = |cmd: &str| {
            records(&all, me, "Bash", &json!({ "command": cmd }), 0)
                .into_iter()
                .filter(|r| r.log == SPAWNS)
                .count()
        };
        assert_eq!(spawns("nebula ask t2 hi"), 0);
        assert!(records(&all, me, "Read", &json!({ "file_path": "x" }), 0).is_empty());

        let dir = std::env::temp_dir().join(format!("obs-spawns-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let log = dir.join("nested").join(SPAWNS);
        append_line(&log, "one").unwrap();
        append_line(&log, "two").unwrap();
        assert_eq!(std::fs::read_to_string(&log).unwrap(), "one\ntwo\n");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_spawn_log_line_is_exactly_time_agent_project_worktree_task() {
        // The ids are nebula's, as scopes.json has them; S33 reads this line.
        let me = Scope {
            id: "agent-7".into(),
            name: "Cart Sync".into(),
            kind: Kind::Task,
            project: "proj-3".into(),
            project_name: "storefront".into(),
            roots: vec!["/r".into()],
            worktree: "wt-12".into(),
            worktree_path: "/r".into(),
            level: None,
            notes: None,
            guarded: true,
        };
        let all = Scopes {
            agents: vec![me.clone()],
        };
        let got = records(
            &all,
            &me,
            "Bash",
            &json!({ "command": "nebula spawn \"write  the tests\"" }),
            1_795_000_000,
        );
        assert_eq!(
            got[..1],
            [Record {
                log: SPAWNS,
                line: "2026-11-18T11:06:40Z agent-7 proj-3 wt-12 write the tests".into(),
            }]
        );
    }

    // ---- S39: the traffic log ----

    /// The traffic lines a Bash call by `id` leaves, as parsed entries.
    fn traffic_of(all: &Scopes, id: &str, cmd: &str) -> Vec<traffic::Entry> {
        let me = all.get(id).unwrap();
        records(all, me, "Bash", &json!({ "command": cmd }), 1_795_000_000)
            .into_iter()
            .filter(|r| r.log == traffic::LOG)
            .map(|r| serde_json::from_str(&r.line).unwrap())
            .collect()
    }

    #[test]
    fn an_allowed_nebula_ask_to_a_lead_writes_one_ask_line_to_its_id() {
        let mut lead = scope("lead-neb", Kind::Lead, "nebula", "main");
        lead.name = "Lead nebula".into();
        let all = Scopes {
            agents: vec![scope("t9", Kind::Task, "nebula", "fix"), lead],
        };
        let me = all.get("t9").unwrap();
        let cmd = r#"nebula ask "Lead nebula" "Can nebula store parent_id?""#;
        let c = json!({ "tool_name": "Bash", "tool_input": { "command": cmd }, "cwd": me.worktree_path });
        assert_eq!(decide(&all, me, &c, Path::new(HOME)), Verdict::Allow);

        let dir = std::env::temp_dir().join(format!("obs-traffic-ask-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        for r in records(&all, me, "Bash", &c["tool_input"], 1_795_000_000) {
            write_record(&dir, &r).unwrap();
        }
        let text = std::fs::read_to_string(dir.join(traffic::LOG)).unwrap();
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(lines.len(), 1);
        let e: traffic::Entry = serde_json::from_str(lines[0]).unwrap();
        assert_eq!(
            e,
            traffic::Entry {
                at: "2026-11-18T11:06:40Z".into(),
                from: "t9".into(),
                to: "lead-neb".into(),
                kind: traffic::Kind::Ask,
                text: "Can nebula store parent_id?".into(),
            }
        );
        assert!(!dir.join(SPAWNS).exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn sends_and_spawns_are_logged_and_names_resolve_to_ids_when_they_can() {
        let all = fleet();
        // The top lead, a thread by its title, and one no one is called.
        let got = traffic_of(
            &all,
            "t1",
            "nebula ask Lead --timeout 60 where does billing live && nebula send 'Thread t2' go on; nebula ask nobody hi",
        );
        let pairs: Vec<(traffic::Kind, &str, &str)> = got
            .iter()
            .map(|e| (e.kind, e.to.as_str(), e.text.as_str()))
            .collect();
        assert_eq!(
            pairs,
            vec![
                (traffic::Kind::Ask, "top", "where does billing live"),
                (traffic::Kind::Send, "t2", "go on"),
                (traffic::Kind::Ask, "nobody", "hi"),
            ]
        );
        // A spawn goes to its project; the top lead's names one by name.
        let spawn = traffic_of(&all, "t1", "nebula spawn --kind claude write the tests");
        assert_eq!(spawn.len(), 1);
        assert_eq!(
            (spawn[0].kind, spawn[0].to.as_str()),
            (traffic::Kind::Spawn, "p-shop")
        );
        assert_eq!(spawn[0].text, "write the tests");
        let top = traffic_of(
            &all,
            "top",
            "nebula orchestrator spawn --project billing fix the invoice",
        );
        assert_eq!(
            (top[0].from.as_str(), top[0].to.as_str()),
            ("top", "p-billing")
        );
        // `Lead shop` is the lead, and other nebula commands leave nothing.
        assert_eq!(
            traffic_of(&all, "t1", "nebula ask 'Lead shop' ok?")[0].to,
            "lead-shop"
        );
        assert!(traffic_of(&all, "t1", "nebula read t2 && nebula sessions").is_empty());
    }

    #[test]
    fn times_are_rfc_3339_in_utc() {
        assert_eq!(rfc3339(0), "1970-01-01T00:00:00Z");
        assert_eq!(rfc3339(951_782_400), "2000-02-29T00:00:00Z");
        assert_eq!(rfc3339(1_795_000_000), "2026-11-18T11:06:40Z");
    }

    #[test]
    fn commands_split_as_the_shell_does() {
        assert_eq!(
            segments("a 'b c' && d \"e \\\" f\"; g|h"),
            vec![
                vec!["a".to_string(), "b c".into()],
                vec!["d".into(), "e \" f".into()],
                vec!["g".into()],
                vec!["h".into()],
            ]
        );
        assert_eq!(
            nebula_calls("/opt/bin/nebula orchestrator spawn --project=api --worktree x do it"),
            vec![NebulaCall {
                sub: "spawn".into(),
                project: Some("api".into()),
                args: vec!["do".into(), "it".into()],
            }]
        );
    }

    #[test]
    fn syncing_writes_the_scopes_and_puts_the_hook_in_each_worktree() {
        let dir = std::env::temp_dir().join(format!("obs-scopes-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let wt = dir.join("shop");
        std::fs::create_dir_all(wt.join(".claude")).unwrap();
        let theirs = json!({ "hooks": { "PreToolUse": [{ "_nebulaManaged": true, "hooks": [] }], "Stop": [{ "x": 1 }] } });
        std::fs::write(wt.join(SETTINGS), theirs.to_string()).unwrap();
        let gone = dir.join("gone").to_string_lossy().to_string();
        let worktrees = vec![wt.to_string_lossy().to_string(), gone.clone()];
        sync(&dir.join("cfg"), "/x/observatory", &fleet(), &worktrees).unwrap();
        let saved: Scopes =
            serde_json::from_str(&std::fs::read_to_string(dir.join("cfg/scopes.json")).unwrap())
                .unwrap();
        assert_eq!(saved, fleet());
        let settings: Value =
            serde_json::from_str(&std::fs::read_to_string(wt.join(SETTINGS)).unwrap()).unwrap();
        let pre = settings["hooks"]["PreToolUse"].as_array().unwrap();
        assert_eq!(pre.len(), 2);
        assert_eq!(pre[0]["_nebulaManaged"], true);
        assert!(pre[1]["hooks"][0]["command"]
            .as_str()
            .unwrap()
            .contains("--scope-guard"));
        assert_eq!(settings["hooks"]["Stop"], json!([{ "x": 1 }]));
        assert!(!Path::new(&gone).exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
