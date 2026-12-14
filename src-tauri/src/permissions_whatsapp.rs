//! The one part of `~/Library` Run free lets threads read: WhatsApp's shared
//! folder, so a project's script can pull chats and photos. Reads pass;
//! anything that would change the folder is refused.

use super::{Call, Check, Place};
use crate::scope_guard::segments;
use std::path::{Path, PathBuf};

/// WhatsApp's shared folder under your home: its chats and photos.
pub(super) const WHATSAPP: &str = "Library/Group Containers/group.net.whatsapp.WhatsApp.shared";

/// Programs that change what they name (or, for `cd`, let later relative
/// paths land inside). Naming WhatsApp's folder to one of them is refused.
const WRITERS: &[&str] = &[
    "rm", "rmdir", "mv", "touch", "mkdir", "tee", "truncate", "chmod", "chflags", "xattr", "ln",
    "unlink", "shred", "install", "cd", "pushd",
];
/// SQL words that change a database.
const SQL_WRITES: &[&str] = &[
    "insert",
    "update",
    "delete",
    "drop",
    "create",
    "alter",
    "attach",
    "detach",
    "replace",
    "vacuum",
    "reindex",
    "analyze",
    "begin",
    "commit",
    "rollback",
    "savepoint",
    "release",
];
/// sqlite3 dot-commands that write files or run programs.
const SQL_DOT_WRITES: &[&str] = &[
    ".output", ".once", ".backup", ".save", ".import", ".excel", ".shell", ".system", ".restore",
    ".clone", ".load",
];
/// sqlite3 flags that take a value that isn't SQL.
const SQLITE_VALUED: &[&str] = &[
    "-separator",
    "-newline",
    "-nullvalue",
    "-escape",
    "-vfs",
    "-maxsize",
    "-mmap",
    "-lookaside",
    "-heap",
    "-pagecache",
];

impl Check {
    /// The path in WhatsApp's folder that `w`, a shell word, names, if any.
    pub(super) fn whatsapp(&self, w: &str) -> Option<PathBuf> {
        let w = w.rsplit_once('=').map_or(w, |(_, v)| v);
        let pathy = w.starts_with('/')
            || w.starts_with('~')
            || w.starts_with("$HOME")
            || w.starts_with("${HOME}");
        if !pathy {
            return None;
        }
        let p = self.resolve(w);
        (self.place(&p) == Place::WhatsApp).then_some(p)
    }

    /// A refusal when a command changes WhatsApp's folder rather than only
    /// reading it: a redirect into it, a program that changes what it names,
    /// `cp`/`rsync` into it, or `sqlite3` that may write.
    pub(super) fn whatsapp_writes(&self, command: &str) -> Option<Call> {
        let redirect = |w: &str| -> Option<String> {
            let bare = w.trim_start_matches(|c: char| c.is_ascii_digit() || c == '&');
            bare.strip_prefix('>')
                .map(|t| t.trim_start_matches(['>', '|']).to_string())
        };
        for seg in segments(command) {
            let touches = |w: &String| {
                let w = redirect(w).unwrap_or_else(|| w.clone());
                self.whatsapp(&w).is_some()
            };
            if !seg.iter().any(touches) {
                continue;
            }
            // `> file`, `>> file`, `2>file`, `&>file`.
            for (i, w) in seg.iter().enumerate() {
                let Some(after) = redirect(w) else { continue };
                let target = if after.is_empty() {
                    seg.get(i + 1).cloned()
                } else {
                    Some(after)
                };
                if let Some(p) = target.and_then(|t| self.whatsapp(&t)) {
                    return Some(whatsapp_no(&p));
                }
            }
            // The program, after any `NAME=value` settings.
            let Some(at) = seg.iter().position(|w| !w.contains('=')) else {
                continue;
            };
            let name = seg[at].rsplit('/').next().unwrap_or(&seg[at]);
            let args = &seg[at + 1..];
            let named = || args.iter().find_map(|a| self.whatsapp(a));
            let flagged = |flags: &[&str]| args.iter().any(|a| flags.contains(&a.as_str()));
            let no = match name {
                "sqlite3" => {
                    if !read_only_sqlite(args, |a| self.whatsapp(a).is_some()) {
                        return Some(Call::Deny(
                            "Run free only reads WhatsApp's chats: give sqlite3 -readonly, \
                             or only SELECT queries."
                                .into(),
                        ));
                    }
                    None
                }
                "cp" | "rsync" | "ditto" => {
                    let dest = match args.iter().position(|a| a == "-t") {
                        Some(i) => args.get(i + 1).map(String::as_str),
                        None => args
                            .iter()
                            .find_map(|a| a.strip_prefix("--target-directory="))
                            .or_else(|| {
                                args.iter()
                                    .rev()
                                    .find(|a| !a.starts_with('-'))
                                    .map(String::as_str)
                            }),
                    };
                    dest.and_then(|d| self.whatsapp(d))
                        .or_else(|| flagged(&["--remove-source-files"]).then(named).flatten())
                }
                "find" => {
                    let acts = ["-delete", "-exec", "-execdir", "-ok", "-okdir"];
                    let acts = flagged(&acts) || args.iter().any(|a| a.starts_with("-fprint"));
                    acts.then(named).flatten()
                }
                "sed" | "perl" => args
                    .iter()
                    .any(|a| a.starts_with("-i"))
                    .then(named)
                    .flatten(),
                n if WRITERS.contains(&n) => named(),
                // Any other mention only reads, or is text.
                _ => None,
            };
            if let Some(p) = no {
                return Some(whatsapp_no(&p));
            }
        }
        None
    }
}

