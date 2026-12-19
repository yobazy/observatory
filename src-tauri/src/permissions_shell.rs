//! Reading a shell command for Run free (permissions.rs), as the shell runs
//! it (permissions_lex.rs splits it). For each simple command it finds the
//! program past `VAR=x`, keywords (`{ ! if then do coproc …`) and wrappers
//! (`env -u X`, `timeout -s KILL 5`, `xargs -I{}`, `script`, `setsid`,
//! `flock`), looks into what runs other code (`$(…)`, `sh -c`, `eval`,
//! `find -exec`, an alias, text piped or written by a heredoc into a shell),
//! and works out what each word names: relative ones from where `cd`,
//! `pushd` and `popd` left it, `~`, `$HOME`, `$PWD`, `$(pwd)` and variables
//! set earlier in the line expanded, links followed, including ones `ln -s`
//! made a moment before. Then: the programs it never runs, deleting outside
//! the checkout, writing over or moving a folder above a guarded file,
//! force-pushing or deleting main, `git config --global`, a nested `claude`
//! told to skip its permissions, and any word naming a refused or guarded
//! place. What it can't work out where it matters asks.
//!
//! It's a check against mistakes, not a sandbox: an interpreter, `base64`
//! or anything computed at runtime can still get past a list like this.

use super::lex::{lex, Cmd, Word};

#[path = "permissions_shell_app.rs"]
mod app;
use app::{shell_line, short_c};
#[path = "permissions_shell_ops.rs"]
mod ops;
#[path = "permissions_shell_words.rs"]
mod words;
use super::app::{installed, is_socket, left_to_guess, not_a_reader, not_plain};
use super::{follow, Call, Check};
use crate::scope_guard::subcommand;
use std::path::PathBuf;

/// Programs Run free refuses outright, and why.
const REFUSED: &[(&str, &str)] = &[
    ("sudo", "it runs commands as root"),
    ("su", "it runs commands as another user"),
    ("doas", "it runs commands as root"),
    ("pkexec", "it runs commands as root"),
    ("security", "it reads and changes your keychain"),
    ("shutdown", "it stops the machine"),
    ("reboot", "it restarts the machine"),
    ("halt", "it stops the machine"),
    ("poweroff", "it stops the machine"),
];
/// `systemctl`'s and `launchctl`'s ways of stopping or restarting it.
const STOPS: &[&str] = &["reboot", "poweroff", "halt", "kexec", "soft-reboot"];
/// Programs that wipe or repartition disks (`dd` only onto a device).
const WIPES: &[&str] = &[
    "diskutil",
    "mkfs",
    "fdisk",
    "newfs_apfs",
    "wipefs",
    "sfdisk",
    "parted",
];
/// Words that start a compound command or negate one, before its program.
const KEYWORDS: &[&str] = &[
    "{", "}", "!", "if", "then", "elif", "else", "fi", "do", "done", "while", "until", "coproc",
    "time",
];
/// Programs that run the command after them, with their options that take a
/// value as a separate word, and how many plain words come before the
/// command (`timeout 5`, `flock /tmp/l`).
const WRAPPERS: &[(&str, &[&str], usize)] = &[
    ("env", &["-u", "--unset", "-C", "--chdir"], 0),
    ("nohup", &[], 0),
    ("exec", &["-a"], 0),
    ("builtin", &[], 0),
    ("nice", &["-n", "--adjustment"], 0),
    ("ionice", &["-c", "-n", "-p"], 0),
    ("timeout", &["-s", "--signal", "-k", "--kill-after"], 1),
    ("stdbuf", &["-i", "-o", "-e"], 0),
    ("caffeinate", &["-t", "-w"], 0),
    ("setsid", &[], 0),
    (
        "flock",
        &["-w", "--timeout", "-E", "--conflict-exit-code"],
        1,
    ),
    ("script", &["-T", "-t", "-I", "-O", "-B", "-E", "-F"], 1),
    ("chrt", &[], 1),
    ("taskset", &[], 1),
    (
        "xargs",
        &[
            "-I",
            "-n",
            "-P",
            "-L",
            "-s",
            "-d",
            "-E",
            "-a",
            "--arg-file",
            "--delimiter",
            "--max-args",
            "--max-procs",
            "--max-lines",
            "--max-chars",
            "--eof",
            "--replace",
        ],
        0,
    ),
    ("watch", &["-n", "--interval"], 0),
];
/// Shells whose `-c` runs a command line, and stdin too.
const SHELLS: &[&str] = &["sh", "bash", "zsh", "dash", "ksh", "fish"];
/// Interpreters that run code from stdin (with `-`, or no script named).
const INTERPRETERS: &[&str] = &[
    "python", "python3", "node", "perl", "ruby", "php", "deno", "bun",
];

