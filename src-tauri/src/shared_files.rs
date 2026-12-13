//! A project's shared files (the card's Shared files, sharedFiles.ts): paths
//! git doesn't carry, such as `.env` or `node_modules`, put in each new
//! worktree from the project's main checkout, right before its setup script.
//! Each is copied (copy-on-write where the disk allows it: `cp -c` on APFS,
//! `--reflink=auto` on Linux, else a plain copy) or linked (a symlink to the
//! main checkout's). A path must stay inside the repo: one with `..`, an
//! absolute one, or one that would pass through a link on either side is
//! refused, when it's saved and again here. A missing source is skipped, a
//! file the worktree already has is kept, and each says so in a line at the
//! top of `.observatory/setup.log`.
//!
//! Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
//! src/main/ipc/worktrees/linked-paths/worktree-symlinks.ts and
//! src/main/git/worktrees/content-paths/worktree-symlink-detection.ts

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

/// The first line of the setup log when shared files were placed; the setup
/// script's output follows (workspace_hooks.rs).
pub const LOG_HEAD: &str = "# Shared files from the main checkout\n";

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Copy,
    Link,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct SharedFile {
    pub path: String,
    pub mode: Mode,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct SharedRun {
    /// One line per path, as written to the log.
    pub lines: Vec<String>,
    /// Paths refused or that failed (a skipped or kept one isn't a problem).
    pub problems: usize,
}

/// The path as kept, relative to the repo with `/` between folders, or why
/// it's refused.
pub fn check_path(raw: &str) -> Result<String, String> {
    let t = raw.trim();
    if t.is_empty() {
        return Err("give a path in the repo, such as .env".into());
    }
    if t.contains('\0') {
        return Err("it has a NUL in it".into());
    }
    if t.starts_with('/') || t.starts_with('~') {
        return Err("it's absolute: give it relative to the repo".into());
    }
    if t.contains('\\') {
        return Err("use / between folders".into());
    }
    let parts: Vec<&str> = t
        .split('/')
        .filter(|p| !p.is_empty() && *p != ".")
        .collect();
    if parts.contains(&"..") {
        return Err("it leaves the repo".into());
    }
    match parts.first() {
        None => Err("it names the repo itself".into()),
        Some(&".git") => Err("that's git's own folder".into()),
        Some(_) => Ok(parts.join("/")),
    }
}

/// The source in the main checkout, or why it's skipped (Ok(None) is
/// missing). Its folders must be real ones inside `root`; the last part may
/// be a link, as a `.env` often is.
fn source_of(root: &Path, rel: &str) -> Result<Option<PathBuf>, String> {
    let source = root.join(rel);
    let Ok(canon_root) = root.canonicalize() else {
        return Ok(None);
    };
    let Some(parent) = source.parent() else {
        return Ok(None);
    };
    let Ok(canon_parent) = parent.canonicalize() else {
        return Ok(None);
    };
    if !canon_parent.starts_with(&canon_root) {
        return Err("it goes through a link out of the main checkout".into());
    }
    match std::fs::metadata(&source) {
        Ok(_) => Ok(Some(source)),
        Err(_) => Ok(None),
    }
}

/// Make the target's folders in the worktree one at a time, refusing any
/// that's a link or a file, so nothing lands outside it.
fn target_dirs(worktree: &Path, rel: &str) -> Result<(), String> {
    let parts: Vec<&str> = rel.split('/').collect();
    let mut at = worktree.to_path_buf();
    for part in &parts[..parts.len() - 1] {
        at.push(part);
        match std::fs::symlink_metadata(&at) {
            Ok(m) if m.file_type().is_symlink() => {
                return Err(format!("{part} in the worktree is a link"));
            }
            Ok(m) if m.is_dir() => {}
            Ok(_) => return Err(format!("{part} in the worktree isn't a folder")),
            Err(_) => std::fs::create_dir(&at).map_err(|e| e.to_string())?,
        }
    }
    Ok(())
}

/// `cp`, copy-on-write where the disk allows. `-H` copies what a link at
/// the top points to, so a copy never shares the main checkout's file.
fn copy(source: &Path, target: &Path) -> Result<(), String> {
    let run = |flags: &[&str]| -> Result<(), String> {
        let out = Command::new("cp")
            .args(flags)
            .args(["-R", "-H", "-p", "--"])
            .arg(source)
            .arg(target)
            .stdin(Stdio::null())
            .output()
            .map_err(|e| e.to_string())?;
        if out.status.success() {
            Ok(())
        } else {
            Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
        }
    };
    if cfg!(target_os = "macos") {
        // A clone fails off APFS or across volumes: clear what it left (the
        // target wasn't there before) and copy plainly.
        if run(&["-c"]).is_ok() {
            return Ok(());
        }
        let _ = std::fs::remove_dir_all(target).or_else(|_| std::fs::remove_file(target));
        run(&[])
    } else {
        run(&["--reflink=auto"])
    }
}

#[cfg(unix)]
fn link(source: &Path, target: &Path) -> Result<(), String> {
    std::os::unix::fs::symlink(source, target).map_err(|e| e.to_string())
}

#[cfg(not(unix))]
fn link(_: &Path, _: &Path) -> Result<(), String> {
    Err("links need macOS or Linux".into())
}

/// Whether git ignores `rel` in the worktree.
fn ignored(worktree: &Path, rel: &str) -> bool {
    crate::git::git(worktree, &["check-ignore", "-q", "--", rel]).is_ok()
}

/// Put one path in the worktree; its log line, and whether it's a problem.
fn place(root: &Path, worktree: &Path, file: &SharedFile) -> (String, bool) {
    let rel = match check_path(&file.path) {
        Ok(r) => r,
        Err(why) => return (format!("refused {}: {why}", file.path.trim()), true),
    };
    let source = match source_of(root, &rel) {
        Ok(Some(s)) => s,
        Ok(None) => return (format!("skipped {rel}: not in the main checkout"), false),
        Err(why) => return (format!("refused {rel}: {why}"), true),
    };
    if let Err(why) = target_dirs(worktree, &rel) {
        return (format!("refused {rel}: {why}"), true);
    }
    let target = worktree.join(&rel);
    if std::fs::symlink_metadata(&target).is_ok() {
        return (format!("kept {rel}: the worktree already has it"), false);
    }
    match file.mode {
        Mode::Copy => match copy(&source, &target) {
            Ok(()) => (format!("copied {rel}"), false),
            Err(e) => (format!("couldn't copy {rel}: {e}"), true),
        },
        Mode::Link => match link(&source, &target) {
            Ok(()) => {
                // A `node_modules/` rule doesn't match a link (git sees a
                // file), so keep the link out of git, or an agent's
                // `git add -A` commits it.
                if !ignored(worktree, &rel) {
                    crate::workspace_hooks::exclude(
                        worktree,
                        &format!("/{rel}"),
                        "Linked in by Observatory's shared files",
                    );
                }
                (format!("linked {rel} to {}", source.display()), false)
            }
            Err(e) => (format!("couldn't link {rel}: {e}"), true),
        },
    }
}

/// Put `files` in `worktree` from `root`, writing what happened to the top
/// of its setup log.
pub fn apply(root: &Path, worktree: &Path, files: &[SharedFile]) -> SharedRun {
    let mut run = SharedRun {
        lines: Vec::new(),
        problems: 0,
    };
    for file in files {
        let (line, problem) = place(root, worktree, file);
        run.lines.push(line);
        run.problems += problem as usize;
    }
    if !run.lines.is_empty() {
        crate::workspace_hooks::exclude_log_dir(worktree);
        let log = crate::workspace_hooks::setup_log(worktree);
        if let Some(dir) = log.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = std::fs::write(&log, format!("{LOG_HEAD}{}\n\n", run.lines.join("\n")));
    }
    run
}

/// What Suggest offers from the main checkout: its `.env*` files that git
/// ignores (copied) and a top-level `node_modules` (linked).
pub fn suggest(root: &Path) -> Vec<SharedFile> {
    let mut envs: Vec<String> = std::fs::read_dir(root)
        .map(|rd| {
            rd.flatten()
                .filter(|e| e.file_type().is_ok_and(|t| !t.is_dir()))
                .filter_map(|e| e.file_name().to_str().map(str::to_string))
                .filter(|n| n.starts_with(".env"))
                .collect()
        })
        .unwrap_or_default();
    envs.sort();
    let mut out = Vec::new();
    if !envs.is_empty() {
        let mut args = vec!["check-ignore", "--"];
        args.extend(envs.iter().map(String::as_str));
        // Exits 1 when none is ignored; tracked files are never listed.
        let listed = crate::git::git(root, &args).unwrap_or_default();
        let listed: Vec<&str> = listed.lines().map(str::trim).collect();
        out.extend(
            envs.iter()
                .filter(|n| listed.contains(&n.as_str()))
                .map(|n| SharedFile {
                    path: n.clone(),
                    mode: Mode::Copy,
                }),
        );
    }
    if root.join("node_modules").is_dir() {
        out.push(SharedFile {
            path: "node_modules".into(),
            mode: Mode::Link,
        });
    }
    out
}

/// The path as it would be kept, or why it's refused (the card's add).
#[tauri::command]
pub fn shared_file_check(path: String) -> Result<String, String> {
    check_path(&path)
}

#[tauri::command]
pub async fn shared_files_suggest(root: String) -> Result<Vec<SharedFile>, String> {
    tauri::async_runtime::spawn_blocking(move || suggest(Path::new(&root)))
        .await
        .map_err(|e| e.to_string())
}

/// Put a project's shared files in a worktree it just made.
#[tauri::command]
pub async fn shared_files_apply(
    root: String,
    worktree: String,
    files: Vec<SharedFile>,
) -> Result<SharedRun, String> {
    let (r, w) = (PathBuf::from(&root), PathBuf::from(&worktree));
    if !r.is_dir() || !w.is_dir() {
        return Err(format!("{root} or {worktree} isn't a folder"));
    }
    if r.canonicalize().ok() == w.canonicalize().ok() {
        return Err("that's the main checkout itself".into());
    }
    tauri::async_runtime::spawn_blocking(move || apply(&r, &w, &files))
        .await
        .map_err(|e| e.to_string())
}

#[cfg(test)]
#[path = "shared_files_tests.rs"]
mod tests;
