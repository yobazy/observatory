//! The last checks before a worktree is removed, by you, a lead or the
//! machine's own clean up (autoclean/): path guards that refuse the home folder, the main
//! checkout, anything holding the repo or outside the project's worktree
//! folder; git's own list, which must have the folder as a linked (not
//! main) worktree with nothing nested in it; the orphan check, that its
//! `.git` file points into the repo's `worktrees/` and back; and the files
//! git ignores that aren't regenerated build output, like a `.env`, which
//! keep it when asked to. Removal itself still goes through
//! nebula's DeleteWorktree without force, so git refuses a dirty checkout.
//!
//! Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
//! src/main/workspaces/removal/worktree-removal-safety.ts,
//! src/main/workspaces/removal/worktree-removal-home-guard.ts

use crate::git::git;
use crate::rebuildable;
use crate::scope_guard::lexical;
use serde::Serialize;
use std::path::{Path, PathBuf};

/// Folders of build output and caches that come back on their own, so an
/// ignored file inside one doesn't keep a worktree.
const REGENERABLE: &[&str] = &[
    "node_modules",
    "dist",
    "dist-web",
    ".expo",
    "build",
    "target",
    ".venv",
    "venv",
    "__pycache__",
    ".next",
    ".nuxt",
    ".astro",
    "expo-env.d.ts",
    ".turbo",
    ".cache",
    ".parcel-cache",
    "coverage",
    ".pytest_cache",
    ".mypy_cache",
    ".gradle",
    "DerivedData",
    ".DS_Store",
];

/// Where nebula makes a project's worktrees: `<repo>-worktrees`, beside it.
/// Not the folder its worktrees happen to share: one made in `/tmp` leaves
/// them only `/`, and one in `/data/overnight` widens it to the whole disk.
pub fn own_folder(repo: &Path) -> Option<PathBuf> {
    let name = repo.file_name()?.to_str()?;
    Some(repo.parent()?.join(format!("{name}-worktrees")))
}

/// Folders for temporary files. The last two are the always-on PC's; in the
/// very last, threads build and review a change in a checkout of its own.
const TEMPORARY: &[&str] = &[
    "/tmp",
    "/private/tmp",
    "/var/tmp",
    "/data/tmp",
    "/data2/build",
];

/// Overnight runs keep their worktrees to look back at, in `/data/overnight`
/// and in dated folders such as `/data/tmp/overnight-2026-10-31`.
fn overnight(path: &Path) -> bool {
    let real = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let named = |p: &Path| {
        p.components().any(|c| {
            let name = c.as_os_str().to_string_lossy().to_lowercase();
            name.starts_with("overnight")
        })
    };
    named(path) || named(&real)
}

/// Where a project's worktrees may go from with nobody asking: its own
/// folder, the one Claude Code makes its agents' in, and folders for temporary
/// files, where threads make them for a job. A list of what's allowed, so a
/// folder nobody thought of is left alone. Each machine works it out from its
/// own copy of the project.
#[derive(Clone, Debug)]
pub struct Places {
    pub home: PathBuf,
    pub temporary: Vec<PathBuf>,
}

impl Places {
    pub fn here() -> Places {
        let mut temporary: Vec<PathBuf> = TEMPORARY.iter().map(PathBuf::from).collect();
        temporary.push(std::env::temp_dir());
        Places {
            home: crate::scope_guard::home(),
            temporary,
        }
    }

    /// The folders, the project's own first.
    pub fn folders(&self, repo: &Path) -> Vec<PathBuf> {
        own_folder(repo)
            .into_iter()
            .chain([repo.join(".claude/worktrees")])
            .chain(self.temporary.iter().cloned())
            .collect()
    }

    /// The one `path`, by its real name, is in, and whether it's the
    /// project's own.
    pub fn root(&self, path: &Path, repo: &Path) -> Option<(PathBuf, bool)> {
        if overnight(path) {
            return None;
        }
        let own = own_folder(repo)?;
        self.folders(repo)
            .into_iter()
            .filter_map(|r| Some((std::fs::canonicalize(&r).ok()?, r == own)))
            .find(|(r, _)| path != r && path.starts_with(r))
    }

    /// The folders for one removal. You or a lead may ask for a worktree that's
    /// anywhere by its name; the rest of the checks still hold it to be one.
    pub fn for_removal(&self, path: &Path, repo: &Path, auto: bool) -> Vec<PathBuf> {
        let mut all = self.folders(repo);
        if !auto {
            all.extend(path.parent().map(Path::to_path_buf));
        } else if overnight(path) {
            all.clear();
        }
        all
    }
}