fn base(w: &str) -> &str {
    w.rsplit('/').next().unwrap_or(w)
}

/// A shell assignment (`X=1`), not an argument with `=` in it.
fn assignment(w: &str) -> Option<(&str, &str)> {
    let (k, v) = w.split_once('=')?;
    (!k.is_empty() && k.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')).then_some((k, v))
}

/// What a word can stand for once expanded.
#[derive(Debug, Clone, PartialEq)]
enum Cand {
    Exact(PathBuf),
    /// A glob (or brace list) once its known parts are filled in.
    Pattern(PathBuf),
    /// Holds a part that can't be told (`$X`, a substitution); the text after
    /// it, which can still name a refused place.
    Unknown(String),
}

/// How a path is used: named, written to, or deleted.
#[derive(Clone, Copy, PartialEq)]
enum Use {
    Named,
    Written,
}

type Step = Result<(), String>;

/// One command line being read, with what earlier commands in it changed.
#[derive(Clone)]
struct Walk<'a> {
    check: &'a Check,
    /// The folders a command may run in (more than one once a `cd` can't be told).
    cwds: Vec<PathBuf>,
    /// The ones it has been in: a subshell's `cd`, or one that fails, leaves
    /// the next command where it was.
    been: Vec<PathBuf>,
    /// Its output goes nowhere but the screen or a file: not into a pipe or
    /// another command.
    shown: bool,
    /// What `~` and `$HOME` may mean.
    homes: Vec<PathBuf>,
    vars: Vec<(String, String)>,
    /// Links made earlier in the line (`ln -s`), link → target.
    links: Vec<(PathBuf, PathBuf)>,
    /// Where folders from outside the checkout were moved to.
    moved: Vec<PathBuf>,
    /// `pushd`'s stack, while it can be told.
    stack: Option<Vec<Vec<PathBuf>>>,
    /// Why it should ask, when it should.
    ask: Option<String>,
    /// The paths the previous command in a pipeline named, and the text it
    /// printed when that's plain (`echo`, `printf`).
    piped_paths: Vec<PathBuf>,
    piped_text: Option<String>,
    /// What the command being read names of Observatory's own.
    app: Vec<PathBuf>,
    /// Whether any command in the line did, and what the line leaves to
    /// guess, which the two together refuse (permissions_app.rs).
    app_named: bool,
    guess: Option<String>,
    depth: u8,
}

impl Check {
    pub(super) fn shell(&self, command: &str) -> Call {
        let mut walk = Walk {
            check: self,
            cwds: vec![self.cwd.clone()],
            been: Vec::new(),
            shown: true,
            homes: vec![self.home.clone()],
            vars: Vec::new(),
            links: Vec::new(),
            moved: Vec::new(),
            stack: Some(Vec::new()),
            ask: None,
            piped_paths: Vec::new(),
            piped_text: None,
            app: Vec::new(),
            app_named: false,
            guess: None,
            depth: 0,
        };
        match walk.line(command) {
            Err(why) => Call::Deny(why),
            Ok(()) => match not_plain(command).or(walk.guess) {
                Some(what) if walk.app_named => Call::Deny(left_to_guess(&what)),
                _ => walk.ask.map_or(Call::Allow, Call::Ask),
            },
        }
    }
}

