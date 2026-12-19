//! Which destructive calls a project's lead may decide (S156). The judge
//! (permission_judge.rs) says a call only deletes, resets or drops what is
//! the project's own; this checks that in code before the lead hears of it,
//! so a judge that was talked round, or wrong, can't hand the lead a call
//! that's yours. It knows a short list of programs and what each may be
//! given, and everything it can't tell goes to you: variables and
//! substitutions, wrappers and shells, paths outside the project's folders,
//! remote databases, pushes, and anything named like a key or `.env`, or a
//! folder holding one.

use super::lex::{lex, Cmd, Word};
use super::places::{follow, glob};
use super::{Check, Place};
use serde_json::Value;
use std::path::{Component, Path, PathBuf};

/// The longest command a lead is asked about: it has to read all of it.
const LONGEST: usize = 3000;
/// Programs that only look, move about or make things.
const PLAIN: &[&str] = &[
    "cd", "echo", "printf", "ls", "cat", "test", "[", "true", "false", "mkdir", "touch", "sleep",
    "wc", "head", "tail", "grep", "sort", "pwd",
];
/// Programs that delete, move or empty files.
const FILES: &[&str] = &[
    "rm", "rmdir", "unlink", "mv", "cp", "truncate", "shred", "find",
];
/// Programs that change a database.
const DATABASES: &[&str] = &[
    "sqlite3",
    "psql",
    "dropdb",
    "createdb",
    "redis-cli",
    "mysql",
];
/// Interpreters, when they run a script of the project's.
const INTERPRETERS: &[&str] = &["python", "python3", "node", "ruby", "php"];
/// Programs that run the project's own tasks.
const TASKS: &[&str] = &["make", "just", "rake", "rails"];
const PACKAGES: &[&str] = &["npm", "pnpm", "yarn", "bun"];
/// What `npx` and `bunx` may run: tools that reset a local database.
const NPX: &[&str] = &["prisma", "knex", "sequelize", "typeorm", "drizzle-kit"];
/// git's subcommands that stay on this machine.
const GIT: &[&str] = &[
    "add", "branch", "checkout", "clean", "commit", "diff", "gc", "log", "merge", "mv", "rebase",
    "reflog", "reset", "restore", "rm", "show", "stash", "status", "switch", "tag", "worktree",
];
/// Where a database's host comes from when the command names none.
const HOST_VARS: &[&str] = &["PGHOST", "PGSERVICE", "PGHOSTADDR", "MYSQL_HOST"];
/// Folders a search for key files skips: installed or built, not yours.
const SKIPPED: &[&str] = &["node_modules", ".git", "target"];
const MOST_ENTRIES: usize = 20_000;
const MOST_DEPTH: usize = 12;

/// Whether a file or folder by this name holds keys or sign-ins.
fn key_file(name: &str) -> bool {
    let n = name.to_lowercase();
    let example = [".example", ".sample", ".template", ".dist"]
        .iter()
        .any(|e| n.ends_with(e));
    let ext = n.rsplit_once('.').map_or("", |(_, e)| e);
    (n.starts_with(".env") && !example)
        || matches!(
            ext,
            "pem" | "key" | "p8" | "p12" | "pfx" | "jks" | "keystore" | "ppk" | "kdbx"
        )
        || matches!(
            n.as_str(),
            "id_rsa"
                | "id_dsa"
                | "id_ecdsa"
                | "id_ed25519"
                | ".npmrc"
                | ".netrc"
                | ".pypirc"
                | ".htpasswd"
                | ".git-credentials"
                | "credentials"
                | "credentials.json"
                | "token.json"
        )
}

/// The same for a name in the command itself, where a hint is enough.
fn names_a_key(name: &str) -> bool {
    let n = name.to_lowercase();
    key_file(name)
        || [
            "secret",
            "credential",
            "password",
            "passwd",
            "apikey",
            "api_key",
            "api-key",
            "service-account",
            "service_account",
            "keychain",
            "keyring",
        ]
        .iter()
        .any(|k| n.contains(k))
}

/// The key files under `dir`, by their path from it, or why it can't tell.
fn key_files(dir: &Path) -> Result<Vec<PathBuf>, String> {
    let unsure = || format!("{} couldn't be searched for keys", dir.display());
    let mut found = Vec::new();
    let mut left = MOST_ENTRIES;
    let mut dirs = vec![(dir.to_path_buf(), 0)];
    while let Some((at, depth)) = dirs.pop() {
        for entry in std::fs::read_dir(&at).map_err(|_| unsure())? {
            let entry = entry.map_err(|_| unsure())?;
            left = left.checked_sub(1).ok_or_else(unsure)?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if key_file(&name) {
                let p = entry.path();
                found.push(p.strip_prefix(dir).unwrap_or(&p).to_path_buf());
            }
            if entry.file_type().map_err(|_| unsure())?.is_dir() && !SKIPPED.contains(&&*name) {
                if depth == MOST_DEPTH {
                    return Err(unsure());
                }
                dirs.push((entry.path(), depth + 1));
            }
        }
    }
    Ok(found)
}

