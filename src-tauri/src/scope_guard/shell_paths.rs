//! Which words of a shell command name files, and whether the command writes
//! them. A search pattern, a sed script, an echo's text or a heredoc's body
//! isn't a path, however many slashes it has: only the words a command takes
//! as files are. A read-only command's loose arguments (`tr / _`,
//! `cut -d / -f1`) count only when they can't be a pattern.

use super::segments;

/// A word a command takes as a file.
#[derive(Debug, PartialEq, Eq)]
pub(super) struct PathWord {
    pub word: String,
    pub write: bool,
    /// It deletes the file, moves it away or empties it.
    pub remove: bool,
    /// It may be a pattern, not a path: only what it could match counts.
    pub glob: bool,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Role {
    /// Text, a pattern or a script: never a path.
    Text,
    Read,
    Write,
    /// Written by deleting, moving away or emptying it.
    Remove,
    /// A read-only command's argument: a path unless it could be a pattern.
    Loose,
}

const TEXT: &[&str] = &[
    "echo", "printf", "expr", ":", "true", "false", "export", "alias",
];
const READ_ONLY: &[&str] = &[
    "cat", "head", "tail", "less", "more", "ls", "wc", "file", "stat", "tree", "diff", "cmp",
    "sort", "uniq", "cut", "tr", "bat", "du", "readlink", "realpath", "basename", "dirname",
    "test", "[", "which", "shasum", "md5", "column", "nl", "od", "xxd", "hexdump", "strings",
];
const WRITERS: &[&str] = &[
    "touch", "mkdir", "chmod", "chown", "chgrp", "chflags", "tee", "dd", "xattr",
];
const REMOVERS: &[&str] = &["rm", "rmdir", "unlink", "truncate", "shred", "trash"];
/// Commands whose last argument is written and the rest read.
const MOVERS: &[&str] = &["cp", "mv", "ln", "install", "rsync", "scp", "ditto"];
const INTERPRETERS: &[&str] = &[
    "python", "python3", "node", "ruby", "perl", "bash", "sh", "zsh", "deno", "bun",
];
const WRAPPERS: &[&str] = &[
    "sudo", "env", "time", "nice", "nohup", "command", "exec", "builtin", "xargs", "timeout",
];

/// Every word of `command` that names a file, in order.
pub(super) fn paths(command: &str) -> Vec<PathWord> {
    let mut out = Vec::new();
    for seg in segments(&drop_heredocs(command)) {
        simple(&seg, &mut out);
    }
    out
}

/// `command` without its heredoc bodies, which are text.
fn drop_heredocs(command: &str) -> String {
    let mut out = String::new();
    let mut ends: Vec<(String, bool)> = Vec::new();
    for line in command.split('\n') {
        if let Some((end, tabs)) = ends.first() {
            let l = if *tabs {
                line.trim_start_matches('\t')
            } else {
                line
            };
            if l == end {
                ends.remove(0);
            }
            continue;
        }
        ends.extend(heredoc_ends(line));
        out.push_str(line);
        out.push('\n');
    }
    out
}

/// The delimiters of the heredocs a line opens, and whether each is `<<-`.
fn heredoc_ends(line: &str) -> Vec<(String, bool)> {
    let mut out = Vec::new();
    let mut rest = line;
    while let Some(i) = rest.find("<<") {
        let after = &rest[i + 2..];
        if let Some(a) = after.strip_prefix('<') {
            rest = a; // a here-string, `<<<`
            continue;
        }
        let (tabs, after) = after
            .strip_prefix('-')
            .map_or((false, after), |a| (true, a));
        let after = after.trim_start();
        let raw: String = after
            .chars()
            .take_while(|c| !c.is_whitespace() && !matches!(c, ';' | '|' | '&' | ')' | '<' | '>'))
            .collect();
        rest = &after[raw.len()..];
        let end = raw
            .trim_start_matches('\\')
            .trim_matches(|c| c == '\'' || c == '"');
        if !end.is_empty() {
            out.push((end.to_string(), tabs));
        }
    }
    out
}

/// One simple command's file words.
pub(super) fn simple(seg: &[String], out: &mut Vec<PathWord>) {
    let mut args: Vec<&str> = Vec::new();
    let mut redirects: Vec<(Role, &str)> = Vec::new();
    let mut words = seg.iter().map(String::as_str);
    while let Some(w) = words.next() {
        let Some((role, rest)) = redirect(w) else {
            args.push(w);
            continue;
        };
        let target = if rest.is_empty() {
            words.next()
        } else {
            Some(rest)
        };
        if let Some(t) = target {
            redirects.push((role, t));
        }
    }
    let mut i = 0;
    while let Some(w) = args.get(i) {
        let assigns = !w.starts_with('-')
            && w.split_once('=').is_some_and(|(k, _)| {
                !k.is_empty() && k.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
            });
        if assigns {
            i += 1;
        } else if let Some(n) = crate::load::command_in(&args[i..]) {
            i += n;
        } else if WRAPPERS.contains(&name(w)) {
            let timeout = name(w) == "timeout";
            i += 1;
            while args.get(i).is_some_and(|a| a.starts_with('-')) {
                i += 1;
            }
            if timeout {
                i += 1;
            }
        } else {
            break;
        }
    }
    // `> x` alone, or after `:` or `true`, empties x; after anything else
    // it writes what that prints.
    let silent = args.get(i).is_none_or(|p| matches!(*p, ":" | "true"));
    for (role, t) in redirects {
        let role = if role == Role::Remove && !silent {
            Role::Write
        } else {
            role
        };
        push(out, t, role);
    }
    let Some(program) = args.get(i) else { return };
    push(out, program, Role::Read);
    let rest = &args[i + 1..];
    match name(program) {
        n if TEXT.contains(&n) => {}
        "grep" | "egrep" | "fgrep" | "rg" | "ag" | "ack" => grep(name(program), rest, out),
        "git" if rest.first() == Some(&"grep") => grep("grep", &rest[1..], out),
        "sed" | "gsed" => sed(rest, out),
        "awk" | "gawk" | "mawk" | "nawk" => awk(rest, out),
        "jq" => jq(rest, out),
        "find" => find(rest, out),
        n if INTERPRETERS.contains(&n) => interpreter(n, rest, out),
        n if READ_ONLY.contains(&n) => rest.iter().for_each(|w| push(out, w, Role::Loose)),
        n if WRITERS.contains(&n) => rest.iter().for_each(|w| push(out, w, Role::Write)),
        n if REMOVERS.contains(&n) => rest.iter().for_each(|w| push(out, w, Role::Remove)),
        n if MOVERS.contains(&n) => {
            let last = rest.iter().rposition(|w| !w.starts_with('-'));
            // `mv` takes its sources away; `cp /dev/null x` empties x.
            let (from, to) = match n {
                "mv" => (Role::Remove, Role::Write),
                _ if rest.contains(&"/dev/null") => (Role::Read, Role::Remove),
                _ => (Role::Read, Role::Write),
            };
            for (j, w) in rest.iter().enumerate() {
                push(out, w, if Some(j) == last { to } else { from });
            }
        }
        _ => rest.iter().for_each(|w| push(out, w, Role::Read)),
    }
}

fn name(program: &str) -> &str {
    program.rsplit('/').next().unwrap_or(program)
}

/// A redirection's role and what follows its operator: `>x`, `2>>x`, `<x`.
fn redirect(w: &str) -> Option<(Role, &str)> {
    let w = w.trim_start_matches(|c: char| c.is_ascii_digit());
    if w.starts_with("<<") {
        return Some((
            Role::Text,
            w.trim_start_matches('<').trim_start_matches('-'),
        ));
    }
    if let Some(r) = w.strip_prefix('>') {
        let role = if r.starts_with('>') {
            Role::Write
        } else {
            Role::Remove
        };
        return Some((role, r.trim_start_matches(['>', '|'])));
    }
    w.strip_prefix('<').map(|r| (Role::Read, r))
}

/// `w` as a file of this role, when it looks like one outside the folder
/// the command runs in.
fn push(out: &mut Vec<PathWord>, w: &str, role: Role) {
    if role == Role::Text {
        return;
    }
    // `--file=/x` names a path too.
    let w = w.rsplit_once('=').map_or(w, |(_, v)| v);
    let pathy = w.starts_with('/')
        || w.starts_with('~')
        || w.starts_with("$HOME")
        || w.starts_with("${HOME}")
        || w == ".."
        || w.starts_with("../")
        || w.contains("/../");
    let glob = role == Role::Loose && patterned(w);
    if !pathy || w.contains("://") || (glob && w == "/") {
        return;
    }
    out.push(PathWord {
        word: w.to_string(),
        write: matches!(role, Role::Write | Role::Remove),
        remove: role == Role::Remove,
        glob,
    });
}

/// Whether a loose word could be a pattern rather than a path: a lone `/`,
/// or regex and glob characters.
fn patterned(w: &str) -> bool {
    let body = w
        .strip_prefix("${HOME}")
        .or_else(|| w.strip_prefix("$HOME"))
        .unwrap_or(w);
    w == "/"
        || body.contains([
            '*', '?', '[', ']', '{', '}', '(', ')', '|', '^', '$', '\\', '+',
        ])
}

/// grep and its kin: the pattern (first argument, or each `-e`) is text; the
/// rest are files.
fn grep(n: &str, args: &[&str], out: &mut Vec<PathWord>) {
    let valued: &[&str] = if n == "rg" {
        &[
            "-g",
            "-t",
            "-T",
            "-m",
            "-A",
            "-B",
            "-C",
            "-M",
            "-j",
            "-r",
            "-E",
            "--glob",
            "--iglob",
            "--type",
            "--type-not",
            "--max-count",
            "--after-context",
            "--before-context",
            "--context",
            "--replace",
            "--max-columns",
            "--threads",
            "--pre",
            "--sort",
            "--sortr",
            "--colors",
            "--engine",
            "--encoding",
        ]
    } else {
        &[
            "-m",
            "-A",
            "-B",
            "-C",
            "-d",
            "-D",
            "--max-count",
            "--after-context",
            "--before-context",
            "--context",
            "--include",
            "--exclude",
            "--exclude-dir",
            "--label",
            "--ignore-dir",
        ]
    };
    let mut pattern_given = false;
    let mut files = Vec::new();
    let mut flags = true;
    let mut it = args.iter();
    while let Some(&w) = it.next() {
        if flags && w == "--" {
            flags = false;
        } else if flags && (w == "-e" || w == "--regexp") {
            pattern_given = true;
            it.next();
        } else if flags && (w == "-f" || w == "--file") {
            pattern_given = true;
            if let Some(f) = it.next() {
                push(out, f, Role::Read);
            }
        } else if flags
            && (w.starts_with("--regexp=") || (w.starts_with("-e") && !w.starts_with("--")))
        {
            pattern_given = true;
        } else if flags && w.starts_with("--file=") {
            pattern_given = true;
            push(out, w, Role::Read);
        } else if flags && valued.contains(&w) {
            it.next();
        } else if flags && w.starts_with('-') {
        } else {
            files.push(w);
        }
    }
    let skip = usize::from(!pattern_given);
    for f in files.iter().skip(skip) {
        push(out, f, Role::Read);
    }
}

/// sed: the script is text but for the files it names (`r`, `w`) and the
/// commands it runs (`e`); the files are written with `-i`, else read.
fn sed(args: &[&str], out: &mut Vec<PathWord>) {
    let mut script_given = false;
    let mut in_place = false;
    let mut files = Vec::new();
    let mut it = args.iter().peekable();
    while let Some(&w) = it.next() {
        if w == "-e" || w == "--expression" {
            script_given = true;
            it.next();
        } else if w == "-f" || w == "--file" {
            script_given = true;
            if let Some(f) = it.next() {
                push(out, f, Role::Read);
            }
        } else if w == "-i" {
            in_place = true;
            // BSD sed's suffix: `-i ''` or `-i .bak`.
            if it
                .peek()
                .is_some_and(|n| n.is_empty() || n.starts_with('.'))
            {
                it.next();
            }
        } else if w == "-l" {
            it.next();
        } else if w.starts_with("--expression=") {
            script_given = true;
        } else if w.starts_with("--in-place")
            || (w.starts_with('-') && !w.starts_with("--") && w.contains('i'))
        {
            in_place = true;
        } else if !w.starts_with('-') {
            files.push(w);
        }
    }
    let role = if in_place { Role::Write } else { Role::Read };
    for f in files.iter().skip(usize::from(!script_given)) {
        push(out, f, role);
    }
    let does = crate::permissions::sed::does(args);
    does.reads.iter().for_each(|f| push(out, f, Role::Read));
    does.writes.iter().for_each(|f| push(out, f, Role::Write));
    for c in &does.runs {
        out.extend(paths(c));
    }
}

/// awk: the program and `var=value` assignments are text; the rest are read.
fn awk(args: &[&str], out: &mut Vec<PathWord>) {
    let mut program_given = false;
    let mut files = Vec::new();
    let mut it = args.iter();
    while let Some(&w) = it.next() {
        if w == "-f" {
            program_given = true;
            if let Some(f) = it.next() {
                push(out, f, Role::Read);
            }
        } else if w == "-F" || w == "-v" {
            it.next();
        } else if !w.starts_with('-') {
            files.push(w);
        }
    }
    for f in files.iter().skip(usize::from(!program_given)) {
        if !f.contains('=') {
            push(out, f, Role::Read);
        }
    }
}

/// jq: the filter and `--arg` values are text; the rest are read.
fn jq(args: &[&str], out: &mut Vec<PathWord>) {
    let mut files = Vec::new();
    let mut it = args.iter();
    while let Some(&w) = it.next() {
        match w {
            "--arg" | "--argjson" => {
                it.next();
                it.next();
            }
            "--slurpfile" | "--rawfile" => {
                it.next();
                if let Some(f) = it.next() {
                    push(out, f, Role::Read);
                }
            }
            "--indent" | "-L" => {
                it.next();
            }
            _ if !w.starts_with('-') => files.push(w),
            _ => {}
        }
    }
    for f in files.iter().skip(1) {
        push(out, f, Role::Read);
    }
}

/// find: its starting folders are read, or written when it deletes or runs
/// a command; its tests (`-name '*/x'`) are text, and `-exec`'s words loose.
fn find(args: &[&str], out: &mut Vec<PathWord>) {
    let start = args
        .iter()
        .position(|w| w.starts_with('-') || *w == "(" || *w == "!")
        .unwrap_or(args.len());
    let expr = &args[start..];
    let acts = expr
        .iter()
        .any(|w| matches!(*w, "-delete" | "-exec" | "-execdir" | "-ok" | "-okdir"));
    // `-delete`, or an `-exec` that may be `rm`.
    let role = if acts { Role::Remove } else { Role::Read };
    for w in &args[..start] {
        push(out, w, role);
    }
    let mut it = expr.iter();
    while let Some(&w) = it.next() {
        match w {
            "-exec" | "-execdir" | "-ok" | "-okdir" => {
                for &e in it.by_ref() {
                    if e == ";" || e == "+" {
                        break;
                    }
                    push(out, e, Role::Loose);
                }
            }
            "-fprint" | "-fprint0" | "-fls" | "-fprintf" => {
                if let Some(f) = it.next() {
                    push(out, f, Role::Write);
                }
            }
            _ => {}
        }
    }
}

/// An interpreter: inline code (`-c`, `-e`, perl's `-pe`) is text and its
/// arguments loose; otherwise the script is read.
fn interpreter(n: &str, args: &[&str], out: &mut Vec<PathWord>) {
    let mut code_given = false;
    let mut positional = 0;
    let mut it = args.iter();
    while let Some(&w) = it.next() {
        let inline = w == "-c"
            || w == "-e"
            || w == "-E"
            || w == "--eval"
            || (n == "perl" && w.starts_with('-') && !w.starts_with("--") && w.ends_with('e'));
        if inline {
            code_given = true;
            it.next();
        } else if w.starts_with('-') {
        } else {
            let role = if code_given || positional > 0 {
                Role::Loose
            } else {
                Role::Read
            };
            positional += 1;
            push(out, w, role);
        }
    }
}

#[cfg(test)]
mod tests;