impl Walk<'_> {
    fn line(&mut self, src: &str) -> Step {
        if self.depth > 6 {
            return Err("Run free doesn't read commands nested this deep.".into());
        }
        if !self.check.only_library {
            if let Some(Call::Deny(why)) = self.check.whatsapp_writes(src) {
                return Err(why);
            }
        }
        let cmds = lex(src);
        for (i, cmd) in cmds.iter().enumerate() {
            self.shown = self.depth == 0 && !cmds[i + 1..].iter().any(|c| c.piped);
            if self.check.late() {
                return Err(
                    "Run free took too long to read this command, so it refuses it.".into(),
                );
            }
            for sub in &cmd.subs {
                self.nested(sub)?;
            }
            self.cmd(cmd)?;
        }
        Ok(())
    }

    /// A command line that runs in a subshell of this one.
    fn nested(&mut self, src: &str) -> Step {
        let mut inner = self.clone();
        inner.depth += 1;
        inner.piped_text = None;
        inner.line(src)?;
        if self.ask.is_none() {
            self.ask = inner.ask;
        }
        if inner.app_named {
            self.app_named = true;
            self.guesses("it reads them in a line inside another");
        }
        self.guess = self.guess.take().or(inner.guess);
        Ok(())
    }

    fn asks(&mut self, why: impl Into<String>) {
        self.ask.get_or_insert_with(|| why.into());
    }

    fn guesses(&mut self, what: impl Into<String>) {
        self.guess.get_or_insert_with(|| what.into());
    }

    fn unknown_cwd(&mut self) {
        let mut all = self.cwds.clone();
        all.push(self.check.cwd.clone());
        all.extend(self.homes.iter().cloned());
        all.dedup();
        self.cwds = all;
        self.stack = None;
    }

    fn cmd(&mut self, cmd: &Cmd) -> Step {
        let piped_text = std::mem::take(&mut self.piped_text);
        let piped_paths = std::mem::take(&mut self.piped_paths);
        self.app.clear();
        for r in &cmd.redirects {
            self.path(&r.target, if r.write { Use::Written } else { Use::Named })?;
        }
        let mut words = &cmd.words[..];
        if self.check.only_library {
            words = &words[words.iter().take_while(|w| is_socket(w)).count()..];
        }
        let found = self.program(words)?;
        let mut paths = Vec::new();
        for w in self.as_paths(words) {
            paths.extend(self.path(&w, Use::Named)?);
        }
        let Some(at) = found.at else {
            if let Some(p) = self.app.first() {
                let first = words.first().map_or("<", |w| w.text.as_str());
                return Err(not_a_reader(first, p));
            }
            self.assign(words);
            return Ok(());
        };
        // `CDPATH=~ cd x`, `HOME=/ cmd`: kept for the rest of the line too.
        for (k, v) in &found.env {
            if matches!(k.as_str(), "CDPATH" | "HOME") {
                self.set(k, v);
            }
        }
        let prog = &words[at];
        let mut name = base(&prog.text).to_string();
        if prog.var {
            match self.fill(&prog.text, &self.check.cwd.clone()).as_slice() {
                [one] if !one.contains('$') => name = base(one).to_string(),
                _ => {
                    self.asks(format!(
                        "`{}` runs a program a variable names, so Run free asks.",
                        prog.text
                    ));
                    return Ok(());
                }
            }
        }
        let rest: Vec<String> = words[at + 1..].iter().map(|w| w.text.clone()).collect();
        let rest_words = &words[at + 1..];
        self.reads_app(&prog.text, &name, &rest, rest_words, &found, cmd)?;
        self.piped_paths = paths;
        if matches!(name.as_str(), "echo" | "printf")
            && cmd.subs.is_empty()
            && !rest_words.iter().any(|w| w.var)
        {
            self.piped_text = Some(rest.join(" "));
        }
        let input = cmd
            .input
            .clone()
            .or(if cmd.piped { piped_text } else { None });
        let stdin_code = cmd.input.is_some() || cmd.piped;
        self.program_rules(
            &name,
            &rest,
            rest_words,
            &found,
            stdin_code,
            input,
            &piped_paths,
        )
    }

    /// Where the program is, past assignments, keywords and wrappers; None
    /// for a line that only sets variables, or asks what a name is.
    fn program(&mut self, words: &[Word]) -> Result<Found, String> {
        let mut i = 0;
        let mut found = Found::default();
        while let Some(w) = words.get(i) {
            let t = w.text.as_str();
            if let Some((k, v)) = assignment(t) {
                found.env.push((k.to_string(), v.to_string()));
                i += 1;
                continue;
            }
            if KEYWORDS.contains(&t) {
                i += 1;
                continue;
            }
            let texts: Vec<&str> = words[i..].iter().map(|w| w.text.as_str()).collect();
            if let Some(n) = crate::load::command_in(&texts) {
                i += n;
                continue;
            }
            match t {
                "for" | "select" | "case" | "function" => return Ok(found),
                "command" | "type" | "which" | "hash" | "whereis"
                    if t != "command"
                        || words
                            .get(i + 1)
                            .is_some_and(|w| w.text == "-v" || w.text == "-V") =>
                {
                    return Ok(found)
                }
                "command" => {
                    i += 1;
                    while words.get(i).is_some_and(|w| w.text.starts_with('-')) {
                        i += 1;
                    }
                    continue;
                }
                "alias" => {
                    for w in &words[i + 1..] {
                        if let Some((_, v)) = w.text.split_once('=') {
                            self.nested(v)?;
                        }
                    }
                    return Ok(found);
                }
                _ => {}
            }
            let Some((wrapper, valued, plain)) = WRAPPERS.iter().find(|(n, ..)| *n == base(t))
            else {
                break;
            };
            found.wrapped.push(wrapper.to_string());
            found.odd_wrapper |= !installed(t);
            i += 1;
            let mut plain_left = *plain;
            while let Some(w) = words.get(i) {
                let t = w.text.as_str();
                if (*wrapper == "script" && t == "-c")
                    || (*wrapper == "flock" && (t == "-c" || t == "--command"))
                    || (*wrapper == "env" && (t == "-S" || t == "--split-string"))
                {
                    if let Some(line) = words.get(i + 1) {
                        self.nested(&line.text.clone())?;
                    }
                    i += 2;
                    continue;
                }
                if *wrapper == "env" {
                    self.env_dir(t, words.get(i + 1));
                }
                if valued.contains(&t) {
                    i += 2;
                } else if t.starts_with('-') || (*wrapper == "env" && assignment(t).is_some()) {
                    if let Some((k, v)) = assignment(t) {
                        found.env.push((k.to_string(), v.to_string()));
                    }
                    i += 1;
                } else if plain_left > 0 {
                    plain_left -= 1;
                    i += 1;
                } else {
                    break;
                }
            }
        }
        found.at = (i < words.len()).then_some(i);
        Ok(found)
    }

    /// `X=1`, `export X=1`, `CDPATH=…`, `HOME=…`: kept for the rest of the line.
    fn assign(&mut self, words: &[Word]) {
        for w in words {
            if let Some((k, v)) = assignment(&w.text) {
                let v = self
                    .fill(v, &self.check.cwd.clone())
                    .into_iter()
                    .next()
                    .unwrap_or_default();
                self.set(k, &v);
            }
        }
    }

    fn set(&mut self, k: &str, v: &str) {
        match k {
            "HOME" => self
                .homes
                .push(follow(&self.check.cwd.join(v), &self.links)),
            "CDPATH" | "PWD" | "OLDPWD" => self.unknown_cwd(),
            _ => {}
        }
        self.vars.push((k.to_string(), v.to_string()));
    }

    #[allow(clippy::too_many_arguments)]
    fn program_rules(
        &mut self,
        name: &str,
        rest: &[String],
        rest_words: &[Word],
        found: &Found,
        stdin_code: bool,
        input: Option<String>,
        piped_paths: &[PathBuf],
    ) -> Step {
        if self.check.only_library {
            return self.library_rules(name, rest, rest_words, input);
        }
        if let Some((_, why)) = REFUSED.iter().find(|(p, _)| *p == name) {
            return Err(format!("Run free never runs `{name}`: {why}."));
        }
        if WIPES.contains(&name) || name.starts_with("mkfs.") {
            return Err(format!("Run free never runs `{name}`."));
        }
        let first = rest
            .iter()
            .find(|a| !a.starts_with('-'))
            .map(String::as_str);
        match name {
            "dd" => {
                for a in rest {
                    if let Some(of) = a.strip_prefix("of=") {
                        if of.starts_with("/dev/")
                            && !matches!(of, "/dev/null" | "/dev/stdout" | "/dev/stderr")
                        {
                            return Err("Run free never runs `dd` onto a device.".into());
                        }
                        self.path(
                            &Word {
                                text: of.into(),
                                ..Word::default()
                            },
                            Use::Written,
                        )?;
                    }
                }
            }
            "systemctl" | "launchctl" if subcommand(rest).is_some_and(|s| STOPS.contains(&s)) => {
                return Err(format!(
                    "Run free never runs `{name} {}`: it stops or restarts the machine.",
                    subcommand(rest).unwrap_or_default()
                ));
            }
            "crontab" if !rest.iter().any(|a| a == "-l") => {
                return Err("Run free doesn't change your crontab: a job there runs later, outside these checks.".into());
            }
            "git" => self.git(rest, rest_words)?,
            "claude" => self.claude(rest, &found.env)?,
            "eval" => self.nested(&rest.join(" "))?,
            "cd" | "pushd" | "popd" => self.cd(name, rest_words),
            "export" | "declare" | "typeset" | "local" | "readonly" => self.assign(rest_words),
            "rm" | "unlink" | "rmdir" => self.removes(rest_words, found, piped_paths)?,
            "find" => self.find(rest_words)?,
            "mv" | "cp" | "rsync" | "install" | "ln" | "tar" | "unzip" | "tee" | "ditto" => {
                self.copies(name, rest_words)?
            }
            _ => {}
        }
        if SHELLS.contains(&name) {
            if let Some(at) = rest.iter().position(|a| short_c(a)) {
                if let Some(line) = shell_line(rest, at) {
                    self.nested(&line)?;
                }
            } else if first.is_none() && stdin_code {
                match &input {
                    Some(text) => self.nested(text)?,
                    None => self.asks(format!("`{name}` runs what's piped into it, which Run free can't read, so it asks.")),
                }
            }
        }
        if INTERPRETERS.contains(&name)
            && stdin_code
            && (first.is_none() || first == Some("-"))
            && !rest.iter().any(|a| a == "-c" || a == "-e")
        {
            // A heredoc or echo is read like `-c`'s code; only stdin it can't
            // see (a pipe from another program) asks.
            match &input {
                Some(text) => {
                    if let Some(why) = self.scan(text) {
                        return Err(why);
                    }
                }
                None => self.asks(format!(
                    "`{name}` runs code piped into it, which Run free can't read, so it asks."
                )),
            }
        }
        Ok(())
    }

    /// Text a program other than a shell runs: refused if it names a refused
    /// program or place anywhere.
    fn scan(&self, text: &str) -> Option<String> {
        for token in text.split(|c: char| !(c.is_alphanumeric() || "._/~-$".contains(c))) {
            if let Some((p, why)) = REFUSED.iter().find(|(p, _)| *p == token) {
                return Some(format!(
                    "The code handed in runs `{p}`, which Run free never runs: {why}."
                ));
            }
            if token.starts_with('/') || token.starts_with('~') || token.starts_with("$HOME") {
                let mut w = self.clone();
                w.app.clear();
                let named = w.path(
                    &Word {
                        text: token.into(),
                        var: token.contains('$'),
                        glob: false,
                    },
                    Use::Named,
                );
                if let Err(why) = named {
                    return Some(why);
                }
                if let Some(p) = w.app.first() {
                    return Some(format!(
                        "The code handed in names {}, which is Observatory's own: only plain \
                         reading commands may name it.",
                        p.display()
                    ));
                }
            }
        }
        None
    }
}

/// What a command's program was found behind.
#[derive(Default)]
struct Found {
    at: Option<usize>,
    /// `X=1` before it (or in `env`).
    env: Vec<(String, String)>,
    /// The wrappers it ran under.
    wrapped: Vec<String>,
    /// One of them isn't the machine's own (`./timeout`).
    odd_wrapper: bool,
}
