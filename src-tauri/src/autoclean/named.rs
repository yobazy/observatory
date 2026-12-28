//! Whether a thread elsewhere may come back to a worktree made outside the
//! project's own folder, by what its log has of that folder. Pure, but for
//! asking the system what the folder's real path is; watch.rs reads the logs.

use super::rules::{held, unfinished, Thread, Tree, REST_MS};
use super::store::Hold;
use std::path::Path;

/// What ties a thread to a folder it isn't listed in.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Tie {
    /// The worktree it's listed in is inside the folder.
    Inside,
    /// Its log has the folder.
    Named,
    /// A lead's: the log of an agent it started has, and was just written to.
    Agent,
    /// Nothing known: its log can't be found or read, and it isn't at rest.
    Unread,
}

/// A thread that may be using a folder, and the worktree it's listed in.
#[derive(Clone, Debug, PartialEq)]
pub struct User {
    pub home: Tree,
    pub thread: Thread,
    pub tie: Tie,
}

impl User {
    /// What it's at, or why it isn't done with, by what's known without its
    /// last reply.
    pub fn busy(&self, holds: &[Hold], now: i64) -> Option<String> {
        let t = &self.thread;
        // What you've typed to a thread and not sent is about where it works,
        // not about every folder it ever wrote of.
        let counts = |h: &&Hold| self.tie != Tie::Named || h.why != "draft";
        let mut its = holds
            .iter()
            .filter(|h| h.agent.as_deref() == Some(&t.id))
            .filter(counts);
        if let Some(at) = unfinished(t) {
            return Some(format!("it {at}"));
        }
        if now - t.changed_at < REST_MS {
            return Some("it finished less than 30 minutes ago".into());
        }
        its.next().map(|h| held(&h.why, "it"))
    }

    /// It, in "… may be using it", with what it's at and what ties it there.
    pub fn who(&self, at: &str) -> String {
        let name = &self.thread.name;
        let tie = match self.tie {
            Tie::Agent => {
                return format!(
                    "an agent {name} started, which wrote of this folder in the last 30 minutes,"
                )
            }
            Tie::Inside => "it works in this folder",
            Tie::Named => "its conversation has this folder in it",
            Tie::Unread => "its conversation can't be read",
        };
        format!("{name} ({at}, and {tie})")
    }
}

/// What ties the thread to the folder, or none. `names`: whether its log has
/// the folder (for a lead, the log of an agent of its at work), or None when
/// that can't be read. That alone says nothing of one at rest: it would keep
/// every folder for good.
pub fn tie(
    home: &Tree,
    t: &Thread,
    folder: &str,
    names: Option<bool>,
    lead: bool,
    now: i64,
) -> Option<Tie> {
    if Path::new(&home.path).starts_with(folder) {
        return Some(Tie::Inside);
    }
    let waits = matches!(t.status.as_str(), "running" | "needs_feedback");
    match names {
        Some(true) if lead => Some(Tie::Agent),
        Some(true) => Some(Tie::Named),
        Some(false) => None,
        None => (waits || now - t.changed_at < REST_MS).then_some(Tie::Unread),
    }
}

/// A folder as a log may have it. By its path: a name such as `usage` is in
/// nearly every log as a word.
#[derive(Clone, Debug)]
pub struct Folder {
    name: String,
    /// The name is one a program made up, so it's never a word.
    unique: bool,
    /// Its path, however it's written.
    paths: Vec<String>,
    /// The same of the folder it's in.
    parents: Vec<String>,
}

/// Whether a name could go on with this letter.
fn of_name(c: char) -> bool {
    c.is_alphanumeric() || c == '_' || c == '-'
}

/// Quotes, and what a log written as JSON puts before them.
const QUOTES: [char; 3] = ['"', '\'', '\\'];

/// `agent-a5dab5da4fc370713`: a part of it is long, with digits and letters.
fn made_up(name: &str) -> bool {
    name.split(|c: char| !c.is_alphanumeric()).any(|p| {
        let digits = p.chars().filter(char::is_ascii_digit).count();
        p.len() >= 8 && digits >= 2 && digits < p.len()
    })
}

/// Where the line has `what`, not as the start of a longer name.
fn whole<'a>(line: &'a str, what: &'a str) -> impl Iterator<Item = (&'a str, &'a str)> {
    line.match_indices(what).filter_map(move |(at, _)| {
        let after = &line[at + what.len()..];
        (!after.starts_with(of_name)).then_some((&line[..at], after))
    })
}