pub(super) fn whatsapp_no(p: &Path) -> Call {
    Call::Deny(format!(
        "{} is in WhatsApp's folder, which Run free only reads.",
        p.display()
    ))
}

/// `words` splits `Group Containers` (quoted, or `Group\ Containers`) in two:
/// put it back together so the path reads as one.
pub(super) fn rejoin_group_containers(words: Vec<String>) -> Vec<String> {
    let mut out: Vec<String> = Vec::with_capacity(words.len());
    for w in words {
        if let Some(last) = out.last_mut() {
            let head = last.strip_suffix('\\').unwrap_or(last);
            if head.ends_with("/Group") && w.starts_with("Containers") {
                *last = format!("{head} {w}");
                continue;
            }
        }
        out.push(w);
    }
    out
}

/// Whether a `sqlite3` call only reads: `-readonly`, or nothing but queries,
/// and either way no dot-command that writes files. `db` picks out the
/// database argument.
fn read_only_sqlite(args: &[String], db: impl Fn(&str) -> bool) -> bool {
    let mut readonly = false;
    let mut sql = Vec::new();
    let mut it = args.iter();
    while let Some(a) = it.next() {
        // sqlite3 takes `-flag` and `--flag` alike.
        let flag = a
            .strip_prefix('-')
            .map(|f| format!("-{}", f.trim_start_matches('-')));
        match flag.as_deref() {
            Some("-readonly") => readonly = true,
            Some("-cmd") => sql.extend(it.next().map(|s| s.to_ascii_lowercase())),
            // A script we can't see.
            Some("-init") => return false,
            Some(f) if SQLITE_VALUED.contains(&f) => {
                it.next();
            }
            Some(_) => {}
            None if db(a) => {}
            None => sql.push(a.to_ascii_lowercase()),
        }
    }
    if sql
        .iter()
        .any(|s| SQL_DOT_WRITES.iter().any(|d| s.contains(d)))
    {
        return false;
    }
    // Without SQL it reads queries from stdin, which we can't see.
    readonly || (!sql.is_empty() && sql.iter().all(|s| read_only_sql(s)))
}

fn read_only_sql(sql: &str) -> bool {
    sql.split(';')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .all(|stmt| {
            let first = stmt.split_whitespace().next().unwrap_or("");
            let reads = matches!(first, "select" | "with" | "explain")
                || (first == "pragma" && !stmt.contains('='))
                || first.starts_with('.');
            reads
                && !stmt
                    .split(|c: char| !c.is_ascii_alphanumeric() && c != '_')
                    .any(|w| SQL_WRITES.contains(&w))
        })
}
