//! Reading a shell command for Run free (permissions.rs). Each simple command
//! is read as the shell would run it: its program after `VAR=x` and wrappers
//! (`env -u X`, `timeout -s KILL 5`, `xargs -I{}`, `find -exec`), commands
//! inside `$(…)` and backticks (in double quotes too), `sh -c '…'` and
//! `eval`, and the folder each word means, following `cd` and `pushd`. Then:
//! the programs it never runs, deleting outside the checkout, force-pushing
//! or deleting main, `git config --global`, and any word that names a
//! refused or guarded place, relative, quoted, `~` or `$HOME` alike.
//!
//! It's a check against mistakes, not a sandbox: an interpreter, `base64`
//! or a script it writes first can still get past a list like this.

use super::whatsapp::rejoin_group_containers;
use super::{Call, Check, Place};
use crate::scope_guard::{segments, subcommand};
use std::path::{Path, PathBuf};

/// Programs Run free refuses outright, and why: acting as another user,
/// your keychain, and stopping the machine every thread runs on.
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
/// Programs that wipe or repartition disks.
const WIPES: &[&str] = &["diskutil", "dd", "mkfs", "fdisk", "newfs_apfs", "wipefs"];
/// Programs that run the command after them, with their options that take a
/// value as a separate word: `env -u X sudo` is `sudo`.
const WRAPPERS: &[(&str, &[&str])] = &[
    ("env", &["-u", "--unset", "-C", "--chdir"]),
    ("nohup", &[]),
    ("time", &["-f", "--format", "-o", "--output"]),
    ("exec", &["-a"]),
    ("command", &[]),
    ("builtin", &[]),
    ("nice", &["-n", "--adjustment"]),
    ("ionice", &["-c", "-n", "-p"]),
    ("timeout", &["-s", "--signal", "-k", "--kill-after"]),
    ("stdbuf", &["-i", "-o", "-e"]),
    ("caffeinate", &["-t", "-w"]),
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
    ),
    ("watch", &["-n", "--interval", "-d"]),
];
/// Shells whose `-c` runs a command line.
const SHELLS: &[&str] = &["sh", "bash", "zsh", "dash", "fish", "ksh"];
/// `find`'s actions that run a command, up to `;` or `+`.
const FIND_RUNS: &[&str] = &["-exec", "-execdir", "-ok", "-okdir"];

fn base(w: &str) -> &str {
    w.rsplit('/').next().unwrap_or(w)
}

/// A shell assignment (`X=1`), not an argument with `=` in it.
fn assignment(w: &str) -> bool {
    w.split_once('=').is_some_and(|(k, _)| {
        !k.is_empty() && k.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
    })
}

/// Where a simple command's program is: past `VAR=x`, and past each wrapper
/// with its options and their values (and `timeout`'s duration). None for
/// a line of assignments only.
pub(super) fn command_at(seg: &[String]) -> Option<usize> {
    let mut i = 0;
    while seg.get(i).is_some_and(|w| assignment(w)) {
        i += 1;
    }
    while let Some((_, valued)) = seg
        .get(i)
        .and_then(|w| WRAPPERS.iter().find(|(n, _)| *n == base(w)))
    {
        let wrapper = base(&seg[i]);
        i += 1;
        while let Some(w) = seg.get(i) {
            if valued.contains(&w.as_str()) {
                i += 2;
            } else if w.starts_with('-') || (wrapper == "env" && assignment(w)) {
                i += 1;
            } else {
                break;
            }
        }
        if wrapper == "timeout"
            && seg
                .get(i)
                .is_some_and(|w| w.starts_with(|c: char| c.is_ascii_digit()))
        {
            i += 1;
        }
    }
    (i < seg.len()).then_some(i)
}

/// The commands inside `$(…)` and backticks, outside single quotes (a
/// double-quoted `"$(sudo id)"` still runs).
pub(super) fn substitutions(command: &str) -> Vec<String> {
    let chars: Vec<char> = command.chars().collect();
    let mut out = Vec::new();
    let mut single = false;
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c == '\\' && !single {
            i += 2;
            continue;
        }
        if c == '\'' && !single_quoted_by_double(&chars, i) {
            single = !single;
        } else if !single && c == '$' && chars.get(i + 1) == Some(&'(') {
            let mut depth = 0;
            let start = i + 2;
            let mut j = i + 1;
            while j < chars.len() {
                match chars[j] {
                    '(' => depth += 1,
                    ')' => {
                        depth -= 1;
                        if depth == 0 {
                            break;
                        }
                    }
                    _ => {}
                }
                j += 1;
            }
            out.push(chars[start..j.min(chars.len())].iter().collect());
            i = j;
        } else if !single && c == '`' {
            let end = chars[i + 1..]
                .iter()
                .position(|&c| c == '`')
                .map_or(chars.len(), |p| i + 1 + p);
            out.push(chars[i + 1..end].iter().collect());
            i = end;
        }
        i += 1;
    }
    out
}