impl Folder {
    pub fn new(path: &Path, repo: &Path, home: &Path) -> Folder {
        let real = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
        let written = |p: &Path| {
            let mut all = vec![p.to_string_lossy().into_owned()];
            if let Ok(rel) = p.strip_prefix(home) {
                let rel = rel.to_string_lossy();
                all.extend(["~", "$HOME", "${HOME}"].map(|h| format!("{h}/{rel}")));
            }
            // From the main checkout, `.claude/worktrees/x`.
            if let Ok(rel) = p.strip_prefix(repo) {
                all.push(rel.to_string_lossy().into_owned());
            }
            all
        };
        let both = |f: &dyn Fn(&Path) -> Vec<String>| {
            let mut all = f(path);
            all.extend(f(&real));
            // macOS's /tmp and /var are links into /private, which git names.
            let short = |p: &String| Some(p.strip_prefix("/private")?.to_string());
            all.extend(all.iter().filter_map(short).collect::<Vec<_>>());
            all.sort();
            all.dedup();
            all.retain(|p| !p.is_empty());
            all
        };
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        Folder {
            unique: made_up(&name),
            paths: both(&written),
            parents: both(&|p| p.parent().map(written).unwrap_or_default()),
            name: name.into_owned(),
        }
    }

    /// Whether a line of a log has the folder: its path, or the path put
    /// together in a shell from the folder it's in.
    pub fn in_line(&self, line: &str) -> bool {
        if self.name.is_empty() || !line.contains(&self.name) {
            return false;
        }
        if self.unique && whole(line, &self.name).next().is_some() {
            return true;
        }
        if self.paths.iter().any(|p| whole(line, p).next().is_some()) {
            return true;
        }
        // The folder it's in, and there by itself, not on the way to another.
        let parents = || self.parents.iter().flat_map(|p| whole(line, p));
        let alone = || {
            parents().filter(|(_, after)| {
                !after
                    .strip_prefix('/')
                    .is_some_and(|a| a.starts_with(|c| of_name(c) || c == '{'))
            })
        };
        let name = || whole(line, &self.name);
        // `B=/data2/build; git -C "$B/usage" …`
        let joined = |(before, _): (&str, &str)| {
            let Some(var) = before.strip_suffix('/') else {
                return false;
            };
            let var = var.trim_end_matches(QUOTES);
            let var = var.strip_suffix('}').unwrap_or(var);
            let start = var.trim_end_matches(|c: char| c.is_alphanumeric() || c == '_');
            start.len() < var.len() && (start.ends_with('$') || start.ends_with("${"))
        };
        if alone().next().is_some() && name().any(joined) {
            return true;
        }
        // `rm -r /data2/build/{usage,ideas}`
        let listed = |(_, after): (&str, &str)| {
            let list = after.strip_prefix("/{").and_then(|a| a.split('}').next());
            list.is_some_and(|l| l.split(',').any(|n| n == self.name))
        };
        // `git -C ../usage`, run in another folder there.
        let beside = |(before, _): (&str, &str)| before.strip_suffix("../").is_some_and(goes_to);
        if parents().any(listed) || (parents().next().is_some() && name().any(beside)) {
            return true;
        }
        // `cd /data2/build && git worktree add usage`, or run from there, or
        // `B=/data2/build; cd $B && …`.
        let to_var = || {
            let vars = line.match_indices('$');
            alone().any(|(before, _)| before.trim_end_matches(QUOTES).ends_with('='))
                && vars.into_iter().any(|(at, _)| goes_to(&line[..at]))
        };
        (alone().any(|(before, _)| goes_to(before)) || to_var()) && name().any(by_itself)
    }
}

/// Whether what comes next is where a command goes, or was run.
fn goes_to(before: &str) -> bool {
    let before = before.trim_end_matches(|c| c == ' ' || c == ':' || QUOTES.contains(&c));
    ["cd", "pushd", "-C", "cwd", "workdir"]
        .iter()
        .filter_map(|w| before.strip_suffix(w))
        .any(ends_apart)
}

/// Whether a word could start here: a log written as JSON has a new line as
/// `\n`, whose letter is no part of the word.
fn ends_apart(before: &str) -> bool {
    !before.ends_with(of_name) || before.ends_with("\\n") || before.ends_with("\\t")
}

/// Whether a name stands there as a word of a command: no part of another
/// path, nor a key of the log's own, as `"usage":` is in all of Claude's.
fn by_itself((before, after): (&str, &str)) -> bool {
    let key = after.trim_start_matches('\\').strip_prefix('"');
    if key.is_some_and(|a| a.trim_start().starts_with(':')) {
        return false;
    }
    let before = before.strip_suffix("./").unwrap_or(before);
    ends_apart(before) && !before.ends_with(['/', '.', '$'])
}

#[cfg(test)]
#[path = "named_tests.rs"]
mod tests;