/// Why `path` may never be removed by the policy, or None. `roots` are the
/// folders the project's worktrees live in.
pub fn path_refusal(path: &Path, repo: &Path, home: &Path, roots: &[PathBuf]) -> Option<String> {
    if path.as_os_str().is_empty() || !path.is_absolute() {
        return Some("its path isn't absolute".into());
    }
    let path = lexical(path);
    let repo = lexical(repo);
    let home = lexical(home);
    if path.parent().is_none() {
        return Some("it's the root folder".into());
    }
    if path == repo {
        return Some("it's the project's main checkout".into());
    }
    if repo.starts_with(&path) {
        return Some("it holds the project's main checkout".into());
    }
    if home.starts_with(&path) {
        return Some("it holds your home folder".into());
    }
    // `/home/x`, `/Users/x`, `/root` and their parents: someone's home.
    let parts: Vec<_> = path.components().collect();
    let first = parts
        .get(1)
        .map(|c| c.as_os_str().to_string_lossy().into_owned());
    if matches!(first.as_deref(), Some("home" | "Users")) && parts.len() <= 3 {
        return Some("it's a home folder".into());
    }
    if first.as_deref() == Some("root") && parts.len() <= 2 {
        return Some("it's a home folder".into());
    }
    if !roots.iter().any(|r| {
        let r = lexical(r);
        path.starts_with(&r) && path != r
    }) {
        return Some("it's outside the project's worktree folder".into());
    }
    None
}

/// A path as git names it: with any symlinks on the way resolved (macOS's
/// `/var` is one, to `/private/var`), so the folder the app knows and the
/// one git lists compare equal. A path that's gone is only tidied.
fn real(path: &Path) -> PathBuf {
    std::fs::canonicalize(path).unwrap_or_else(|_| lexical(path))
}

/// The linked worktrees git lists for the repo, main first, by path.
fn listed(repo: &Path) -> Result<Vec<PathBuf>, String> {
    let out = git(repo, &["worktree", "list", "--porcelain"])?;
    Ok(out
        .lines()
        .filter_map(|l| l.strip_prefix("worktree "))
        .map(|p| real(Path::new(p)))
        .collect())
}

/// Why git's records rule the folder out, or None: it must be a linked
/// worktree of `repo` (not its main one), hold no other worktree, and its
/// `.git` file must point into the repo's `worktrees/` folder whose
/// `gitdir` points back.
pub fn git_refusal(path: &Path, repo: &Path) -> Result<Option<String>, String> {
    let path = real(path);
    let all = listed(repo)?;
    let Some(main) = all.first() else {
        return Ok(Some("git lists no worktrees for the project".into()));
    };
    if &path == main {
        return Ok(Some("git says it's the main checkout".into()));
    }
    if !all.contains(&path) {
        return Ok(Some(
            "git doesn't list it as one of the project's worktrees".into(),
        ));
    }
    if all.iter().any(|w| w != &path && w.starts_with(&path)) {
        return Ok(Some("another worktree is inside it".into()));
    }
    let dot_git = path.join(".git");
    let Ok(text) = std::fs::read_to_string(&dot_git) else {
        return Ok(Some("its .git isn't a worktree's link file".into()));
    };
    let Some(admin) = text.trim().strip_prefix("gitdir: ") else {
        return Ok(Some("its .git file has no gitdir".into()));
    };
    let admin = real(&path.join(admin.trim()));
    let common = git(
        repo,
        &["rev-parse", "--path-format=absolute", "--git-common-dir"],
    )?;
    let common = real(Path::new(common.trim()));
    if admin.parent() != Some(common.join("worktrees").as_path()) {
        return Ok(Some(
            "its .git file points outside the repo's worktrees".into(),
        ));
    }
    let back = std::fs::read_to_string(admin.join("gitdir")).unwrap_or_default();
    if real(Path::new(back.trim())) != dot_git {
        return Ok(Some("the repo's record of it points somewhere else".into()));
    }
    Ok(None)
}

/// Files the app and nebula put in every worktree themselves: losing them
/// loses nothing of yours.
pub fn app_owned(rel: &str) -> bool {
    rel == ".claude/settings.local.json"
        || rel == ".observatory/"
        || rel.starts_with(".observatory/")
}

const IGNORED: &[&str] = &[
    "ls-files",
    "--others",
    "--ignored",
    "--exclude-standard",
    "--directory",
    "--no-empty-directory",
];

/// Files git ignores in the checkout that aren't regenerable output, by name or
/// by the project's own list (`named`), or the app's own: what
/// `keepWhen: any-local-files` keeps a worktree for. At most `cap`.
pub fn local_files(
    path: &Path,
    named: &[rebuildable::Named],
    cap: usize,
) -> Result<Vec<String>, String> {
    let out = git(path, IGNORED)?;
    let mut files = Vec::new();
    for l in out.lines().filter(|l| !l.is_empty()) {
        // A whole ignored `.claude/` folder: look inside, since nebula's
        // settings file lives there.
        if l == ".claude/" {
            // Without `--directory`, or git names the folder again instead
            // of the files in it.
            let inner = git(
                path,
                &[
                    "ls-files",
                    "--others",
                    "--ignored",
                    "--exclude-standard",
                    "--",
                    ".claude",
                ],
            )?;
            files.extend(inner.lines().filter(|f| !f.is_empty()).map(String::from));
        } else {
            files.push(l.to_string());
        }
    }
    Ok(files
        .into_iter()
        .filter(|l| {
            !app_owned(l)
                && !l
                    .trim_end_matches('/')
                    .split('/')
                    .any(|part| REGENERABLE.contains(&part))
                && !rebuildable::covers(path, l, named)
        })
        .take(cap)
        .collect())
}