/// Whether the `'` at `at` sits inside double quotes, where it's a plain
/// character.
fn single_quoted_by_double(chars: &[char], at: usize) -> bool {
    let mut double = false;
    let mut single = false;
    let mut i = 0;
    while i < at {
        match chars[i] {
            '\\' if !single => i += 1,
            '"' if !single => double = !double,
            '\'' if !double => single = !single,
            _ => {}
        }
        i += 1;
    }
    double
}

/// Whether one simple command is `git config …` setting something in your
/// own or the system's config, not a read like `--get` or `--list`.
pub(super) fn git_config_writes(seg: &[String]) -> bool {
    let Some(at) = command_at(seg) else {
        return false;
    };
    let rest = &seg[at + 1..];
    let has = |fs: &[&str]| rest.iter().any(|w| fs.contains(&w.as_str()));
    base(&seg[at]) == "git"
        && subcommand(rest) == Some("config")
        && has(&["--global", "--system"])
        && !has(&[
            "--get",
            "--get-all",
            "--get-regexp",
            "--get-urlmatch",
            "--list",
            "-l",
            "--show-origin",
            "--show-scope",
        ])
}

/// A word that names a place: not a flag, a URL or empty. `--out=x` and
/// `X=x` name `x`.
fn path_word(w: &str) -> Option<&str> {
    let w = if w.starts_with('-') || assignment(w) {
        w.split_once('=')?.1
    } else {
        w
    };
    (!w.is_empty() && !w.contains("://") && !w.starts_with('-')).then_some(w)
}

/// Where `cd` or `pushd` goes, or None when it can't be told (`cd -`,
/// `cd "$X"`).
fn cd_target(check: &Check, cwd: &Path, args: &[String]) -> Option<PathBuf> {
    let to = args.iter().find(|a| !a.starts_with('-') || *a == "-");
    match to.map(String::as_str) {
        None => Some(check.home.clone()),
        Some("-") => None,
        Some(t) if t.contains('`') || t.contains("$(") => None,
        Some(t) if t.contains('$') && !(t.starts_with("$HOME") || t.starts_with("${HOME}")) => None,
        Some(t) => Some(check.resolve_in(cwd, t)),
    }
}

impl Check {
    pub(super) fn shell(&self, command: &str) -> Call {
        self.shell_in(command, std::slice::from_ref(&self.cwd), 0)
    }

    /// `command` run in one of `cwds` (more than one once a `cd` can't be
    /// told: the thread's folder and your home both stand in for it).
    fn shell_in(&self, command: &str, cwds: &[PathBuf], depth: u8) -> Call {
        if depth > 4 {
            return Call::Deny("Run free doesn't read commands nested this deep.".into());
        }
        if let Some(no) = self.whatsapp_writes(command) {
            return no;
        }
        for sub in substitutions(command) {
            if let no @ Call::Deny(_) = self.shell_in(&sub, cwds, depth + 1) {
                return no;
            }
        }
        let mut cwds = cwds.to_vec();
        for seg in segments(command) {
            let seg = rejoin_group_containers(seg);
            if let Some(no) = self.simple(&seg, &mut cwds, depth) {
                return no;
            }
        }
        Call::Allow
    }

