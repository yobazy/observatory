//! Drafting a commit message or a PR's title and body from a checkout's
//! changes, with the user's own agent CLI run headless and read-only (the
//! runner behind routing and triage, router.rs). This side only reads: git
//! status, diffs and log through `git -C`, never a write, a fetch or a
//! rebase, and the repo's PR template. The prompt is built and the reply
//! parsed in drafting.ts; nothing is committed or opened from here.
//!
//! Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
//! src/main/text-generation/

use crate::git::git;
use crate::router::{configured, login_path, run, split_command};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::AppHandle;

/// Claude, headless, saving no session, with only tools that read.
pub const DEFAULT_COMMAND: &str =
    "claude -p --no-session-persistence --strict-mcp-config --tools Read,Grep,Glob";
const TIMEOUT: Duration = Duration::from_secs(90);
/// The most diff read before it's left out: a diff this size is summed up
/// from its file list instead.
const MAX_PATCH: usize = 4 * 1024 * 1024;
const MAX_TEMPLATE: usize = 8_000;

#[derive(Serialize, Debug, Default, PartialEq)]
pub struct DraftContext {
    pub branch: String,
    /// The PR's base, for a PR draft.
    pub base: Option<String>,
    /// For a commit: whether only the staged changes are described.
    pub staged: bool,
    /// `git diff --name-status`, plus untracked files for a commit.
    pub files: String,
    /// The patch; empty when it was too large to read.
    pub patch: String,
    pub patch_too_large: bool,
    /// `- subject` lines of the branch's commits, for a PR.
    pub commits: String,
    pub template: Option<String>,
}

const PATCH_ARGS: &[&str] = &["--patch", "--minimal", "--no-color", "--no-ext-diff"];

fn patch_of(dir: &Path, range: &[&str]) -> Result<(String, bool), String> {
    let mut args = vec!["diff"];
    args.extend_from_slice(PATCH_ARGS);
    args.extend_from_slice(range);
    let out = git(dir, &args)?;
    Ok(if out.len() > MAX_PATCH {
        (String::new(), true)
    } else {
        (out, false)
    })
}

/// The base a PR goes into: the one given, else the remote's default
/// branch, else a local main or master.
fn base_of(dir: &Path, given: Option<&str>) -> Result<String, String> {
    if let Some(b) = given.map(str::trim).filter(|b| !b.is_empty()) {
        return Ok(b.to_string());
    }
    if let Ok(r) = git(dir, &["rev-parse", "--abbrev-ref", "origin/HEAD"]) {
        let r = r.trim();
        if !r.is_empty() && r != "origin/HEAD" {
            return Ok(r.to_string());
        }
    }
    for b in ["origin/main", "origin/master", "main", "master"] {
        if git(dir, &["rev-parse", "--verify", "--quiet", b]).is_ok() {
            return Ok(b.to_string());
        }
    }
    Err("couldn't tell which branch this goes into".into())
}

/// The repo's PR template, when it has one where GitHub looks.
pub fn template(dir: &Path) -> Option<String> {
    for rel in [
        ".github/pull_request_template.md",
        ".github/PULL_REQUEST_TEMPLATE.md",
        "pull_request_template.md",
        "PULL_REQUEST_TEMPLATE.md",
        "docs/pull_request_template.md",
        "docs/PULL_REQUEST_TEMPLATE.md",
    ] {
        if let Ok(t) = std::fs::read_to_string(dir.join(rel)) {
            let t = t.trim();
            if !t.is_empty() {
                return Some(t.chars().take(MAX_TEMPLATE).collect());
            }
        }
    }
    None
}

pub fn commit_context(dir: &Path) -> Result<DraftContext, String> {
    let branch = git(dir, &["rev-parse", "--abbrev-ref", "HEAD"])?
        .trim()
        .to_string();
    let staged = !git(dir, &["diff", "--cached", "--name-only"])?
        .trim()
        .is_empty();
    let (files, (patch, too_large)) = if staged {
        (
            git(dir, &["diff", "--cached", "--name-status"])?,
            patch_of(dir, &["--cached"])?,
        )
    } else {
        // Everything not committed: tracked changes against HEAD, and new
        // files by name (their contents are the agent's to read).
        let head = git(dir, &["rev-parse", "--verify", "--quiet", "HEAD"]).is_ok();
        let range: &[&str] = if head { &["HEAD"] } else { &[] };
        let mut files = git(dir, &[&["diff", "--name-status"][..], range].concat())?;
        for f in git(dir, &["ls-files", "--others", "--exclude-standard"])?.lines() {
            files.push_str(&format!("A\t{f} (new, untracked)\n"));
        }
        (files, patch_of(dir, range)?)
    };
    Ok(DraftContext {
        branch,
        staged,
        files,
        patch,
        patch_too_large: too_large,
        ..Default::default()
    })
}