/// What git is in the middle of in the checkout, if anything. Its work can
/// then be somewhere HEAD doesn't show: a paused rebase leaves the branch's
/// commits only on the branch, with a clean checkout on main's.
fn under_way(path: &Path) -> Result<Option<&'static str>, String> {
    let dir = git(path, &["rev-parse", "--absolute-git-dir"])?;
    let dir = Path::new(dir.trim());
    Ok([
        ("rebase-merge", "a rebase"),
        ("rebase-apply", "a rebase"),
        ("MERGE_HEAD", "a merge"),
        ("CHERRY_PICK_HEAD", "a cherry-pick"),
        ("REVERT_HEAD", "a revert"),
        ("BISECT_LOG", "a bisect"),
    ]
    .into_iter()
    .find(|(file, _)| dir.join(file).exists())
    .map(|(_, what)| what))
}

/// Why the checkout as it is now must stay, read from git itself right
/// before removal rather than from the app's last poll: HEAD moved from
/// `head` (the commit the policy judged), a rebase or merge half done there,
/// changes git would lose (other than the app's own files), or, unless its PR merged that commit, commits
/// no remote has.
pub fn state_refusal(
    path: &Path,
    head: Option<&str>,
    merged: bool,
) -> Result<Option<String>, String> {
    let now = git(path, &["rev-parse", "HEAD"])?.trim().to_string();
    if let Some(h) = head.filter(|h| !h.is_empty()) {
        if now != h {
            return Ok(Some("it has new commits since it was checked".into()));
        }
    }
    if let Some(what) = under_way(path)? {
        return Ok(Some(format!("{what} is half done there")));
    }
    let status = git(path, &["status", "--porcelain=v1", "--untracked-files=all"])?;
    if status
        .lines()
        .any(|l| l.len() > 3 && !app_owned(l[3..].trim_matches('"')))
    {
        return Ok(Some("it has uncommitted changes".into()));
    }
    if !merged {
        let unpushed = git(path, &["rev-list", "--count", "HEAD", "--not", "--remotes"])?;
        if unpushed.trim().parse::<u64>().unwrap_or(1) > 0 {
            return Ok(Some("it has commits that aren't pushed".into()));
        }
    }
    Ok(None)
}

#[derive(Serialize, Debug)]
pub struct Check {
    /// Why it stays, or None when it may go.
    pub keep: Option<String>,
    /// Ignored files it holds (first few), when asked for.
    pub local: Vec<String>,
}

pub struct Expect<'a> {
    /// The commit the policy judged; removal is refused if HEAD moved.
    pub head: Option<&'a str>,
    /// Its PR merged that commit, so commits no remote has are fine.
    pub merged: bool,
}

pub fn check(
    path: &Path,
    repo: &Path,
    home: &Path,
    roots: &[PathBuf],
    any_local_files: bool,
    expect: &Expect,
) -> Check {
    let keep = |why: String| Check {
        keep: Some(why),
        local: Vec::new(),
    };
    if let Some(why) = path_refusal(path, repo, home, roots) {
        return keep(why);
    }
    match git_refusal(path, repo) {
        Ok(Some(why)) => return keep(why),
        Err(e) => return keep(format!("couldn't ask git: {e}")),
        Ok(None) => {}
    }
    match state_refusal(path, expect.head, expect.merged) {
        Ok(Some(why)) => return keep(why),
        Err(e) => return keep(format!("couldn't ask git: {e}")),
        Ok(None) => {}
    }
    if !any_local_files {
        return Check {
            keep: None,
            local: Vec::new(),
        };
    }
    let named = rebuildable::named(repo);
    match local_files(path, &named, 5) {
        Ok(local) if local.is_empty() => match rebuildable::in_use(path, &named) {
            Ok(keep) => Check { keep, local },
            Err(e) => keep(format!("couldn't tell what's running there: {e}")),
        },
        Ok(local) => Check {
            keep: Some(format!("it has files git ignores, like {}", local[0])),
            local,
        },
        Err(e) => keep(format!("couldn't list its ignored files: {e}")),
    }
}

/// The checks for one worktree you or a lead would remove. `auto`: an app
/// from before S171 would, by its own idle policy.
#[tauri::command]
pub async fn cleanup_check(
    path: String,
    repo: String,
    auto: Option<bool>,
    any_local_files: bool,
    head: Option<String>,
    merged: bool,
) -> Check {
    tauri::async_runtime::spawn_blocking(move || {
        let expect = Expect {
            head: head.as_deref(),
            merged,
        };
        let (path, repo, places) = (Path::new(&path), Path::new(&repo), Places::here());
        let roots = places.for_removal(path, repo, auto == Some(true));
        check(path, repo, &places.home, &roots, any_local_files, &expect)
    })
    .await
    .unwrap_or_else(|e| Check {
        keep: Some(e.to_string()),
        local: Vec::new(),
    })
}

#[cfg(test)]
#[path = "cleanup_tests.rs"]
mod tests;