fn no_keys(dir: &Path) -> Result<(), String> {
    let built = dir
        .file_name()
        .is_some_and(|n| SKIPPED.contains(&&*n.to_string_lossy()));
    if built || !dir.is_dir() {
        return Ok(());
    }
    match key_files(dir)?.first() {
        Some(k) => Err(format!("{} holds keys", dir.join(k).display())),
        None => Ok(()),
    }
}

fn local_host(h: &str) -> bool {
    matches!(h, "localhost" | "127.0.0.1" | "::1" | "[::1]") || h.starts_with('/')
}

/// A URL or connection string that leads off this machine.
fn remote(word: &str) -> bool {
    let url = word.split("://").skip(1).any(|rest| {
        let host = rest.split(['/', '?']).next().unwrap_or("");
        let host = host.rsplit('@').next().unwrap_or("");
        let host = match host.strip_prefix('[') {
            Some(v6) => v6.split(']').next().unwrap_or(""),
            None => host.split(':').next().unwrap_or(""),
        };
        !local_host(host)
    });
    let pair = word
        .split_whitespace()
        .filter_map(|p| p.split_once('='))
        .any(|(k, v)| match k {
            "host" | "hostaddr" => !local_host(v),
            "service" => true,
            _ => false,
        });
    url || pair
}

/// SQL or a database shell's command that reaches files, programs or other
/// databases: `\!`, `.shell`, `COPY … TO PROGRAM`, `ATTACH`.
fn leaves_the_database(text: &str) -> bool {
    let t = text.to_lowercase();
    t.contains('\\')
        || t.lines().any(|l| l.trim_start().starts_with('.'))
        || [
            "program",
            "attach",
            "system",
            "writefile",
            "readfile",
            "load_",
            "outfile",
            "dblink",
        ]
        .iter()
        .any(|w| t.contains(w))
}

/// `text` is read by a person or a model as it runs: nothing hidden in it.
fn hidden(text: &str) -> bool {
    text.chars().any(|c| {
        (c.is_control() && c != '\n' && c != '\t')
            || matches!(c, '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2060}'..='\u{2069}' | '\u{FEFF}' | '\u{E0000}'..='\u{E007F}')
    })
}

struct Local<'a> {
    check: &'a Check,
    /// The folders a relative path may start from: where the thread is, and
    /// each one a `cd` in the line may have moved it to.
    cwds: Vec<PathBuf>,
}

impl Check {
    /// Why this call is yours rather than the lead's, or Ok when all it can
    /// touch is the project's own.
    pub fn for_the_lead(&self, tool: &str, input: &Value) -> Result<(), String> {
        if tool != "Bash" {
            return Err(format!("a lead only decides commands, not {tool}"));
        }
        let command = input.get("command").and_then(Value::as_str).unwrap_or("");
        if command.trim().is_empty() {
            return Err("it names no command".into());
        }
        if command.chars().count() > LONGEST {
            return Err("the command is too long to check".into());
        }
        if hidden(command) {
            return Err("the command has hidden characters in it".into());
        }
        let mut local = Local {
            check: self,
            cwds: vec![self.cwd.clone()],
        };
        local.inside(&self.cwd.clone())?;
        for cmd in lex(command) {
            local.cmd(&cmd)?;
        }
        Ok(())
    }
}