pub fn pr_context(dir: &Path, base: Option<&str>) -> Result<DraftContext, String> {
    let branch = git(dir, &["rev-parse", "--abbrev-ref", "HEAD"])?
        .trim()
        .to_string();
    let base = base_of(dir, base)?;
    let fork = git(dir, &["merge-base", &base, "HEAD"])?.trim().to_string();
    let range = format!("{fork}..HEAD");
    let commits = git(
        dir,
        &["log", "--pretty=format:- %s", "--max-count=50", &range],
    )?;
    let files = git(dir, &["diff", "--name-status", &range])?;
    let (patch, too_large) = patch_of(dir, &[&range])?;
    Ok(DraftContext {
        branch,
        base: Some(base.trim_start_matches("origin/").to_string()),
        files,
        patch,
        patch_too_large: too_large,
        commits,
        template: template(dir),
        ..Default::default()
    })
}

/// What a draft is written from: the commit's changes (`kind` "commit") or
/// the branch against its base ("pr").
#[tauri::command]
pub async fn draft_context(
    path: PathBuf,
    kind: String,
    base: Option<String>,
) -> Result<DraftContext, String> {
    tauri::async_runtime::spawn_blocking(move || match kind.as_str() {
        "commit" => commit_context(&path),
        "pr" => pr_context(&path, base.as_deref()),
        other => Err(format!("no draft called {other}")),
    })
    .await
    .map_err(|e| e.to_string())?
}

fn draft_words(command: Option<&str>) -> Result<Vec<String>, String> {
    let words = split_command(command.unwrap_or(DEFAULT_COMMAND))?;
    if words.is_empty() {
        return Err("The draft command is empty".into());
    }
    Ok(words)
}

/// Run the draft prompt (drafting.ts) through the `draftCommand` CLI in the
/// checkout, so a read-only agent can look at files the diff names.
#[tauri::command]
pub async fn draft_text(app: AppHandle, path: PathBuf, prompt: String) -> Result<String, String> {
    let words = draft_words(configured(&app, "draftCommand").as_deref())?;
    tauri::async_runtime::spawn_blocking(move || run(&words, prompt, &path, login_path(), TIMEOUT))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    fn sh_git(dir: &Path, args: &[&str]) {
        let ok = Command::new("git")
            .arg("-C")
            .arg(dir)
            .args([
                "-c",
                "user.email=t@example.com",
                "-c",
                "user.name=t",
                "-c",
                "init.defaultBranch=main",
            ])
            .args(args)
            .output()
            .unwrap();
        assert!(
            ok.status.success(),
            "git {args:?}: {}",
            String::from_utf8_lossy(&ok.stderr)
        );
    }

    fn repo(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("observatory-draft-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        sh_git(&dir, &["init", "-q"]);
        std::fs::write(dir.join("a.txt"), "one\n").unwrap();
        sh_git(&dir, &["add", "."]);
        sh_git(&dir, &["commit", "-qm", "first"]);
        dir
    }

    #[test]
    fn a_commit_draft_reads_the_staged_changes_or_else_everything() {
        let dir = repo("commit");
        std::fs::write(dir.join("a.txt"), "one\ntwo\n").unwrap();
        std::fs::write(dir.join("new.txt"), "fresh\n").unwrap();
        let all = commit_context(&dir).unwrap();
        assert!(!all.staged);
        assert_eq!(all.files, "M\ta.txt\nA\tnew.txt (new, untracked)\n");
        assert!(all.patch.contains("+two"));
        sh_git(&dir, &["add", "new.txt"]);
        let staged = commit_context(&dir).unwrap();
        assert!(staged.staged);
        assert_eq!(staged.files.trim(), "A\tnew.txt");
        assert!(staged.patch.contains("+fresh") && !staged.patch.contains("+two"));
        assert_eq!(staged.branch, "main");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_pr_draft_reads_the_branch_against_its_base_with_the_template() {
        let dir = repo("pr");
        sh_git(&dir, &["checkout", "-qb", "fix-login"]);
        std::fs::write(dir.join("b.txt"), "b\n").unwrap();
        sh_git(&dir, &["add", "."]);
        sh_git(&dir, &["commit", "-qm", "Fix the login redirect"]);
        std::fs::create_dir_all(dir.join(".github")).unwrap();
        std::fs::write(
            dir.join(".github/pull_request_template.md"),
            "## Why\n\n## How to test\n",
        )
        .unwrap();
        let c = pr_context(&dir, None).unwrap();
        assert_eq!(c.base.as_deref(), Some("main"));
        assert_eq!(c.branch, "fix-login");
        assert_eq!(c.commits, "- Fix the login redirect");
        assert_eq!(c.files.trim(), "A\tb.txt");
        assert!(c.patch.contains("+b"));
        assert_eq!(c.template.as_deref(), Some("## Why\n\n## How to test"));
        assert!(pr_context(&dir, Some("nope")).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_default_command_saves_no_session_and_only_reads() {
        assert_eq!(
            draft_words(None).unwrap(),
            vec![
                "claude",
                "-p",
                "--no-session-persistence",
                "--strict-mcp-config",
                "--tools",
                "Read,Grep,Glob"
            ]
        );
        assert_eq!(
            draft_words(Some("codex exec --sandbox read-only")).unwrap()[3],
            "read-only"
        );
        assert!(draft_words(Some("  ")).is_err());
    }
}