    /// One simple command; `cwds` moves with `cd`.
    fn simple(&self, seg: &[String], cwds: &mut Vec<PathBuf>, depth: u8) -> Option<Call> {
        // `x>>~/.zshrc` names `~/.zshrc`: redirections split a word.
        let pieces = seg.iter().flat_map(|w| w.split(['<', '>']));
        for w in pieces.filter_map(path_word) {
            for cwd in cwds.iter() {
                if let Some(no) = self.names(cwd, w) {
                    return Some(no);
                }
            }
        }
        let at = command_at(seg)?;
        let name = base(&seg[at]);
        let rest = &seg[at + 1..];
        if let Some((_, why)) = REFUSED.iter().find(|(p, _)| *p == name) {
            return Some(Call::Deny(format!("Run free never runs `{name}`: {why}.")));
        }
        if WIPES.contains(&name) {
            return Some(Call::Deny(format!("Run free never runs `{name}`.")));
        }
        if (name == "systemctl" || name == "launchctl")
            && subcommand(rest).is_some_and(|s| STOPS.contains(&s))
        {
            return Some(Call::Deny(format!(
                "Run free never runs `{name} {}`: it stops or restarts the machine.",
                subcommand(rest).unwrap_or_default()
            )));
        }
        if name == "crontab" && !rest.iter().any(|a| a == "-l") {
            return Some(Call::Deny(
                "Run free doesn't change your crontab: a job there runs later, outside these checks.".into(),
            ));
        }
        if git_config_writes(seg) {
            return Some(Call::Deny(
                "`git config --global` changes ~/.gitconfig, which runs code, so Run free doesn't."
                    .into(),
            ));
        }
        if name == "git" && subcommand(rest) == Some("push") {
            if let Some(no) = self.pushes(rest) {
                return Some(no);
            }
        }
        if name == "rm" {
            for cwd in cwds.iter() {
                if let Some(no) = self.removes(cwd, rest) {
                    return Some(no);
                }
            }
        }
        if name == "cd" || name == "pushd" {
            let known: Vec<Option<PathBuf>> =
                cwds.iter().map(|c| cd_target(self, c, rest)).collect();
            *cwds = if known.iter().all(Option::is_some) {
                known.into_iter().flatten().collect()
            } else {
                vec![self.cwd.clone(), self.home.clone()]
            };
            return None;
        }
        if name == "popd" {
            *cwds = vec![self.cwd.clone(), self.home.clone()];
        }
        // Commands that run another: `sh -c`, `eval`, `env -S`, `find -exec`.
        let mut inner: Vec<String> = Vec::new();
        if SHELLS.contains(&name) {
            if let Some(at) = rest
                .iter()
                .position(|a| a.starts_with('-') && !a.starts_with("--") && a.contains('c'))
            {
                inner.extend(rest.get(at + 1).cloned());
            }
        }
        if name == "eval" {
            inner.push(rest.join(" "));
        }
        for (i, w) in seg.iter().enumerate() {
            if (w == "-S" || w == "--split-string") && seg[..i].iter().any(|b| base(b) == "env") {
                inner.extend(seg.get(i + 1).cloned());
            }
            if name == "find" && FIND_RUNS.contains(&w.as_str()) {
                let run: Vec<String> = seg[i + 1..]
                    .iter()
                    .take_while(|a| *a != ";" && *a != "+")
                    .map(|a| crate::scope_guard::quote(a))
                    .collect();
                inner.push(run.join(" "));
            }
        }
        for line in inner {
            if let no @ Call::Deny(_) = self.shell_in(&line, cwds, depth + 1) {
                return Some(no);
            }
        }
        None
    }

    /// The refusal for a word naming a place from `cwd`: `~/Library`, keys,
    /// or a file that runs code (any mention, since a command can change a
    /// file it names in too many ways to tell apart).
    fn names(&self, cwd: &Path, w: &str) -> Option<Call> {
        let p = self.resolve_in(cwd, w);
        let place = self.place(&p);
        if let Some(no) = self.refused(&p, &place) {
            return Some(no);
        }
        // Writes into it were refused before this, so a mention only reads.
        if place == Place::WhatsApp {
            return None;
        }
        self.guarded(&p).then(|| {
            Call::Deny(format!(
                "{} runs code or sets Claude's own rules, so Run free doesn't run commands that name it. Read it with the Read tool.",
                p.display()
            ))
        })
    }

    fn removes(&self, cwd: &Path, args: &[String]) -> Option<Call> {
        let recursive = args.iter().any(|a| {
            a == "--recursive"
                || (a.starts_with('-') && !a.starts_with("--") && a.contains(['r', 'R']))
        });
        if !recursive {
            return None;
        }
        for a in args.iter().filter(|a| !a.starts_with('-')) {
            let p = self.resolve_in(cwd, a);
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

    /// `git push`'s refusals: force-pushing main (named, as `HEAD` or `@`
    /// on it, or the branch you're on when none is named), every branch at
    /// once with force, or deleting main.
    fn pushes(&self, args: &[String]) -> Option<Call> {
        let at = args.iter().position(|a| a == "push")?;
        let on = self.branch.as_deref().unwrap_or("");
        let main = |d: &str| {
            let d = d.strip_prefix("refs/heads/").unwrap_or(d);
            let d = if d == "HEAD" || d == "@" { on } else { d };
            d == "main" || d == "master"
        };
        let (mut force, mut delete, mut all) = (false, false, false);
        let mut named = Vec::new();
        let mut it = args[at + 1..].iter();
        while let Some(a) = it.next() {
            match a.as_str() {
                "-f" | "--force" => force = true,
                a if a.starts_with("--force-with-lease") => force = true,
                "-d" | "--delete" => delete = true,
                "--all" | "--mirror" | "--branches" => all = true,
                "-o" | "--push-option" | "--repo" | "--receive-pack" | "--exec" => {
                    it.next();
                }
                a if a.starts_with("--") => {}
                a if a.starts_with('-') => {
                    force |= a.contains('f');
                    delete |= a.contains('d');
                }
                _ => named.push(a.clone()),
            }
        }
        let specs = named.get(1..).unwrap_or_default();
        let no_main = || Some(Call::Deny("Run free never force-pushes main.".into()));
        if force && all {
            return no_main();
        }
        if force && specs.is_empty() && main("HEAD") {
            return no_main();
        }
        for spec in specs {
            let plus = spec.starts_with('+');
            let s = spec.trim_start_matches('+');
            let (src, dest) = s.split_once(':').unwrap_or((s, s));
            if (src.is_empty() || delete) && main(dest) {
                return Some(Call::Deny("Run free never deletes main.".into()));
            }
            if (force || plus) && main(dest) {
                return no_main();
            }
        }
        None
    }
}
