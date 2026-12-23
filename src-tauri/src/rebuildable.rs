//! What a project says it can make again: the files and folders its
//! `.rebuildable` names, which git ignores and which then don't keep a merged
//! worktree (cleanup.rs has those every project's tools make). One exact path
//! a line, from the project's root, a folder's with "/" at its end; `#` starts
//! a comment. It's read from the default branch as last fetched, never from
//! the worktree that would go, so a branch can't say it of its own files. A
//! folder with a `.env` in it stays all the same, and so does one in use.

use crate::git::git;
use crate::load::procs;
use std::path::{Component, Path, PathBuf};

const LIST: &str = "refs/remotes/origin/HEAD:.rebuildable";

#[derive(Debug, PartialEq)]
pub struct Named {
    path: String,
    folder: bool,
}

/// The list's paths. A line that isn't a plain path inside the project names
/// nothing, nor does a pattern: it's only ever compared as it's written.
fn parse(text: &str) -> Vec<Named> {
    text.lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        .filter_map(|l| {
            let path = l.trim_end_matches('/');
            let plain = |c| matches!(c, Component::Normal(n) if n != ".git");
            let inside = !path.is_empty() && Path::new(path).components().all(plain);
            inside.then(|| Named {
                path: path.into(),
                folder: l.ends_with('/'),
            })
        })
        .collect()
}

/// What the project names; nothing when it has no list, or it can't be read.
pub fn named(repo: &Path) -> Vec<Named> {
    git(repo, &["show", LIST]).map_or_else(|_| Vec::new(), |t| parse(&t))
}

/// Whether there's a `.env` at `path` or anywhere under it, or somewhere that
/// can't be looked into. Links aren't followed: what they lead to stays.
fn secret(path: &Path) -> bool {
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    if name.starts_with(".env") && name != ".env.example" {
        return true;
    }
    match std::fs::symlink_metadata(path) {
        Ok(m) if m.is_dir() => match std::fs::read_dir(path) {
            Ok(mut all) => all.any(|e| e.is_ok_and(|e| secret(&e.path()))),
            Err(_) => true,
        },
        Ok(_) => false,
        Err(_) => true,
    }
}

/// Tauri's schemas, which every build of a Tauri app writes again. Anything
/// else under `gen/` is an app's own project for a phone.
fn tauri_schemas(at: &Path, rel: &str) -> bool {
    rel.ends_with("src-tauri/gen")
        && std::fs::read_dir(at).is_ok_and(|d| d.flatten().all(|e| e.file_name() == "schemas"))
}

/// Whether `rel`, as git lists it (a folder with "/" at its end), can be made
/// again in the worktree.
pub fn covers(worktree: &Path, rel: &str, names: &[Named]) -> bool {
    let rel = rel.trim_end_matches('/');
    let at = worktree.join(rel);
    let real = |folder: bool| {
        std::fs::symlink_metadata(worktree.join(rel)).is_ok_and(|m| {
            if folder {
                m.is_dir()
            } else {
                m.is_file()
            }
        })
    };
    let is = |n: &Named| match rel.strip_prefix(n.path.as_str()) {
        Some("") => real(n.folder),
        Some(rest) => n.folder && rest.starts_with('/'),
        None => false,
    };
    tauri_schemas(&at, rel) || (names.iter().any(is) && !secret(&at))
}

/// The named folders there are in the worktree, as the system names them,
/// which is how open files are listed.
pub fn folders(worktree: &Path, names: &[Named]) -> Vec<PathBuf> {
    let there = names.iter().filter(|n| n.folder);
    there
        .filter_map(|n| std::fs::canonicalize(worktree.join(&n.path)).ok())
        .collect()
}

/// Why the worktree stays when a process has one of the named folders open or
/// works in it, such as a sandbox nobody stopped: for a removal you or an app
/// asks for, which stops nothing (load/leftover.rs is autoclean's).
pub fn in_use(worktree: &Path, names: &[Named]) -> Result<Option<String>, String> {
    for dir in folders(worktree, names) {
        if let Some(pid) = procs::users_of(&dir)?.first() {
            let name = dir.file_name().unwrap_or_default().to_string_lossy();
            return Ok(Some(format!(
                "a process that's still running (PID {pid}) uses its {name}/"
            )));
        }
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_plain_paths_inside_the_project_are_named() {
        let text = "# made again\n\n.sandbox/\n  out/web/ \ngen.ts\n/etc/\n../other/\na/../../b/\n.git/\n/\n./\n";
        let all: Vec<_> = parse(text)
            .into_iter()
            .map(|n| (n.path, n.folder))
            .collect();
        let is = |p: &str, folder| (p.to_string(), folder);
        assert_eq!(
            all,
            [
                is(".sandbox", true),
                is("out/web", true),
                is("gen.ts", false)
            ]
        );
    }
}