impl Local<'_> {
    /// `p` is in the project's folders, not git's own, and no key.
    fn inside(&self, p: &Path) -> Result<(), String> {
        if self.check.place(p) != Place::Project {
            return Err(format!("{} is outside the project", p.display()));
        }
        // Names from the project's folder down: what's above it is no hint.
        let root = self
            .check
            .roots
            .iter()
            .filter(|r| p.starts_with(r))
            .max_by_key(|r| r.components().count());
        let rest = root.and_then(|r| p.strip_prefix(r).ok()).unwrap_or(p);
        for c in rest.components() {
            let Component::Normal(name) = c else { continue };
            let name = name.to_string_lossy();
            if name.eq_ignore_ascii_case(".git") {
                return Err(format!("{} is git's own", p.display()));
            }
            if names_a_key(&name) {
                return Err(format!("{} looks like a key or sign-in", p.display()));
            }
        }
        Ok(())
    }

    /// Every path `text` may name, each inside the project. One with a glob
    /// is checked for what it matches and answers with none.
    fn paths(&self, w: &Word, text: &str) -> Result<Vec<PathBuf>, String> {
        if w.var || text.contains(['$', '`']) {
            return Err(format!("it can't tell what `{text}` names"));
        }
        let text = if text == "~" || text.starts_with("~/") {
            format!("{}{}", self.check.home.display(), &text[1..])
        } else if text.starts_with('~') {
            return Err(format!("it can't tell what `{text}` names"));
        } else {
            text.to_string()
        };
        let mut out = Vec::new();
        for cwd in &self.cwds {
            if w.glob {
                self.matches(cwd, &text)?;
            } else {
                let p = follow(&cwd.join(&text), &[]);
                self.inside(&p)?;
                out.push(p);
            }
        }
        Ok(out)
    }

    /// A glob: its plain folders inside the project, no way back out of it
    /// after them, and no key file that it matches.
    fn matches(&self, cwd: &Path, text: &str) -> Result<(), String> {
        if text.contains('{') {
            return Err(format!("it can't tell what `{text}` names"));
        }
        let parts: Vec<&str> = text.split('/').collect();
        let at = parts
            .iter()
            .position(|c| c.contains(['*', '?', '[']))
            .unwrap_or(parts.len() - 1);
        let head = format!("{}/", parts[..at].join("/"));
        let head = if at == 0 { cwd.into() } else { cwd.join(head) };
        let head = follow(&head, &[]);
        self.inside(&head)?;
        let pattern = parts[at];
        if parts[at..].contains(&"..") {
            return Err(format!("it can't tell what `{text}` names"));
        }
        if parts[at..].iter().any(|p| names_a_key(p)) {
            return Err(format!("{text} looks like a key or sign-in"));
        }
        // `.*` and `.g*` can be git's own folder.
        if pattern.starts_with('.') && glob(pattern, ".git") {
            return Err(format!("{text} can be git's own folder"));
        }
        if !head.is_dir() {
            return Ok(());
        }
        // `*/x` goes through what it matches, which a link can lead anywhere.
        let deeper = &parts[at + 1..];
        if deeper.len() > 1 || deeper.iter().any(|p| p.contains(['*', '?', '['])) {
            return Err(format!("it can't tell what `{text}` names"));
        }
        if !deeper.is_empty() {
            let linked = std::fs::read_dir(&head)
                .map_err(|e| e.to_string())?
                .flatten()
                .find(|e| e.path().is_symlink() && glob(pattern, &e.file_name().to_string_lossy()));
            if let Some(l) = linked {
                return Err(format!("{} leads elsewhere", l.path().display()));
            }
        }
        for key in key_files(&head)? {
            let first = key
                .components()
                .next()
                .map(|c| c.as_os_str().to_string_lossy().into_owned())
                .unwrap_or_default();
            if (pattern.starts_with('.') || !first.starts_with('.')) && glob(pattern, &first) {
                return Err(format!("{} holds keys", head.join(key).display()));
            }
        }
        Ok(())
    }

    fn cmd(&mut self, cmd: &Cmd) -> Result<(), String> {
        if !cmd.subs.is_empty() {
            return Err("it runs a command inside another".into());
        }
        for r in &cmd.redirects {
            if r.target.text != "/dev/null" {
                self.paths(&r.target, &r.target.text)?;
            }
        }
        let Some((prog, args)) = cmd.words.split_first() else {
            return Err("it names no program".into());
        };
        if prog.var || prog.glob {
            return Err(format!("it can't tell what `{}` runs", prog.text));
        }
        let name = prog.text.as_str();
        // Each word as a path: one that isn't a path lands inside the folder.
        let mut named = Vec::new();
        for w in args {
            if w.var || w.text.contains("$(") {
                return Err(format!("it can't tell what `{}` names", w.text));
            }
            if remote(&w.text) {
                return Err("it reaches another machine".into());
            }
            if w.text.contains("://") {
                continue;
            }
            match w.text.strip_prefix('-') {
                None => named.extend(self.paths(w, &w.text)?),
                Some(_) => match w.text.split_once('=') {
                    Some((_, v)) => drop(self.paths(w, v)?),
                    // `-o/etc/x`, `-C..`: a path stuck to its flag.
                    None if w.text.contains(['/', '~']) || w.text.contains("..") => {
                        return Err(format!("it can't tell what `{}` names", w.text))
                    }
                    None => {}
                },
            }
        }
        let args: Vec<&str> = args.iter().map(|w| w.text.as_str()).collect();
        let first = args.iter().find(|a| !a.starts_with('-')).copied();
        let fed = cmd.input.is_some() || cmd.piped;
        let unknown = || format!("`{name}` isn't a command a lead decides");
        match name {
            "cd" if named.is_empty() || std::env::var_os("CDPATH").is_some() => {
                return Err("it can't tell where `cd` goes".into())
            }
            "cd" => self.cwds.extend(named),
            n if PLAIN.contains(&n) => {}
            "find" => {
                if let Some(a) = args.iter().find(|a| {
                    ["-exec", "-ok", "-fprint", "-fls"]
                        .iter()
                        .any(|p| a.starts_with(p))
                }) {
                    return Err(format!("it can't tell what `find {a}` does"));
                }
                if args.contains(&"-delete") {
                    if first.is_none() || args[0].starts_with('-') {
                        named.extend(self.cwds.clone());
                    }
                    for p in &named {
                        no_keys(p)?;
                    }
                }
            }
            n if FILES.contains(&n) => {
                for p in &named {
                    if self.check.roots.contains(p) {
                        return Err(format!("{} is the whole project", p.display()));
                    }
                    no_keys(p)?;
                }
            }
            "git" => self.git(&args)?,
            n if DATABASES.contains(&n) => {
                if cmd.piped {
                    return Err(format!("it can't tell what's piped into `{n}`"));
                }
                if args
                    .iter()
                    .copied()
                    .chain(cmd.input.as_deref())
                    .any(leaves_the_database)
                {
                    return Err(format!("`{n}` can run more than SQL there"));
                }
                if let Some(v) = HOST_VARS
                    .iter()
                    .find(|v| std::env::var(v).is_ok_and(|h| !local_host(&h)))
                {
                    return Err(format!("{v} names another machine"));
                }
                for (i, a) in args.iter().enumerate() {
                    let host = match *a {
                        "-h" | "--host" => args.get(i + 1).copied().unwrap_or(""),
                        a if a.starts_with("--host=") => &a[7..],
                        // `-qh db`, `--hos=db`: the same option, said otherwise.
                        a if a.starts_with("--h") => "",
                        a if a.starts_with("--") || !a.starts_with('-') => continue,
                        a if a.starts_with("-h") => &a[2..],
                        a if a.contains('h') => "",
                        _ => continue,
                    };
                    if !local_host(host) {
                        return Err("it can reach another machine".into());
                    }
                }
            }
            n if INTERPRETERS.contains(&n) => {
                if fed || args.first().is_none_or(|a| a.starts_with('-')) {
                    return Err(format!("it can't tell what code `{n}` runs"));
                }
            }
            // `make SHELL=…`, `make DB_HOST=…`: what it runs, changed.
            n if TASKS.contains(&n) && !fed && !args.iter().any(|a| a.contains('=')) => {}
            n if PACKAGES.contains(&n) => {
                if !matches!(args.first(), Some(&("run" | "run-script" | "test"))) {
                    return Err(unknown());
                }
            }
            "npx" | "bunx" if args.first().is_some_and(|a| NPX.contains(a)) => {}
            "cargo" if matches!(args.first(), Some(&("clean" | "run" | "test" | "sqlx"))) => {}
            _ => return Err(unknown()),
        }
        Ok(())
    }

    fn git(&self, args: &[&str]) -> Result<(), String> {
        let mut at = 0;
        let mut dirs = self.cwds.clone();
        while let Some(a) = args.get(at).filter(|a| a.starts_with('-')) {
            match *a {
                "--no-pager" => at += 1,
                "-C" => {
                    let to = args.get(at + 1).copied().unwrap_or(".");
                    dirs.extend(self.cwds.iter().map(|c| follow(&c.join(to), &[])));
                    at += 2;
                }
                _ => return Err(format!("it can't tell what `git {a}` does")),
            }
        }
        let sub = args.get(at).copied().unwrap_or("");
        if !GIT.contains(&sub) {
            return Err(format!("`git {sub}` isn't a command a lead decides"));
        }
        // `git rebase --exec` runs a command.
        let rest = &args[(at + 1).min(args.len())..];
        if sub == "rebase"
            && rest
                .iter()
                .any(|a| a.starts_with("--ex") || a.starts_with("-x"))
        {
            return Err("it can't tell what `git rebase --exec` runs".into());
        }
        if sub == "clean" {
            for d in &dirs {
                no_keys(d)?;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
#[path = "permissions_local_tests.rs"]
mod tests;
